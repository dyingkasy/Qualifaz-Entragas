import { Order, Company, User, Driver, QualityIssue, ExternalApiToken } from '../types';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:4000';
let AUTH_TOKEN = import.meta.env.VITE_API_TOKEN || '';
let AUTH_COMPANY_ID = '';

export const setAuthContext = (token: string, companyId: string) => {
  AUTH_TOKEN = token || '';
  AUTH_COMPANY_ID = companyId || '';
};

const jsonFetch = async <T>(url: string, options: RequestInit = {}): Promise<T> => {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> || {})
  };
  if (AUTH_TOKEN) headers['Authorization'] = `Bearer ${AUTH_TOKEN}`;
  if (AUTH_COMPANY_ID) headers['x-company-id'] = AUTH_COMPANY_ID;
  const res = await fetch(url, {
    ...options,
    headers
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Request failed (${res.status}): ${text}`);
  }
  return res.json();
};

const blobFetch = async (url: string, options: RequestInit = {}): Promise<Blob> => {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> || {})
  };
  if (AUTH_TOKEN) headers['Authorization'] = `Bearer ${AUTH_TOKEN}`;
  if (AUTH_COMPANY_ID) headers['x-company-id'] = AUTH_COMPANY_ID;
  const res = await fetch(url, {
    ...options,
    headers
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Request failed (${res.status}): ${text}`);
  }
  return res.blob();
};

const startPoll = (fn: () => void | Promise<void>, intervalMs: number) => {
  let stopped = false;
  const tick = async () => {
    if (stopped) return;
    try {
      await fn();
    } catch (err) {
      console.error('Polling error', err);
    } finally {
      if (!stopped) {
        setTimeout(tick, intervalMs);
      }
    }
  };
  tick();
  return () => {
    stopped = true;
  };
};

const startSSE = (url: string, handler: (data: any) => void) => {
  let stopped = false;
  let eventSource: EventSource | null = null;

  const connect = () => {
    if (stopped) return;
    const tokenQuery = AUTH_TOKEN ? `token=${encodeURIComponent(AUTH_TOKEN)}` : '';
    const companyQuery = AUTH_COMPANY_ID ? `companyId=${encodeURIComponent(AUTH_COMPANY_ID)}` : '';
    const qs = [tokenQuery, companyQuery].filter(Boolean).join('&');
    const fullUrl = qs ? `${url}?${qs}` : url;
    eventSource = new EventSource(fullUrl);
    eventSource.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data);
        handler(parsed);
      } catch (err) {
        console.error('Failed to parse SSE payload', err);
      }
    };
    eventSource.onerror = () => {
      if (eventSource) eventSource.close();
      if (!stopped) {
        setTimeout(connect, 3000);
      }
    };
  };

  connect();

  return () => {
    stopped = true;
    if (eventSource) eventSource.close();
  };
};

// --- COMPANIES ---

export const subscribeToCompanies = (companyId: string, callback: (companies: Company[]) => void) => {
  let current: Company[] = [];
  const load = async () => {
    const data = await jsonFetch<Company[]>(`${API_BASE}/companies`);
    current = data;
    callback(current);
  };
  load();

  // updates/all requer token + companyId nos params (enviados pelo startSSE)
  const unsubscribeSSE = startSSE(`${API_BASE}/events/updates/all`, (payload) => {
    if (payload.type !== 'company') return;
    if (payload.action === 'upsert' && payload.data) {
      const exists = current.find(c => c.id === payload.data.id);
      if (exists) {
        current = current.map(c => c.id === payload.data.id ? payload.data : c);
      } else {
        current = [...current, payload.data];
      }
    }
    if (payload.action === 'delete' && payload.id) {
      current = current.filter(c => c.id !== payload.id);
    }
    callback([...current]);
  });

  return () => {
    unsubscribeSSE();
  };
};

export const addCompanyToFirestore = async (company: Company) => {
  await jsonFetch<Company>(`${API_BASE}/companies`, {
    method: 'POST',
    body: JSON.stringify(company)
  });
};

