import os
import time
import asyncio
import logging
from typing import Optional, List, Dict, Any

import httpx
from fastapi import FastAPI, HTTPException, Response
from pydantic import BaseModel
import hashlib
from datetime import datetime
from email.utils import parsedate_to_datetime
from urllib.parse import urlparse

logging.basicConfig(
  level=logging.INFO,
  format="%(asctime)s [ifood-service] %(levelname)s: %(message)s",
)
logger = logging.getLogger("ifood-service")


class AuthRequest(BaseModel):
  merchantId: Optional[str] = None


class AuthResponse(BaseModel):
  success: bool
  message: str
  expiresIn: int


IFOOD_BASE = os.getenv("IFOOD_BASE_URL", "https://merchant-api.ifood.com.br")
CLIENT_ID = os.getenv("IFOOD_CLIENT_ID")
CLIENT_SECRET = os.getenv("IFOOD_CLIENT_SECRET")
EVENTS_POLL_INTERVAL = max(30, int(os.getenv("IFOOD_POLL_INTERVAL", "30")))
BROADCAST_URL = os.getenv("DELIVERYHUB_API_URL", "http://api:4000")
DELIVERYHUB_API_TOKEN = os.getenv("DELIVERYHUB_API_TOKEN", "")
POLL_MERCHANTS_REFRESH_SECS = int(os.getenv("IFOOD_POLLING_MERCHANTS_REFRESH_SECS", "300"))
POLL_EXCLUDE_HEARTBEAT = str(os.getenv("IFOOD_POLL_EXCLUDE_HEARTBEAT", "false")).strip().lower() in ("1", "true", "yes", "y")
POLL_CATEGORIES = str(os.getenv("IFOOD_POLL_CATEGORIES", "")).strip()
POLL_GROUPS = str(os.getenv("IFOOD_POLL_GROUPS", "")).strip()
POLL_TYPES = str(os.getenv("IFOOD_POLL_TYPES", "")).strip()
RATE_LIMIT_DEFAULT_MS = int(os.getenv("IFOOD_RATE_LIMIT_DEFAULT_MS", "100"))

app = FastAPI()

_token_lock = asyncio.Lock()
_token_cache: Dict[str, Any] = {
  "access_token": None,
  "expires_at": 0,
  "expires_in": 0,
}

_poll_merchants_lock = asyncio.Lock()
_poll_merchants_cache: Dict[str, Any] = {
  "merchant_ids": [],
  "loaded_at": 0,
}

_order_detail_retry: Dict[str, Dict[str, Any]] = {}
_events_status: Dict[str, Any] = {
  "last_poll_at": None,
  "last_poll_count": 0,
  "last_ack_at": None,
  "last_ack_count": 0,
  "last_error": None,
  "last_params": {}
}

_seen_event_ids: Dict[str, int] = {}
_pending_events_by_order: Dict[str, Dict[str, Any]] = {}
SEEN_EVENT_TTL_SECS = int(os.getenv("IFOOD_SEEN_EVENT_TTL_SECS", "21600"))  # 6h
PENDING_EVENT_MAX_SECS = int(os.getenv("IFOOD_PENDING_EVENT_MAX_SECS", "600"))  # 10m


class RateLimiter:
  def __init__(self, default_interval_ms: int = 100):
    self._default_interval = max(0, int(default_interval_ms))
    self._last_at: Dict[str, float] = {}
    self._cooldown_until: Dict[str, float] = {}
    self._lock = asyncio.Lock()

  def _interval_for(self, key: str) -> float:
    return self._default_interval / 1000.0

  async def wait(self, key: str) -> None:
    while True:
      async with self._lock:
        now = time.monotonic()
        interval = self._interval_for(key)
        next_allowed = max(self._last_at.get(key, 0.0) + interval, self._cooldown_until.get(key, 0.0))
        delay = next_allowed - now
        if delay <= 0:
          self._last_at[key] = now
          return
      await asyncio.sleep(delay)

  def on_rate_limited(self, key: str, retry_after: Optional[float]) -> None:
    now = time.monotonic()
    fallback = 2.0
    cool = now + (retry_after if retry_after is not None else fallback)
    self._cooldown_until[key] = max(self._cooldown_until.get(key, 0.0), cool)


_rate_limiter = RateLimiter(RATE_LIMIT_DEFAULT_MS)

_allowed_media_hosts = {urlparse(IFOOD_BASE).netloc}


def _rate_limit_key(method: str, url: str) -> str:
  parsed = urlparse(url)
  path = parsed.path or ""
  return f"{method.upper()} {path}"


def _parse_retry_after(value: Optional[str]) -> Optional[float]:
  if not value:
    return None
  raw = str(value).strip()
  if not raw:
    return None
  if raw.isdigit():
    return float(raw)
  try:
    dt = parsedate_to_datetime(raw)
    if not dt:
      return None
    now = datetime.now(dt.tzinfo) if dt.tzinfo else datetime.utcnow()
    return max(0.0, (dt - now).total_seconds())
  except Exception:
    return None


class CancelRequest(BaseModel):
  orderId: str
  reason: Optional[str] = "CANCELED_BY_MERCHANT"
  cancellationCode: Optional[str] = None

class EventRequest(BaseModel):
  actions: List[str]
  deliveryCode: Optional[str] = None


class OpeningHoursPayload(BaseModel):
  storeId: str
  shifts: List[Dict[str, Any]]


class InterruptionPayload(BaseModel):
  storeId: str
  start: Optional[str] = None
  end: Optional[str] = None
  reason: Optional[str] = None
  description: Optional[str] = None