export const updateCompanyInFirestore = async (company: Company) => {
  // Generic update endpoint is legacy-safe and does NOT accept sensitive fields (integrations, print config).
  const body: any = { ...company };
  delete body.integrations;
  delete body.printEnabled;
  delete body.printAutoOnAccept;
  delete body.printFeedLines;
  delete body.printPrinterName;

  await jsonFetch<Company>(`${API_BASE}/companies/${company.id}`, {
    method: 'PUT',
    body: JSON.stringify(body)
  });

  // Dedicated endpoints for sensitive configs (kept separate from generic company update).
  const ifood = Array.isArray(company.integrations)
    ? company.integrations.find((i) => i?.provider === 'IFOOD')
    : null;
  if (ifood) {
    await jsonFetch<Company>(`${API_BASE}/companies/${company.id}/integrations/ifood`, {
      method: 'PUT',
      body: JSON.stringify(ifood)
    });
  }
};

export const deleteCompanyFromFirestore = async (companyId: string) => {
  await jsonFetch<{ ok: boolean }>(`${API_BASE}/companies/${companyId}`, { method: 'DELETE' });
};

// --- COMPANY SCHEDULE / STATUS ---
export const fetchOpeningHours = async (companyId: string) => {
  return jsonFetch<{ shifts: any[] }>(`${API_BASE}/companies/${companyId}/opening-hours`);
};

export const saveOpeningHours = async (companyId: string, shifts: any[]) => {
  return jsonFetch(`${API_BASE}/companies/${companyId}/opening-hours`, {
    method: 'PUT',
    body: JSON.stringify({ shifts })
  });
};

export const fetchCompanyStatus = async (companyId: string) => {
  return jsonFetch<any>(`${API_BASE}/companies/${companyId}/status`);
};

export const listInterruptions = async (companyId: string) => {
  return jsonFetch<any[]>(`${API_BASE}/companies/${companyId}/interruptions`);
};