class LogisticsAssignDriverPayload(BaseModel):
  workerName: str
  workerPhone: str
  workerVehicleType: str

class LogisticsVerifyDeliveryCodePayload(BaseModel):
  code: str

class ShippingRequestDriverPayload(BaseModel):
  quoteId: str


async def fetch_token() -> dict:
  if not CLIENT_ID or not CLIENT_SECRET:
    raise HTTPException(status_code=500, detail="Missing IFOOD_CLIENT_ID or IFOOD_CLIENT_SECRET")

  url = f"{IFOOD_BASE}/authentication/v1.0/oauth/token"
  data = {
    "grantType": "client_credentials",
    "clientId": CLIENT_ID,
    "clientSecret": CLIENT_SECRET,
  }
  headers = {"Content-Type": "application/x-www-form-urlencoded"}

  async with httpx.AsyncClient(timeout=10) as client:
    resp = await client.post(url, data=data, headers=headers)
    if resp.status_code != 200:
      detail = f"Auth failed: {resp.status_code} - {resp.text}"
      logger.error(detail)
      raise HTTPException(status_code=502, detail=detail)
    return resp.json()

def _extract_token_fields(token_data: dict) -> tuple[str, int]:
  access_token = token_data.get("accessToken") or token_data.get("access_token") or ""
  expires_in = token_data.get("expiresIn") or token_data.get("expires_in") or 0
  try:
    expires_in = int(expires_in) if expires_in is not None else 0
  except Exception:
    expires_in = 0
  return str(access_token or ""), int(expires_in or 0)

@app.get("/health")
async def health():
  return {"status": "ok", "time": int(time.time())}


@app.post("/auth/test", response_model=AuthResponse)
async def auth_test(_: AuthRequest):
  token_data = await fetch_token()
  expires_in = token_data.get("expiresIn") or token_data.get("expires_in") or 0
  return AuthResponse(
    success=True,
    message="Token obtido com sucesso",
    expiresIn=expires_in
  )

async def get_access_token(force_refresh: bool = False) -> str:
  """
  Central app flow: obtain and cache access token based on expiresIn.
  Avoid generating tokens before expiration (rate-limit friendly).
  """
  now = int(time.time())
  # refresh a bit earlier than expiry to avoid mid-request expiration
  refresh_skew = 60
  if (not force_refresh) and _token_cache.get("access_token") and (_token_cache.get("expires_at", 0) - refresh_skew) > now:
    return str(_token_cache["access_token"])

  async with _token_lock:
    now = int(time.time())
    if (not force_refresh) and _token_cache.get("access_token") and (_token_cache.get("expires_at", 0) - refresh_skew) > now:
      return str(_token_cache["access_token"])

    token_data = await fetch_token()
    access_token, expires_in = _extract_token_fields(token_data)
    if not access_token:
      raise HTTPException(status_code=500, detail="iFood: token missing access_token")
    expires_at = now + max(0, int(expires_in or 0))
    _token_cache.update({"access_token": access_token, "expires_at": expires_at, "expires_in": expires_in})
    return access_token

async def ifood_request(client: httpx.AsyncClient, method: str, url: str, *, token: Optional[str] = None, retry_401: bool = True, **kwargs):
  """
  Wrapper that injects Bearer token and retries once on 401 with a fresh token.
  """
  access_token = token or await get_access_token(False)
  headers = dict(kwargs.pop("headers", {}) or {})
  headers["Authorization"] = f"Bearer {access_token}"
  headers.setdefault("Accept", "application/json")
  key = _rate_limit_key(method, url)
  await _rate_limiter.wait(key)
  resp = await client.request(method, url, headers=headers, **kwargs)
  if resp.status_code == 429:
    _rate_limiter.on_rate_limited(key, _parse_retry_after(resp.headers.get("Retry-After")))
  if retry_401 and resp.status_code == 401:
    access_token = await get_access_token(True)
    headers["Authorization"] = f"Bearer {access_token}"
    await _rate_limiter.wait(key)
    resp = await client.request(method, url, headers=headers, **kwargs)
    if resp.status_code == 429:
      _rate_limiter.on_rate_limited(key, _parse_retry_after(resp.headers.get("Retry-After")))
  return resp

async def _load_polling_merchants(force_refresh: bool = False) -> List[str]:
  """
  For centralized apps, iFood recommends always using x-polling-merchants.
  We derive merchantIds from DeliveryHub companies integrations (IFOOD enabled).
  """
  now = int(time.time())
  ttl = max(30, int(POLL_MERCHANTS_REFRESH_SECS or 300))
  if (not force_refresh) and _poll_merchants_cache.get("merchant_ids") and (now - int(_poll_merchants_cache.get("loaded_at", 0))) < ttl:
    return list(_poll_merchants_cache.get("merchant_ids") or [])

  async with _poll_merchants_lock:
    now = int(time.time())
    if (not force_refresh) and _poll_merchants_cache.get("merchant_ids") and (now - int(_poll_merchants_cache.get("loaded_at", 0))) < ttl:
      return list(_poll_merchants_cache.get("merchant_ids") or [])

    if not DELIVERYHUB_API_TOKEN:
      logger.warning("DELIVERYHUB_API_TOKEN not set; cannot fetch merchantIds for x-polling-merchants")
      return list(_poll_merchants_cache.get("merchant_ids") or [])

    url = f"{BROADCAST_URL}/companies"
    headers = {"Authorization": f"Bearer {DELIVERYHUB_API_TOKEN}", "Accept": "application/json"}
    try:
      async with httpx.AsyncClient(timeout=10) as client:
        resp = await client.get(url, headers=headers)
        if resp.status_code != 200:
          logger.error(f"Failed to fetch companies for merchantIds status={resp.status_code} body={resp.text}")
          return list(_poll_merchants_cache.get("merchant_ids") or [])
        companies = resp.json() or []
    except Exception as e:
      logger.error(f"Failed to fetch companies for merchantIds err={e}")
      return list(_poll_merchants_cache.get("merchant_ids") or [])

    ids: List[str] = []
    try:
      for c in companies if isinstance(companies, list) else []:
        integrations = c.get("integrations") or []
        if not isinstance(integrations, list):
          continue
        for integ in integrations:
          if not isinstance(integ, dict):
            continue
          if str(integ.get("provider") or "").upper() != "IFOOD":
            continue
          if integ.get("isEnabled") is not True:
            continue
          creds = integ.get("credentials") or {}
          mid = str((creds.get("merchantId") or "")).strip()
          if mid:
            ids.append(mid)
    except Exception:
      ids = []

    uniq = []
    seen = set()
    for mid in ids:
      if mid in seen:
        continue
      seen.add(mid)
      uniq.append(mid)

    _poll_merchants_cache.update({"merchant_ids": uniq, "loaded_at": now})
    return uniq

def _chunks(items: List[str], size: int) -> List[List[str]]:
  out: List[List[str]] = []
  size = max(1, int(size or 1))
  for i in range(0, len(items), size):
    out.append(items[i : i + size])
  return out

def _parse_created_at(value: Any) -> float:
  try:
    s = str(value or "").strip()
    if not s:
      return 0.0
    # ISO8601: best-effort; Python 3.11 supports fromisoformat for many formats (except trailing Z).
    if s.endswith("Z"):
      s = s[:-1] + "+00:00"
    return float(time.mktime(time.strptime(s.split(".")[0], "%Y-%m-%dT%H:%M:%S")))
  except Exception:
    return 0.0


def _prune_seen_events(now: int) -> None:
  if not _seen_event_ids:
    return
  for eid, ts in list(_seen_event_ids.items()):
    if now - int(ts or 0) > SEEN_EVENT_TTL_SECS:
      _seen_event_ids.pop(eid, None)


def _is_duplicate_event(event_id: str, now: int) -> bool:
  ts = _seen_event_ids.get(event_id)
  if ts is None:
    return False
  if now - int(ts or 0) > SEEN_EVENT_TTL_SECS:
    _seen_event_ids.pop(event_id, None)
    return False
  return True


def _queue_pending_event(order_id: str, event_id: str, ev: Dict[str, Any], now: int) -> None:
  if not order_id or not event_id:
    return
  state = _pending_events_by_order.get(order_id)
  if not state:
    state = {
      "events": {},
      "first_seen": now,
      "last_seen": now
    }
    _pending_events_by_order[order_id] = state
  events = state.get("events") or {}
  events[event_id] = ev
  state["events"] = events
  state["last_seen"] = now


async def _ack_events(client: httpx.AsyncClient, events: List[Dict[str, Any]]) -> None:
  payload = [{"id": (ev.get("eventId") or ev.get("id"))} for ev in events if (ev.get("eventId") or ev.get("id"))]
  if not payload:
    return
  try:
    for ack_batch in _chunks(payload, 2000):
      ack_resp = await ifood_request(
        client,
        "POST",
        f"{IFOOD_BASE}/order/v1.0/events/acknowledgment",
        json=ack_batch,
        headers={"Content-Type": "application/json"},
      )
      if ack_resp.status_code not in (200, 202, 204):
        logger.error(f"Ack failed {ack_resp.status_code}: {ack_resp.text}")
    _events_status.update({"last_ack_at": int(time.time()), "last_ack_count": len(payload), "last_error": None})
  except Exception as e:
    logger.error(f"Ack error: {e}")
    _events_status.update({"last_error": str(e)})


async def _forward_enriched(client: httpx.AsyncClient, enriched: List[Dict[str, Any]]) -> None:
  if not enriched:
    return
  try:
    forward = await client.post(f"{BROADCAST_URL}/integrations/ifood/events", json=enriched, timeout=10)
    if not (200 <= forward.status_code < 300):
      logger.error(f"Forwarding events failed: {forward.status_code} - {forward.text}")
  except Exception as e:
    logger.error(f"Failed to forward events to DeliveryHub API: {e}")