export const createInterruption = async (companyId: string, payload: { start?: string; end?: string; reason?: string }) => {
  return jsonFetch(`${API_BASE}/companies/${companyId}/interruptions`, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
};

export const deleteInterruption = async (companyId: string, interruptionId: string) => {
  return jsonFetch(`${API_BASE}/companies/${companyId}/interruptions/${interruptionId}`, {
    method: 'DELETE'
  });
};

// --- iFood Merchant (homologation endpoints) ---
export const fetchMerchantStatus = async (merchantId: string) => {
  return jsonFetch<any>(`${API_BASE}/merchants/${encodeURIComponent(merchantId)}/status`);
};

export const fetchMerchantOpeningHours = async (merchantId: string) => {
  return jsonFetch<{ shifts: any[] }>(`${API_BASE}/merchants/${encodeURIComponent(merchantId)}/opening-hours`);
};

export const saveMerchantOpeningHours = async (merchantId: string, shifts: any[]) => {
  return jsonFetch(`${API_BASE}/merchants/${encodeURIComponent(merchantId)}/opening-hours`, {
    method: 'PUT',
    body: JSON.stringify({ shifts })
  });
};

export const listMerchantInterruptions = async (merchantId: string) => {
  return jsonFetch<any[]>(`${API_BASE}/merchants/${encodeURIComponent(merchantId)}/interruptions`);
};

export const createMerchantInterruption = async (merchantId: string, payload: { start?: string; end?: string; reason?: string }) => {
  const description = payload.reason || 'Pausa operacional';
  return jsonFetch(`${API_BASE}/merchants/${encodeURIComponent(merchantId)}/interruptions`, {
    method: 'POST',
    body: JSON.stringify({ ...payload, description })
  });
};

export const deleteMerchantInterruption = async (merchantId: string, interruptionId: string) => {
  return jsonFetch(`${API_BASE}/merchants/${encodeURIComponent(merchantId)}/interruptions/${encodeURIComponent(interruptionId)}`, {
    method: 'DELETE'
  });
};

// --- iFood Shipping (homologation endpoints) ---
export const shippingOrderDeliveryAvailabilities = async (orderId: string) => {
  return jsonFetch<any>(`${API_BASE}/shipping/v1.0/orders/${encodeURIComponent(orderId)}/deliveryAvailabilities`, { method: 'GET' });
};

export const shippingRequestDriver = async (orderId: string, quoteId: string) => {
  return jsonFetch<any>(`${API_BASE}/shipping/v1.0/orders/${encodeURIComponent(orderId)}/requestDriver`, {
    method: 'POST',
    body: JSON.stringify({ quoteId })
  });
};

export const shippingCancelRequestDriver = async (orderId: string) => {
  return jsonFetch<any>(`${API_BASE}/shipping/v1.0/orders/${encodeURIComponent(orderId)}/cancelRequestDriver`, {
    method: 'POST'
  });
};

export const shippingTracking = async (orderId: string) => {
  return jsonFetch<any>(`${API_BASE}/shipping/v1.0/orders/${encodeURIComponent(orderId)}/tracking`, { method: 'GET' });
};

export const shippingMerchantDeliveryAvailabilities = async (merchantId: string, latitude: string, longitude: string) => {
  const qs = new URLSearchParams({ latitude, longitude });
  return jsonFetch<any>(`${API_BASE}/shipping/v1.0/merchants/${encodeURIComponent(merchantId)}/deliveryAvailabilities?${qs.toString()}`, { method: 'GET' });
};

export const shippingCreateOrder = async (merchantId: string, payload: any) => {
  return jsonFetch<any>(`${API_BASE}/shipping/v1.0/merchants/${encodeURIComponent(merchantId)}/orders`, {
    method: 'POST',
    body: JSON.stringify(payload || {})
  });
};

export const shippingCancellationReasons = async (orderId: string) => {
  return jsonFetch<any>(`${API_BASE}/shipping/v1.0/orders/${encodeURIComponent(orderId)}/cancellationReasons`, { method: 'GET' });
};

export const shippingCancelOrder = async (orderId: string, payload: { reason?: string; cancellationCode?: string }) => {
  return jsonFetch<any>(`${API_BASE}/shipping/v1.0/orders/${encodeURIComponent(orderId)}/cancel`, {
    method: 'POST',
    body: JSON.stringify(payload || {})
  });
};

export const shippingUserConfirmAddress = async (orderId: string) => {
  return jsonFetch<any>(`${API_BASE}/shipping/v1.0/orders/${encodeURIComponent(orderId)}/userConfirmAddress`, { method: 'POST' });
};

export const shippingDeliveryAddressChangeRequest = async (orderId: string, payload: any) => {
  return jsonFetch<any>(`${API_BASE}/shipping/v1.0/orders/${encodeURIComponent(orderId)}/deliveryAddressChangeRequest`, {
    method: 'POST',
    body: JSON.stringify(payload || {})
  });
};

export const shippingAcceptDeliveryAddressChange = async (orderId: string) => {
  return jsonFetch<any>(`${API_BASE}/shipping/v1.0/orders/${encodeURIComponent(orderId)}/acceptDeliveryAddressChange`, { method: 'POST' });
};

export const shippingDenyDeliveryAddressChange = async (orderId: string) => {
  return jsonFetch<any>(`${API_BASE}/shipping/v1.0/orders/${encodeURIComponent(orderId)}/denyDeliveryAddressChange`, { method: 'POST' });
};

export const shippingSafeDelivery = async (orderId: string) => {
  return jsonFetch<any>(`${API_BASE}/shipping/v1.0/orders/${encodeURIComponent(orderId)}/safeDelivery`, { method: 'GET' });
};

// --- USERS ---

export const findUserByEmail = async (email: string): Promise<User | null> => {
  const users = await jsonFetch<User[]>(`${API_BASE}/users?email=${encodeURIComponent(email)}`);
  return users[0] || null;
};

export const subscribeToUsers = (companyId: string, callback: (users: User[]) => void) => {
  let current: User[] = [];
  const load = async () => {
    const data = await jsonFetch<User[]>(`${API_BASE}/users?companyId=${encodeURIComponent(companyId)}`);
    current = data;
    callback(current);
  };
  load();

  const unsubscribeSSE = startSSE(`${API_BASE}/events/updates/${companyId}`, (payload) => {
    if (payload.type !== 'user') return;
    if (payload.action === 'upsert' && payload.data) {
      const exists = current.find(u => u.id === payload.data.id);
      if (exists) {
        current = current.map(u => u.id === payload.data.id ? payload.data : u);
      } else {
        current = [...current, payload.data];
      }
    }
    if (payload.action === 'delete' && payload.id) {
      current = current.filter(u => u.id !== payload.id);
    }
    callback([...current]);
  });

  return () => {
    unsubscribeSSE();
  };
};

export const saveUserToFirestore = async (user: User) => {
  await jsonFetch<User>(`${API_BASE}/users`, {
    method: 'POST',
    body: JSON.stringify(user)
  });
};

export const updateUserInFirestore = async (user: User) => {
  await jsonFetch<User>(`${API_BASE}/users/${user.id}`, {
    method: 'PUT',
    body: JSON.stringify(user)
  });
};

export const deleteUserFromFirestore = async (userId: string) => {
  await jsonFetch<{ ok: boolean }>(`${API_BASE}/users/${userId}`, { method: 'DELETE' });
};

// --- ORDERS ---

export const fetchInitialOrders = async (companyId: string): Promise<Order[]> => {
  return jsonFetch<Order[]>(`${API_BASE}/orders?companyId=${encodeURIComponent(companyId)}`);
};

export const subscribeToOrders = (companyId: string, callback: (order: Order) => void) => {
  const unsubscribe = startSSE(`${API_BASE}/events/orders/${companyId}`, (payload) => {
    try {
      const order: Order = payload;
      callback(order);
    } catch (err) {
      console.error('Failed to handle SSE order payload', err);
    }
  });
  return unsubscribe;
};

export const checkForNewOrders = async (companyId: string, provider: string) => {
  await jsonFetch(`${API_BASE}/orders/simulate`, {
    method: 'POST',
    body: JSON.stringify({ companyId, provider })
  });
};

export const updateOrderStatusInFirestore = async (orderId: string, status: string, items?: any[], driverId?: string, deliveryCode?: string) => {
  await jsonFetch(`${API_BASE}/orders/${orderId}`, {
    method: 'PATCH',
    body: JSON.stringify({ status, items, driverId, deliveryCode })
  });
};

export const listOrderDisputes = async (orderId: string) => {
  return jsonFetch<any[]>(`${API_BASE}/orders/${encodeURIComponent(orderId)}/disputes`);
};

export const listOrderEvents = async (orderId: string, limit = 200) => {
  const qs = limit ? `?limit=${encodeURIComponent(String(limit))}` : '';
  return jsonFetch<any[]>(`${API_BASE}/orders/${encodeURIComponent(orderId)}/events${qs}`);
};

export const listCompanyDisputes = async () => {
  return jsonFetch<any[]>(`${API_BASE}/disputes`);
};

export const fetchIFoodEvidence = async (url: string): Promise<Blob> => {
  const target = `${API_BASE}/integrations/ifood/media?url=${encodeURIComponent(url)}`;
  return blobFetch(target, { method: 'GET' });
};

export const acceptOrderDispute = async (disputeId: string, payload: { reason?: string; detailReason?: string }) => {
  return jsonFetch(`${API_BASE}/integrations/ifood/disputes/${encodeURIComponent(disputeId)}/accept`, {
    method: 'POST',
    body: JSON.stringify(payload || {})
  });
};

export const rejectOrderDispute = async (disputeId: string, payload: { reason: string }) => {
  return jsonFetch(`${API_BASE}/integrations/ifood/disputes/${encodeURIComponent(disputeId)}/reject`, {
    method: 'POST',
    body: JSON.stringify(payload || {})
  });
};

export const alternativeOrderDispute = async (disputeId: string, alternativeId: string, payload: any) => {
  return jsonFetch(`${API_BASE}/integrations/ifood/disputes/${encodeURIComponent(disputeId)}/alternatives/${encodeURIComponent(alternativeId)}`, {
    method: 'POST',
    body: JSON.stringify(payload || {})
  });
};

export const deleteOrderFromFirestore = async (orderId: string) => {
  await jsonFetch<{ ok?: boolean }>(`${API_BASE}/orders/${orderId}`, {
    method: 'DELETE'
  });
};

// --- VALIDATION ---
export interface ValidationResult {
  success: boolean;
  message?: string;
  expiresIn?: number;
}

export type IFoodMerchant = {
  id?: string;
  name?: string;
  [key: string]: any;
};

export const validateIntegration = async (provider: string, credentials: any): Promise<ValidationResult> => {
  if (provider !== 'IFOOD') {
    return { success: true, message: 'Provider não suportado, passando.' };
  }
  const merchantId = credentials?.merchantId || '';
  const res = await jsonFetch<ValidationResult>(`${API_BASE}/integrations/ifood/validate`, {
    method: 'POST',
    body: JSON.stringify({ merchantId })
  });
  return res;
};

// --- DRIVERS ---
export const listIFoodMerchants = async (): Promise<IFoodMerchant[]> => {
  return jsonFetch<IFoodMerchant[]>(`${API_BASE}/integrations/ifood/merchants`, { method: 'GET' });
};

export const getIFoodMerchant = async (merchantId: string): Promise<IFoodMerchant> => {
  return jsonFetch<IFoodMerchant>(`${API_BASE}/integrations/ifood/merchants/${encodeURIComponent(merchantId)}`, { method: 'GET' });
};

export const subscribeToDrivers = (companyId: string, callback: (drivers: Driver[]) => void) => {
  let current: Driver[] = [];
  const load = async () => {
    const data = await jsonFetch<Driver[]>(`${API_BASE}/drivers?companyId=${encodeURIComponent(companyId)}`);
    current = data;
    callback(current);
  };
  load();

  const unsubscribeSSE = startSSE(`${API_BASE}/events/updates/${companyId}`, (payload) => {
    if (payload.type !== 'driver') return;
    if (payload.action === 'upsert' && payload.data) {
      const exists = current.find(d => d.id === payload.data.id);
      if (exists) {
        current = current.map(d => d.id === payload.data.id ? payload.data : d);
      } else {
        current = [...current, payload.data];
      }
    }
    if (payload.action === 'delete' && payload.id) {
      current = current.filter(d => d.id !== payload.id);
    }
    callback([...current]);
  });

  return () => {
    unsubscribeSSE();
  };
};

export const saveDriverToFirestore = async (driver: Driver) => {
  await jsonFetch(`${API_BASE}/drivers`, {
    method: 'POST',
    body: JSON.stringify(driver)
  });
};

export const deleteDriverFromFirestore = async (driverId: string) => {
  await jsonFetch(`${API_BASE}/drivers/${driverId}`, { method: 'DELETE' });
};

// --- ISSUES ---
export const subscribeToIssues = (companyId: string, callback: (issues: QualityIssue[]) => void) => {
  let current: QualityIssue[] = [];
  const load = async () => {
    const data = await jsonFetch<QualityIssue[]>(`${API_BASE}/issues?companyId=${encodeURIComponent(companyId)}`);
    current = data;
    callback(current);
  };
  load();

  const unsubscribeSSE = startSSE(`${API_BASE}/events/updates/${companyId}`, (payload) => {
    if (payload.type !== 'issue') return;
    if (payload.action === 'upsert' && payload.data) {
      const exists = current.find(i => i.id === payload.data.id);
      if (exists) {
        current = current.map(i => i.id === payload.data.id ? payload.data : i);
      } else {
        current = [payload.data, ...current];
      }
    }
    if (payload.action === 'delete' && payload.id) {
      current = current.filter(i => i.id !== payload.id);
    }
    callback([...current]);
  });

  return () => {
    unsubscribeSSE();
  };
};

export const addIssueToFirestore = async (issue: QualityIssue) => {
  await jsonFetch(`${API_BASE}/issues`, {
    method: 'POST',
    body: JSON.stringify(issue)
  });
};

export const deleteIssueFromFirestore = async (issueId: string) => {
  await jsonFetch(`${API_BASE}/issues/${issueId}`, { method: 'DELETE' });
};

export const updateIssueInFirestore = async (issue: QualityIssue) => {
  await jsonFetch(`${API_BASE}/issues`, {
    method: 'POST',
    body: JSON.stringify(issue)
  });
};

// --- IFOOD ORDER CONTROL ---
export const cancelIFoodOrder = async (orderId: string, payload?: { reason?: string; cancellationCode?: string }) => {
  return jsonFetch(`${API_BASE}/integrations/ifood/orders/${orderId}/cancel`, {
    method: 'POST',
    body: JSON.stringify(payload || {})
  });
};

export type IFoodCancellationReason = {
  code?: string;
  title?: string;
  description?: string;
  details?: string;
};

export const listIFoodCancellationReasons = async (orderId: string): Promise<IFoodCancellationReason[]> => {
  return jsonFetch(`${API_BASE}/integrations/ifood/orders/${encodeURIComponent(orderId)}/cancellationReasons`, {
    method: 'GET'
  });
};

// --- PRINTING ---
export const reprintKitchenTicket = async (orderId: string) => {
  return jsonFetch(`${API_BASE}/print/orders/${encodeURIComponent(orderId)}/reprint`, {
    method: 'POST',
  });
};

// --- iFood Shipping (request iFood driver) ---
export const getIFoodDeliveryAvailabilities = async (orderId: string): Promise<any> => {
  return jsonFetch(`${API_BASE}/integrations/ifood/shipping/orders/${encodeURIComponent(orderId)}/deliveryAvailabilities`, { method: 'GET' });
};

export const requestIFoodDriver = async (orderId: string, quoteId: string): Promise<any> => {
  return jsonFetch(`${API_BASE}/integrations/ifood/shipping/orders/${encodeURIComponent(orderId)}/requestDriver`, {
    method: 'POST',
    body: JSON.stringify({ quoteId })
  });
};

export const cancelIFoodDriverRequest = async (orderId: string): Promise<any> => {
  return jsonFetch(`${API_BASE}/integrations/ifood/shipping/orders/${encodeURIComponent(orderId)}/cancelRequestDriver`, {
    method: 'POST'
  });
};

export const getIFoodTracking = async (orderId: string): Promise<any> => {
  return jsonFetch(`${API_BASE}/integrations/ifood/shipping/orders/${encodeURIComponent(orderId)}/tracking`, { method: 'GET' });
};

// --- EXTERNAL API TOKENS (ADMIN UI) ---
export const listExternalApiTokens = async (): Promise<ExternalApiToken[]> => {
  return jsonFetch<ExternalApiToken[]>(`${API_BASE}/external-api/tokens`);
};

export const createExternalApiToken = async (payload: { name: string; expiresAt?: number; scopes: string[] }) => {
  return jsonFetch<{ token: string; tokenInfo: ExternalApiToken }>(`${API_BASE}/external-api/tokens`, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
};

export const revokeExternalApiToken = async (tokenId: string) => {
  return jsonFetch<{ ok: boolean }>(`${API_BASE}/external-api/tokens/${encodeURIComponent(tokenId)}/revoke`, {
    method: 'POST'
  });
};

export const deleteExternalApiToken = async (tokenId: string) => {
  return jsonFetch<{ ok: boolean }>(`${API_BASE}/external-api/tokens/${encodeURIComponent(tokenId)}`, {
    method: 'DELETE'
  });
};

export const revealExternalApiToken = async (tokenId: string) => {
  return jsonFetch<{ token: string }>(`${API_BASE}/external-api/tokens/${encodeURIComponent(tokenId)}/reveal`);
};