async def _flush_pending_events(client: httpx.AsyncClient) -> None:
  if not _pending_events_by_order:
    return
  now = int(time.time())
  enriched: List[Dict[str, Any]] = []
  for order_id, state in list(_pending_events_by_order.items()):
    retry_state = _order_detail_retry.get(order_id) or {"first_seen": now, "next_try": 0, "attempts": 0}
    first_seen = int(retry_state.get("first_seen") or now)
    next_try = int(retry_state.get("next_try") or 0)
    attempts = int(retry_state.get("attempts") or 0)
    elapsed = now - first_seen

    if next_try and now < next_try and elapsed < PENDING_EVENT_MAX_SECS:
      continue

    order_detail = None
    try:
      od_resp = await ifood_request(client, "GET", f"{IFOOD_BASE}/order/v1.0/orders/{order_id}")
      if od_resp.status_code == 200:
        order_detail = od_resp.json()
        _order_detail_retry.pop(order_id, None)
      elif od_resp.status_code == 404 and elapsed < PENDING_EVENT_MAX_SECS:
        attempts += 1
        backoff = min(30, 2 ** min(attempts, 5))
        retry_state.update({"first_seen": first_seen, "attempts": attempts, "next_try": now + backoff})
        _order_detail_retry[order_id] = retry_state
        logger.warning(f"Order detail not ready (pending) order_id={order_id} retry_in={backoff}s elapsed={elapsed}s")
        continue
      else:
        logger.error(f"Order detail pending failed order_id={order_id} status={od_resp.status_code}: {od_resp.text}")
        if elapsed >= PENDING_EVENT_MAX_SECS:
          _order_detail_retry.pop(order_id, None)
    except Exception as e:
      logger.error(f"Order detail pending fetch error {order_id}: {e}")
      if elapsed < PENDING_EVENT_MAX_SECS:
        attempts += 1
        retry_state.update({"first_seen": first_seen, "attempts": attempts, "next_try": now + 30})
        _order_detail_retry[order_id] = retry_state
        continue

    if order_detail is None and elapsed < PENDING_EVENT_MAX_SECS:
      continue

    events = list((state.get("events") or {}).values())
    for ev in events:
      enriched.append({"event": ev, "order": order_detail})
    _pending_events_by_order.pop(order_id, None)

  if enriched:
    await _forward_enriched(client, enriched)


@app.post("/orders/{order_id}/cancel")
async def cancel_order(order_id: str, body: CancelRequest):
  async with httpx.AsyncClient(timeout=10) as client:
    # Determine if this is a Shipping (POS) order to choose the proper endpoint.
    is_shipping = False
    try:
      detail_resp = await ifood_request(client, "GET", f"{IFOOD_BASE}/order/v1.0/orders/{order_id}")
      if detail_resp.status_code == 200:
        detail = detail_resp.json() or {}
        is_shipping = (str(detail.get("salesChannel") or "")).upper() == "POS"
    except Exception as e:
      logger.warning(f"Order detail fetch error for cancel order_id={order_id}: {e}")

    # Load cancellation reasons so the PDV can choose a valid code for the current order moment.
    reasons_url = f"{IFOOD_BASE}/order/v1.0/orders/{order_id}/cancellationReasons"
    if is_shipping:
      reasons_url = f"{IFOOD_BASE}/shipping/v1.0/orders/{order_id}/cancellationReasons"

    reasons: List[Dict[str, Any]] = []
    try:
      reasons_resp = await ifood_request(client, "GET", reasons_url)
      if reasons_resp.status_code == 200:
        raw = reasons_resp.json() or []
        reasons = raw if isinstance(raw, list) else []
    except Exception as e:
      logger.warning(f"cancellationReasons fetch error order_id={order_id}: {e}")

    cancellation_code = (body.cancellationCode or "").strip() or (reasons[0].get("code") if reasons else "") or "817"
    cancel_reason = body.reason or "CANCELED_BY_MERCHANT"

    # Send cancel to the proper endpoint.
    cancel_url = (
      f"{IFOOD_BASE}/shipping/v1.0/orders/{order_id}/cancel"
      if is_shipping
      else f"{IFOOD_BASE}/order/v1.0/orders/{order_id}/requestCancellation"
    )

    payload = {"reason": cancel_reason, "cancellationCode": cancellation_code}

    resp = await ifood_request(client, "POST", cancel_url, json=payload, headers={"Content-Type": "application/json"})
    if resp.status_code == 404:
      logger.error(f"iFood cancel not found order_id={order_id} body={resp.text}")
      raise HTTPException(status_code=404, detail=resp.text)
    if resp.status_code not in (200, 202, 204):
      logger.error(f"iFood cancel failed order_id={order_id} status={resp.status_code} body={resp.text}")
      raise HTTPException(status_code=resp.status_code, detail=resp.text)

  return {"success": True}


@app.post("/disputes/{dispute_id}/accept")
async def accept_dispute(dispute_id: str, body: Dict[str, Any]):
  payload = body or {}
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(
      client,
      "POST",
      f"{IFOOD_BASE}/order/v1.0/disputes/{dispute_id}/accept",
      json=payload,
      headers={"Content-Type": "application/json"},
    )
    if resp.status_code not in (200, 201, 202, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {"success": True}


@app.post("/disputes/{dispute_id}/reject")
async def reject_dispute(dispute_id: str, body: Dict[str, Any]):
  payload = body or {}
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(
      client,
      "POST",
      f"{IFOOD_BASE}/order/v1.0/disputes/{dispute_id}/reject",
      json=payload,
      headers={"Content-Type": "application/json"},
    )
    if resp.status_code not in (200, 201, 202, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {"success": True}


@app.post("/disputes/{dispute_id}/alternatives/{alternative_id}")
async def alternative_dispute(dispute_id: str, alternative_id: str, body: Dict[str, Any]):
  payload = body or {}
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(
      client,
      "POST",
      f"{IFOOD_BASE}/order/v1.0/disputes/{dispute_id}/alternatives/{alternative_id}",
      json=payload,
      headers={"Content-Type": "application/json"},
    )
    if resp.status_code not in (200, 201, 202, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {"success": True}


@app.get("/media")
async def fetch_media(url: str):
  if not url:
    raise HTTPException(status_code=400, detail="url required")
  parsed = urlparse(url)
  if not parsed.scheme or not parsed.netloc:
    raise HTTPException(status_code=400, detail="invalid url")
  if parsed.scheme.lower() != "https":
    raise HTTPException(status_code=400, detail="invalid url scheme")
  if parsed.netloc not in _allowed_media_hosts:
    raise HTTPException(status_code=400, detail="url host not allowed")
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(
      client,
      "GET",
      url,
      headers={"Accept": "*/*"},
      follow_redirects=True,
    )
    if resp.status_code != 200:
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    content_type = resp.headers.get("Content-Type") or "application/octet-stream"
    return Response(content=resp.content, media_type=content_type)


@app.get("/orders/{order_id}/cancellationReasons")
async def list_cancellation_reasons(order_id: str):
  async with httpx.AsyncClient(timeout=10) as client:
    # Determine if this is a Shipping (POS) order.
    is_shipping = False
    try:
      detail_resp = await ifood_request(client, "GET", f"{IFOOD_BASE}/order/v1.0/orders/{order_id}")
      if detail_resp.status_code == 200:
        detail = detail_resp.json() or {}
        is_shipping = (str(detail.get("salesChannel") or "")).upper() == "POS"
    except Exception:
      pass

    reasons_url = f"{IFOOD_BASE}/order/v1.0/orders/{order_id}/cancellationReasons"
    if is_shipping:
      reasons_url = f"{IFOOD_BASE}/shipping/v1.0/orders/{order_id}/cancellationReasons"

    resp = await ifood_request(client, "GET", reasons_url)
    if resp.status_code not in (200, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    if not resp.text:
      return []
    data = resp.json() or []
    return data if isinstance(data, list) else []

async def _send_ifood_action(client: httpx.AsyncClient, headers: dict, order_id: str, action: str, delivery_code: Optional[str] = None):
  """
  Mapeia acoes para os endpoints oficiais. Todos os payloads sao vazios, exceto verifyDeliveryCode.
  - Para finalizar entrega, preferimos verifyDeliveryCode quando houver PIN (delivery_code).
  - Se nao houver PIN e a acao for arrivedAtDestination, retornamos erro.
  """
  base_paths = {
    "confirm": f"{IFOOD_BASE}/order/v1.0/orders/{order_id}/confirm",
    "startPreparation": f"{IFOOD_BASE}/order/v1.0/orders/{order_id}/startPreparation",
    "readyToPickup": f"{IFOOD_BASE}/order/v1.0/orders/{order_id}/readyToPickup",
    "dispatch": f"{IFOOD_BASE}/order/v1.0/orders/{order_id}/dispatch",
    # Entrega propria / logistica iFood
    "arrivedAtDestination": f"{IFOOD_BASE}/order/v1.0/logistics/orders/{order_id}/arrivedAtDestination",
    "verifyDeliveryCode": f"{IFOOD_BASE}/order/v1.0/orders/{order_id}/verifyDeliveryCode",
  }

  if action == "verifyDeliveryCode" and not delivery_code:
    raise HTTPException(status_code=400, detail="deliveryCode required to finalize delivery")

  if action == "arrivedAtDestination" and delivery_code:
    action = "verifyDeliveryCode"

  url = base_paths.get(action)
  if not url:
    return

  payload: Any = {}
  # verifyDeliveryCode exige c?digo informado
  if action == "verifyDeliveryCode":
    payload = {"deliveryCode": delivery_code or ""}
  resp = await ifood_request(client, "POST", url, json=payload, headers=headers, retry_401=True)
  if resp.status_code not in (200, 202, 204):
    logger.error(f"iFood event push failed action={action} {resp.status_code}: {resp.text}")
    raise HTTPException(status_code=resp.status_code, detail=resp.text)

  # Snapshot do status após ações críticas para diagnosticar dashboards
  order_status = None
  try:
    if action in ("startPreparation", "readyToPickup", "dispatch"):
      await asyncio.sleep(0.8)
      snap = await client.get(f"{IFOOD_BASE}/order/v1.0/orders/{order_id}", headers=headers)
      if snap.status_code == 200:
        detail = snap.json() or {}
        order_status = detail.get("status") or detail.get("fulfillment") or detail.get("orderStatus")
  except Exception as e:
    logger.warning(f"status snapshot failed action={action} order_id={order_id} err={e}")

  logger.info(f"iFood event push ok action={action} status={resp.status_code} snapshot={order_status}")


@app.post("/orders/{order_id}/progress")
async def push_event(order_id: str, body: EventRequest):
  """
  body.actions: lista de actions na ordem que devem ser disparadas (ex: ["confirm","startPreparation"])
  Mapeamento:
    - em preparação: confirm, startPreparation
    - pronto para retirada: readyToPickup
    - saiu para entrega: dispatch
    - entregue/concluído: arrivedAtDestination (ou verifyDeliveryCode se precisar validar código)
  """
  logger.info(f"[progress] order_id={order_id} actions={body.actions} deliveryCode={'yes' if body.deliveryCode else 'no'}")
  async with httpx.AsyncClient(timeout=10) as client:
    headers = {"Content-Type": "application/json"}
    for action in body.actions:
      await _send_ifood_action(client, headers, order_id, action, body.deliveryCode)
  return {"success": True}


def merchant_path(path: str, merchant_id: str) -> str:
  return f"{IFOOD_BASE}/merchant/v1.0/merchants/{merchant_id}{path}"


@app.get("/merchants")
async def list_merchants():
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(client, "GET", f"{IFOOD_BASE}/merchant/v1.0/merchants")
    if resp.status_code not in (200, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else []


@app.get("/merchants/{merchant_id}")
async def get_merchant(merchant_id: str):
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(client, "GET", f"{IFOOD_BASE}/merchant/v1.0/merchants/{merchant_id}")
    if resp.status_code not in (200, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {}


def logistics_path(path: str, order_id: str) -> str:
  # Logistics endpoints are under order/v1.0/logistics
  return f"{IFOOD_BASE}/order/v1.0/logistics/orders/{order_id}{path}"


@app.get("/logistics/orders/{order_id}")
async def get_logistics_order(order_id: str):
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(client, "GET", logistics_path("", order_id))
    if resp.status_code not in (200, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {}


@app.post("/logistics/orders/{order_id}/assignDriver")
async def logistics_assign_driver(order_id: str, body: LogisticsAssignDriverPayload):
  payload = {
    "workerName": body.workerName,
    "workerPhone": body.workerPhone,
    "workerVehicleType": body.workerVehicleType,
  }
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(
      client,
      "POST",
      logistics_path("/assignDriver", order_id),
      json=payload,
      headers={"Content-Type": "application/json"},
    )
    if resp.status_code not in (200, 201, 202, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {"success": True}


async def _logistics_action(order_id: str, action: str):
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(client, "POST", logistics_path(f"/{action}", order_id), headers={"Content-Type": "application/json"})
    if resp.status_code not in (200, 201, 202, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {"success": True}


@app.post("/logistics/orders/{order_id}/goingToOrigin")
async def logistics_going_to_origin(order_id: str):
  return await _logistics_action(order_id, "goingToOrigin")


@app.post("/logistics/orders/{order_id}/arrivedAtOrigin")
async def logistics_arrived_at_origin(order_id: str):
  return await _logistics_action(order_id, "arrivedAtOrigin")


@app.post("/logistics/orders/{order_id}/dispatch")
async def logistics_dispatch(order_id: str):
  return await _logistics_action(order_id, "dispatch")


@app.post("/logistics/orders/{order_id}/arrivedAtDestination")
async def logistics_arrived_at_destination(order_id: str):
  return await _logistics_action(order_id, "arrivedAtDestination")


@app.post("/logistics/orders/{order_id}/verifyDeliveryCode")
async def logistics_verify_delivery_code(order_id: str, body: LogisticsVerifyDeliveryCodePayload):
  # Official Order endpoint uses deliveryCode; Logistics docs mention 'code'. We accept 'code' and forward correctly.
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(
      client,
      "POST",
      f"{IFOOD_BASE}/order/v1.0/orders/{order_id}/verifyDeliveryCode",
      json={"deliveryCode": body.code},
      headers={"Content-Type": "application/json"},
      retry_401=True,
    )
    if resp.status_code not in (200, 201, 202, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {"success": True}


def shipping_path(path: str, order_id: str) -> str:
  return f"{IFOOD_BASE}/shipping/v1.0/orders/{order_id}{path}"

def shipping_merchant_path(path: str, merchant_id: str) -> str:
  return f"{IFOOD_BASE}/shipping/v1.0/merchants/{merchant_id}{path}"


@app.get("/shipping/orders/{order_id}/deliveryAvailabilities")
async def shipping_delivery_availabilities(order_id: str):
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(client, "GET", shipping_path("/deliveryAvailabilities", order_id))
    if resp.status_code not in (200, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {}


@app.post("/shipping/orders/{order_id}/requestDriver")
async def shipping_request_driver(order_id: str, body: ShippingRequestDriverPayload):
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(
      client,
      "POST",
      shipping_path("/requestDriver", order_id),
      json={"quoteId": body.quoteId},
      headers={"Content-Type": "application/json"},
    )
    if resp.status_code not in (200, 201, 202, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {"success": True}


@app.post("/shipping/orders/{order_id}/cancelRequestDriver")
async def shipping_cancel_request_driver(order_id: str):
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(
      client,
      "POST",
      shipping_path("/cancelRequestDriver", order_id),
      headers={"Content-Type": "application/json"},
    )
    if resp.status_code not in (200, 201, 202, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {"success": True}


@app.get("/shipping/orders/{order_id}/tracking")
async def shipping_tracking(order_id: str):
  # Tracking is exposed by the Order API for iFood logistics; keep it here for convenience.
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(client, "GET", f"{IFOOD_BASE}/order/v1.0/orders/{order_id}/tracking")
    if resp.status_code not in (200, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {}


@app.get("/shipping/merchants/{merchant_id}/deliveryAvailabilities")
async def shipping_merchant_delivery_availabilities(merchant_id: str, latitude: float, longitude: float):
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(
      client,
      "GET",
      shipping_merchant_path("/deliveryAvailabilities", merchant_id),
      params={"latitude": latitude, "longitude": longitude},
    )
    if resp.status_code not in (200, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {}


@app.post("/shipping/merchants/{merchant_id}/orders")
async def shipping_create_order(merchant_id: str, body: Dict[str, Any]):
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(
      client,
      "POST",
      shipping_merchant_path("/orders", merchant_id),
      json=body,
      headers={"Content-Type": "application/json"},
    )
    if resp.status_code not in (200, 201, 202, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {"success": True}


@app.get("/shipping/orders/{order_id}/cancellationReasons")
async def shipping_cancellation_reasons(order_id: str):
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(
      client,
      "GET",
      f"{IFOOD_BASE}/shipping/v1.0/orders/{order_id}/cancellationReasons",
    )
    if resp.status_code not in (200, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else []


@app.post("/shipping/orders/{order_id}/cancel")
async def shipping_cancel_order(order_id: str, body: Dict[str, Any]):
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(
      client,
      "POST",
      f"{IFOOD_BASE}/shipping/v1.0/orders/{order_id}/cancel",
      json=body,
      headers={"Content-Type": "application/json"},
    )
    if resp.status_code not in (200, 201, 202, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {"success": True}


@app.post("/shipping/orders/{order_id}/userConfirmAddress")
async def shipping_user_confirm_address(order_id: str):
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(
      client,
      "POST",
      f"{IFOOD_BASE}/shipping/v1.0/orders/{order_id}/userConfirmAddress",
      headers={"Content-Type": "application/json"},
    )
    if resp.status_code not in (200, 201, 202, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {"success": True}


@app.post("/shipping/orders/{order_id}/deliveryAddressChangeRequest")
async def shipping_delivery_address_change_request(order_id: str, body: Dict[str, Any]):
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(
      client,
      "POST",
      f"{IFOOD_BASE}/shipping/v1.0/orders/{order_id}/deliveryAddressChangeRequest",
      json=body,
      headers={"Content-Type": "application/json"},
    )
    if resp.status_code not in (200, 201, 202, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {"success": True}


@app.post("/shipping/orders/{order_id}/acceptDeliveryAddressChange")
async def shipping_accept_delivery_address_change(order_id: str):
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(
      client,
      "POST",
      f"{IFOOD_BASE}/shipping/v1.0/orders/{order_id}/acceptDeliveryAddressChange",
      headers={"Content-Type": "application/json"},
    )
    if resp.status_code not in (200, 201, 202, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {"success": True}


@app.post("/shipping/orders/{order_id}/denyDeliveryAddressChange")
async def shipping_deny_delivery_address_change(order_id: str):
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(
      client,
      "POST",
      f"{IFOOD_BASE}/shipping/v1.0/orders/{order_id}/denyDeliveryAddressChange",
      headers={"Content-Type": "application/json"},
    )
    if resp.status_code not in (200, 201, 202, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {"success": True}


@app.get("/shipping/orders/{order_id}/safeDelivery")
async def shipping_safe_delivery(order_id: str):
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(
      client,
      "GET",
      f"{IFOOD_BASE}/shipping/v1.0/orders/{order_id}/safeDelivery",
    )
    if resp.status_code not in (200, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {}

@app.get("/merchants/{merchant_id}/opening-hours")
async def get_opening_hours(merchant_id: str):
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(client, "GET", merchant_path("/opening-hours", merchant_id))
    if resp.status_code not in (200, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {"shifts": []}


@app.put("/merchants/{merchant_id}/opening-hours")
async def put_opening_hours(merchant_id: str, body: OpeningHoursPayload):
  payload = {
    "storeId": body.storeId or merchant_id,
    "shifts": body.shifts or []
  }
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(
      client,
      "PUT",
      merchant_path("/opening-hours", merchant_id),
      json=payload,
      headers={"Content-Type": "application/json"},
    )
    if resp.status_code not in (200, 202, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return {"success": True}


@app.get("/merchants/{merchant_id}/status")
async def get_status(merchant_id: str):
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(client, "GET", merchant_path("/status", merchant_id))
    if resp.status_code not in (200, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {}


@app.get("/merchants/{merchant_id}/interruptions")
async def list_interruptions(merchant_id: str):
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(client, "GET", merchant_path("/interruptions", merchant_id))
    if resp.status_code not in (200, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else []


@app.post("/merchants/{merchant_id}/interruptions")
async def create_interruption(merchant_id: str, body: InterruptionPayload):
  description = (body.description or body.reason or "Pausa operacional").strip()
  payload = {
    "start": body.start,
    "end": body.end,
    "reason": body.reason,
    "description": description
  }
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(
      client,
      "POST",
      merchant_path("/interruptions", merchant_id),
      json=payload,
      headers={"Content-Type": "application/json"},
    )
    if resp.status_code not in (200, 201, 202, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return resp.json() if resp.text else {"success": True}


@app.delete("/merchants/{merchant_id}/interruptions/{interruption_id}")
async def delete_interruption(merchant_id: str, interruption_id: str):
  async with httpx.AsyncClient(timeout=10) as client:
    resp = await ifood_request(client, "DELETE", merchant_path(f"/interruptions/{interruption_id}", merchant_id))
    if resp.status_code not in (200, 202, 204):
      raise HTTPException(status_code=resp.status_code, detail=resp.text)
    return {"success": True}


async def poll_events_once():
  try:
    url = f"{IFOOD_BASE}/order/v1.0/events:polling"
    if POLL_EXCLUDE_HEARTBEAT:
      url = url + "?excludeHeartbeat=true"
    params: Dict[str, str] = {}
    if POLL_CATEGORIES:
      params["categories"] = POLL_CATEGORIES
    if POLL_GROUPS:
      params["groups"] = POLL_GROUPS
    if POLL_TYPES:
      params["types"] = POLL_TYPES
    if params:
      separator = "&" if "?" in url else "?"
      qs = "&".join([f"{k}={v}" for k, v in params.items()])
      url = f"{url}{separator}{qs}"
    merchant_ids = await _load_polling_merchants(False)
    batches = _chunks(merchant_ids, 100) if merchant_ids else [[]]

    async with httpx.AsyncClient(timeout=15) as client:
      for batch in batches:
        headers: Dict[str, str] = {}
        if batch:
          headers["x-polling-merchants"] = ",".join(batch)

        resp = await ifood_request(client, "GET", url, headers=headers)
        if resp.status_code == 204:
          _events_status.update({"last_poll_at": int(time.time()), "last_poll_count": 0, "last_error": None, "last_params": params})
          await _flush_pending_events(client)
          continue
        if resp.status_code == 429:
          logger.error("iFood polling rate-limited (429). Backing off for one interval.")
          return
        if resp.status_code == 403 and resp.headers.get("content-type", "").startswith("application/json"):
          try:
            payload = resp.json() or {}
            unauthorized = payload.get("unauthorizedMerchants") or []
            if unauthorized:
              logger.error(f"Polling forbidden for merchants: {unauthorized}")
          except Exception:
            pass
          logger.error(f"iFood polling forbidden (403): {resp.text}")
          continue
        if resp.status_code != 200:
          logger.error(f"iFood polling error {resp.status_code}: {resp.text}")
          _events_status.update({"last_poll_at": int(time.time()), "last_poll_count": 0, "last_error": resp.text, "last_params": params})
          continue

        events = resp.json() or []
        if not events:
          _events_status.update({"last_poll_at": int(time.time()), "last_poll_count": 0, "last_error": None, "last_params": params})
          await _flush_pending_events(client)
          continue

        # Deduplicate by id and sort by createdAt (API can deliver out of order).
        seen_ids = set()
        normalized = []
        for ev in events if isinstance(events, list) else []:
          if not isinstance(ev, dict):
            continue
          eid = ev.get("eventId") or ev.get("id")
          eid = str(eid or "").strip()
          if not eid or eid in seen_ids:
            continue
          seen_ids.add(eid)
          normalized.append(ev)
        normalized.sort(key=lambda e: _parse_created_at(e.get("createdAt")))

        logger.info(f"iFood events received count={len(normalized)} merchants_batch={len(batch)}")
        _events_status.update({"last_poll_at": int(time.time()), "last_poll_count": len(normalized), "last_error": None, "last_params": params})

        now = int(time.time())
        _prune_seen_events(now)

        # ACK immediately after polling (required by homologation).
        await _ack_events(client, normalized)

        fresh_events: List[Dict[str, Any]] = []
        for ev in normalized:
          eid = ev.get("eventId") or ev.get("id")
          eid = str(eid or "").strip()
          if not eid:
            continue
          if _is_duplicate_event(eid, now):
            continue
          _seen_event_ids[eid] = now
          fresh_events.append(ev)

        enriched: List[Dict[str, Any]] = []

        for ev in fresh_events:
          order_id = ev.get("orderId") or ev.get("id")
          if not order_id:
            continue
          event_id = str(ev.get("eventId") or ev.get("id") or "").strip()

          # Retry order details up to ~10 minutes when PLACED arrives before details are available (404).
          retry_state = _order_detail_retry.get(order_id) or {"first_seen": now, "next_try": 0, "attempts": 0}
          first_seen = int(retry_state.get("first_seen") or now)
          next_try = int(retry_state.get("next_try") or 0)
          attempts = int(retry_state.get("attempts") or 0)
          elapsed = now - first_seen

          if next_try and now < next_try and elapsed < PENDING_EVENT_MAX_SECS:
            _queue_pending_event(order_id, event_id, ev, now)
            continue

          order_detail = None
          try:
            od_resp = await ifood_request(client, "GET", f"{IFOOD_BASE}/order/v1.0/orders/{order_id}")
            if od_resp.status_code == 200:
              order_detail = od_resp.json()
              _order_detail_retry.pop(order_id, None)
            elif od_resp.status_code == 404 and elapsed < PENDING_EVENT_MAX_SECS:
              attempts += 1
              backoff = min(30, 2 ** min(attempts, 5))
              retry_state.update({"first_seen": first_seen, "attempts": attempts, "next_try": now + backoff})
              _order_detail_retry[order_id] = retry_state
              logger.warning(f"Order detail not ready (404) order_id={order_id} retry_in={backoff}s elapsed={elapsed}s")
              _queue_pending_event(order_id, event_id, ev, now)
              continue
            else:
              logger.error(f"Order detail {order_id} failed {od_resp.status_code}: {od_resp.text}")
              # After 10 minutes, stop retrying and forward event without details (best-effort).
              if elapsed >= PENDING_EVENT_MAX_SECS:
                _order_detail_retry.pop(order_id, None)
          except Exception as e:
            logger.error(f"Order detail fetch error {order_id}: {e}")
            if elapsed < PENDING_EVENT_MAX_SECS:
              attempts += 1
              retry_state.update({"first_seen": first_seen, "attempts": attempts, "next_try": now + 30})
              _order_detail_retry[order_id] = retry_state
              _queue_pending_event(order_id, event_id, ev, now)
              continue

          if order_detail is None and elapsed < PENDING_EVENT_MAX_SECS:
            _queue_pending_event(order_id, event_id, ev, now)
            continue

          enriched.append({"event": ev, "order": order_detail})

        await _forward_enriched(client, enriched)
        await _flush_pending_events(client)
  except Exception as e:
    logger.error(f"Polling loop error: {e}")
    _events_status.update({"last_error": str(e)})


async def background_polling():
  while True:
    try:
      await poll_events_once()
    except Exception as e:
      logger.error(f"background_polling error: {e}")
    await asyncio.sleep(EVENTS_POLL_INTERVAL)


@app.on_event("startup")
async def start_polling():
  asyncio.create_task(background_polling())


@app.get("/events/status")
async def events_status():
  return _events_status
