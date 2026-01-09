import express from 'express';
import cors from 'cors';
import { Pool } from 'pg';
import fetch from 'node-fetch';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const {
  PORT = 4000,
  DB_HOST = 'db',
  DB_PORT = 5432,
  DB_USER = 'deliveryhub',
  DB_PASSWORD = 'deliveryhub',
  DB_NAME = 'deliveryhub',
  CORS_ORIGIN = '*',
  IFOOD_SERVICE_URL = 'http://ifood:5001',
  API_TOKEN = 'changeme'
} = process.env;

const app = express();
app.set('etag', false);
app.use(cors({ origin: CORS_ORIGIN === '*' ? true : CORS_ORIGIN, credentials: false }));
app.use(express.json());

// Public downloads (e.g., Print Agent installer). Place files under server/downloads/ in the image.
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
app.use(
  '/downloads',
  express.static(path.join(__dirname, 'downloads'), {
    setHeaders: (res) => {
      res.setHeader('Cache-Control', 'no-store');
    }
  })
);
app.get('/downloads/*', (req, res) => {
  const html = `
    <!doctype html>
    <html lang="pt-BR">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>DeliveryHub Print Agent</title>
        <style>
          body{font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;margin:40px;color:#0f172a}
          code{background:#f1f5f9;padding:2px 6px;border-radius:6px}
          .box{background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:16px;max-width:820px}
          h1{font-size:18px;margin:0 0 12px}
          p{margin:8px 0}
        </style>
      </head>
      <body>
        <div class="box">
          <h1>Instalador do Print Agent não encontrado</h1>
          <p>Coloque o instalador em <code>server/downloads/DeliveryHubPrintAgentSetup.exe</code> e faça rebuild do container <code>api</code>.</p>
          <p>Depois recarregue a página e clique em “Baixar instalador” novamente.</p>
        </div>
      </body>
    </html>
  `.trim();

  const accept = String(req.headers.accept || '');
  if (accept.includes('text/html')) {
    return res.status(404).type('html').send(html);
  }
  return res.status(404).json({
    success: false,
    message: 'Installer not found on server. Place it under server/downloads/ and rebuild the api image.'
  });
});

const pool = new Pool({
  host: DB_HOST,
  port: Number(DB_PORT),
  user: DB_USER,
  password: DB_PASSWORD,
  database: DB_NAME
});

const orderStreams = new Map(); // companyId -> response list
const updateStreams = new Map(); // companyId | 'all' -> response list

const sha256Hex = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
const generateExternalToken = () => `dhx_${crypto.randomBytes(32).toString('base64url')}`;

const parseBearerToken = (req) => {
  const raw = String(req.headers?.authorization || '').trim();
  if (!raw) return '';
  const match = raw.match(/^Bearer\s+(.+)$/i);
  return String(match?.[1] || '').trim();
};

const coerceArray = (value) => {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

const hasAllScopes = (scopes, required) => {
  const set = new Set((Array.isArray(scopes) ? scopes : []).map((s) => String(s || '').trim()).filter(Boolean));
  return (required || []).every((r) => set.has(r));
};

const requireScopes = (req, res, required) => {
  if (req.auth?.scheme !== 'external_token') {
    res.status(403).json({ success: false, message: 'Forbidden' });
    return false;
  }
  if (!hasAllScopes(req.auth?.scopes, required)) {
    res.status(403).json({ success: false, message: 'Missing scope' });
    return false;
  }
  return true;
};

const isAllowedExternalTokenRequest = (req) => {
  const method = String(req.method || '').toUpperCase();
  const p = String(req.path || '');
  if (method === 'GET' && p === '/v1/me') return true;
  if (p === '/v1/print/config' && (method === 'GET' || method === 'PUT')) return true;
  if (method === 'GET' && p === '/v1/ifood/orders') return true;
  if (method === 'PATCH' && /^\/orders\/[^/]+$/.test(p)) return true;

  // Keep current print endpoints compatible; allow external-token usage in the future (company-bound).
  if (method === 'GET' && p === '/print/jobs/next') return true;
  if (method === 'POST' && /^\/print\/jobs\/[^/]+\/ack$/.test(p)) return true;
  if (method === 'POST' && /^\/print\/orders\/[^/]+\/reprint$/.test(p)) return true;
  if (method === 'POST' && /^\/print\/orders\/[^/]+\/cancel$/.test(p)) return true;
  return false;
};

const authenticateExternalToken = async (rawToken) => {
  const token = String(rawToken || '').trim();
  if (!token) return null;
  const tokenHash = sha256Hex(token);
  const { rows } = await pool.query(
    `
      SELECT id, company_id, scopes, expires_at, revoked_at
      FROM external_api_tokens
      WHERE token_hash = $1
      LIMIT 1;
    `,
    [tokenHash]
  );
  if (!rows.length) return null;
  const row = rows[0] || {};
  return {
    id: row.id,
    companyId: row.company_id,
    scopes: coerceArray(row.scopes).map((s) => String(s || '').trim()).filter(Boolean),
    expiresAt: row.expires_at != null ? Number(row.expires_at) : null,
    revokedAt: row.revoked_at != null ? Number(row.revoked_at) : null
  };
};

const authGuard = async (req, res, next) => {
  // Skip iFood ingest and health
  if (req.path === '/health' || req.path.startsWith('/integrations/ifood/events') || req.path.startsWith('/downloads')) {
    return next();
  }
  // Allow open user lookup by email (login flow)
  if (req.path === '/users' && req.method === 'GET' && req.query.email) {
    return next();
  }
  try {
    const bearer = parseBearerToken(req);
    const queryToken = String(req.query?.token || '').trim();

    // 1) Legacy global API token (supports bearer or query token)
    const presented = bearer || queryToken;
    if (API_TOKEN && presented === API_TOKEN) {
      req.auth = { scheme: 'api_token' };

      let companyIdHeader = req.headers['x-company-id'] || req.query.companyId;
       if (!companyIdHeader) {
         const match = req.path.match(/^\/companies\/([^/]+)(?:\/|$)/);
         if (match && match[1]) companyIdHeader = match[1];
       }
      const isUpdatesAll = req.path.startsWith('/events/updates/all');
      const isCompaniesGet = req.path === '/companies' && req.method === 'GET';
      const isUserLookup = req.path === '/users' && req.method === 'GET' && !!req.query.email;
      const isHomologationPath = req.path === '/merchants'
        || req.path.startsWith('/merchants/')
        || req.path.startsWith('/shipping/v1.0/');

      if (!companyIdHeader && !isUpdatesAll && !isCompaniesGet && !isUserLookup && !isHomologationPath) {
        return res.status(400).json({ success: false, message: 'Missing companyId' });
      }
      req.companyId = companyIdHeader || (isUpdatesAll ? 'all' : undefined);
      return next();
    }

    // 2) External token (API-EXTERNA): ONLY via Authorization: Bearer <token>
    if (bearer) {
      const tokenInfo = await authenticateExternalToken(bearer);
      if (!tokenInfo) return res.status(401).json({ success: false, message: 'Unauthorized' });

      const now = Date.now();
      if (tokenInfo.revokedAt) return res.status(401).json({ success: false, message: 'Token revoked' });
      if (tokenInfo.expiresAt != null && tokenInfo.expiresAt < now) return res.status(401).json({ success: false, message: 'Token expired' });
      if (!tokenInfo.companyId) return res.status(401).json({ success: false, message: 'Token has no company' });

      // Gold rule: companyId comes exclusively from the authenticated token.
      req.auth = {
        scheme: 'external_token',
        tokenId: tokenInfo.id,
        companyId: tokenInfo.companyId,
        scopes: tokenInfo.scopes
      };
      req.companyId = tokenInfo.companyId;

      // Best-effort last_used_at tracking (do not fail the request).
      pool.query('UPDATE external_api_tokens SET last_used_at=$2 WHERE id=$1', [tokenInfo.id, now]).catch(() => {});

      // Prevent accidental/unsafe usage of legacy endpoints with external tokens.
      if (!isAllowedExternalTokenRequest(req)) {
        return res.status(403).json({ success: false, message: 'Forbidden' });
      }
      return next();
    }

    return res.status(401).json({ success: false, message: 'Unauthorized' });
  } catch (err) {
    console.error('authGuard error', err);
    return res.status(500).json({ success: false, message: 'Auth error' });
  }
};

app.use(authGuard);

const enforceLegacyCompanyMatch = (req, res, companyIdFromPath) => {
  if (req.auth?.scheme !== 'api_token') return true;
  const headerCompanyId = req.companyId;
  if (!headerCompanyId || headerCompanyId === 'all') {
    res.status(403).json({ success: false, message: 'Forbidden' });
    return false;
  }
  if (String(companyIdFromPath || '') !== String(headerCompanyId)) {
    res.status(403).json({ success: false, message: 'Forbidden' });
    return false;
  }
  return true;
};

const dbInit = async () => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS companies (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      logo_url TEXT,
      cnpj TEXT,
      address TEXT,
      phone TEXT,
      is_active BOOLEAN DEFAULT true,
      integrations JSONB DEFAULT '[]'::jsonb,
      opening_hours JSONB DEFAULT '[]'::jsonb,
      current_interruption JSONB,
      auto_open BOOLEAN DEFAULT true,
      auto_accept_ifood BOOLEAN DEFAULT false,
      print_enabled BOOLEAN DEFAULT false,
      print_auto_on_accept BOOLEAN DEFAULT true,
      print_feed_lines INTEGER DEFAULT 4,
      print_printer_name TEXT,
      finance_config JSONB
    );
  `);
  await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS opening_hours JSONB DEFAULT '[]'::jsonb;`);
  await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS current_interruption JSONB;`);
  await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS auto_open BOOLEAN DEFAULT true;`);
  await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS auto_accept_ifood BOOLEAN DEFAULT false;`);
  await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS print_enabled BOOLEAN DEFAULT false;`);
  await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS print_auto_on_accept BOOLEAN DEFAULT true;`);
  await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS print_feed_lines INTEGER DEFAULT 4;`);
  await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS print_printer_name TEXT;`);
  await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS finance_config JSONB;`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL,
      company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,
      permissions JSONB DEFAULT '[]'::jsonb,
      allowed_companies JSONB DEFAULT '[]'::jsonb,
      created_at BIGINT
    );
  `);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS allowed_companies JSONB DEFAULT '[]'::jsonb;`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      display_id TEXT,
      customer_name TEXT,
      customer_phone TEXT,
      customer_document TEXT,
      delivery_address TEXT,
      channel TEXT,
      items JSONB DEFAULT '[]'::jsonb,
      status TEXT,
      created_at BIGINT,
      updated_at BIGINT,
      total_amount NUMERIC(12,2),
      driver_id TEXT,
      estimated_delivery_time BIGINT,
      issue_reported TEXT,
      is_pickup BOOLEAN DEFAULT false,
      company_id TEXT,
      payment_method TEXT,
      order_type TEXT,
      order_timing TEXT,
      preparation_start_at BIGINT,
      scheduled_start_at BIGINT,
      scheduled_end_at BIGINT,
      delivered_by TEXT,
      pickup_code TEXT,
      delivery_drop_code TEXT,
      customer_localizer TEXT,
      delivery_observations TEXT,
      payment_json JSONB,
      benefits_json JSONB,
      ifood_order JSONB,
      ifood_event JSONB,
      requires_delivery_code BOOLEAN DEFAULT false
    );
  `);
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_phone TEXT;`);
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_document TEXT;`);
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_address TEXT;`);
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS is_pickup BOOLEAN DEFAULT false;`);
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS order_type TEXT;`);
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS order_timing TEXT;`);
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS preparation_start_at BIGINT;`);
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS scheduled_start_at BIGINT;`);
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS scheduled_end_at BIGINT;`);
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivered_by TEXT;`);
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS pickup_code TEXT;`);
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_drop_code TEXT;`);
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_localizer TEXT;`);
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_observations TEXT;`);
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_json JSONB;`);
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS benefits_json JSONB;`);
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS ifood_order JSONB;`);
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS ifood_event JSONB;`);
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS requires_delivery_code BOOLEAN DEFAULT false;`);
  await pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS updated_at BIGINT;`);
  await pool.query(`UPDATE orders SET updated_at = created_at WHERE updated_at IS NULL;`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS order_disputes (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      company_id TEXT NOT NULL,
      status TEXT,
      action TEXT,
      handshake_type TEXT,
      handshake_group TEXT,
      timeout_action TEXT,
      expires_at BIGINT,
      dispute_json JSONB,
      settlement_json JSONB,
      response_json JSONB,
      created_at BIGINT,
      updated_at BIGINT
    );
  `);
  await pool.query(`ALTER TABLE order_disputes ADD COLUMN IF NOT EXISTS status TEXT;`);
  await pool.query(`ALTER TABLE order_disputes ADD COLUMN IF NOT EXISTS action TEXT;`);
  await pool.query(`ALTER TABLE order_disputes ADD COLUMN IF NOT EXISTS handshake_type TEXT;`);
  await pool.query(`ALTER TABLE order_disputes ADD COLUMN IF NOT EXISTS handshake_group TEXT;`);
  await pool.query(`ALTER TABLE order_disputes ADD COLUMN IF NOT EXISTS timeout_action TEXT;`);
  await pool.query(`ALTER TABLE order_disputes ADD COLUMN IF NOT EXISTS expires_at BIGINT;`);
  await pool.query(`ALTER TABLE order_disputes ADD COLUMN IF NOT EXISTS dispute_json JSONB;`);
  await pool.query(`ALTER TABLE order_disputes ADD COLUMN IF NOT EXISTS settlement_json JSONB;`);
  await pool.query(`ALTER TABLE order_disputes ADD COLUMN IF NOT EXISTS response_json JSONB;`);
  await pool.query(`ALTER TABLE order_disputes ADD COLUMN IF NOT EXISTS created_at BIGINT;`);
  await pool.query(`ALTER TABLE order_disputes ADD COLUMN IF NOT EXISTS updated_at BIGINT;`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS order_events (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      company_id TEXT NOT NULL,
      merchant_id TEXT,
      code TEXT,
      full_code TEXT,
      event_group TEXT,
      sales_channel TEXT,
      created_at BIGINT,
      metadata JSONB,
      raw_event JSONB
    );
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_order_events_order ON order_events(order_id);`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_order_events_company ON order_events(company_id);`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_order_events_created_at ON order_events(created_at);`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS drivers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT,
      vehicle_type TEXT,
      driver_type TEXT DEFAULT 'FREELANCER',
      platform_name TEXT,
      status TEXT,
      active_orders INTEGER DEFAULT 0,
      company_id TEXT REFERENCES companies(id) ON DELETE CASCADE
    );
  `);
  await pool.query(`ALTER TABLE drivers ADD COLUMN IF NOT EXISTS driver_type TEXT DEFAULT 'FREELANCER';`);
  await pool.query(`ALTER TABLE drivers ADD COLUMN IF NOT EXISTS platform_name TEXT;`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS issues (
      id TEXT PRIMARY KEY,
      order_display_id TEXT,
      type TEXT,
      description TEXT,
      channel TEXT,
      cost NUMERIC(12,2),
      reported_at BIGINT,
      status TEXT,
      company_id TEXT REFERENCES companies(id) ON DELETE CASCADE
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS print_jobs (
      id TEXT PRIMARY KEY,
      company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,
      order_id TEXT,
      kind TEXT,
      payload JSONB DEFAULT '{}'::jsonb,
      status TEXT DEFAULT 'PENDING',
      attempts INTEGER DEFAULT 0,
      last_error TEXT,
      created_at BIGINT,
      printed_at BIGINT
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS external_api_tokens (
      id TEXT PRIMARY KEY,
      company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      token_prefix TEXT,
      token_ciphertext TEXT,
      token_nonce TEXT,
      scopes JSONB DEFAULT '[]'::jsonb,
      created_at BIGINT,
      expires_at BIGINT,
      last_used_at BIGINT,
      revoked_at BIGINT
    );
  `);
  await pool.query(`ALTER TABLE external_api_tokens ADD COLUMN IF NOT EXISTS token_ciphertext TEXT;`);
  await pool.query(`ALTER TABLE external_api_tokens ADD COLUMN IF NOT EXISTS token_nonce TEXT;`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_external_api_tokens_company ON external_api_tokens(company_id);`);
  await pool.query(`DELETE FROM external_api_tokens WHERE company_id IS NULL;`);
  await pool.query(`ALTER TABLE external_api_tokens ALTER COLUMN company_id SET NOT NULL;`);
};

const mapCompanyRow = (row) => ({
  id: row.id,
  name: row.name,
  logoUrl: row.logo_url || undefined,
  cnpj: row.cnpj || undefined,
  address: row.address || undefined,
  phone: row.phone || undefined,
  isActive: row.is_active,
  integrations: Array.isArray(row.integrations)
    ? row.integrations
    : (typeof row.integrations === 'string'
        ? (() => { try { const parsed = JSON.parse(row.integrations); return Array.isArray(parsed) ? parsed : []; } catch { return []; } })()
        : []),
  openingHours: Array.isArray(row.opening_hours)
    ? row.opening_hours
    : (typeof row.opening_hours === 'string'
        ? (() => { try { const parsed = JSON.parse(row.opening_hours); return Array.isArray(parsed) ? parsed : []; } catch { return []; } })()
        : []),
  currentInterruption: row.current_interruption,
  autoOpen: row.auto_open,
  autoAcceptIFood: row.auto_accept_ifood,
  printEnabled: row.print_enabled === true,
  printAutoOnAccept: row.print_auto_on_accept !== false,
  printFeedLines: row.print_feed_lines != null ? Number(row.print_feed_lines) : 4,
  printPrinterName: row.print_printer_name || undefined,
  financeConfig: row.finance_config
    ? (typeof row.finance_config === 'string'
        ? (() => { try { return JSON.parse(row.finance_config); } catch { return undefined; } })()
        : row.finance_config)
    : undefined
});

const padOrTrim = (s, width) => {
  const str = String(s ?? '');
  if (str.length === width) return str;
  if (str.length > width) return str.slice(0, width);
  return str.padEnd(width, ' ');
};

const wrapText = (text, width) => {
  const raw = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!raw) return [''];
  const out = [];
  let line = '';
  for (const word of raw.split(' ')) {
    if (!line) {
      line = word;
      continue;
    }
    if ((line + ' ' + word).length <= width) {
      line = line + ' ' + word;
    } else {
      out.push(line);
      line = word;
    }
  }
  if (line) out.push(line);
  return out.length ? out : [''];
};

const summarizeIFoodPayments = (payment) => {
  if (!payment || typeof payment !== 'object') return null;
  const methods = Array.isArray(payment.methods) ? payment.methods : [];

  const toNumber = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const money = (v) => {
    const n = toNumber(v);
    return n == null ? null : `R$ ${n.toFixed(2)}`;
  };
  const sumByType = (t) =>
    methods
      .filter((m) => String(m?.type || '').toUpperCase() === t)
      .reduce((acc, m) => acc + (toNumber(m?.value) || 0), 0);

  const onlineRaw = toNumber(payment.prepaid);
  const offlineRaw = toNumber(payment.pending);
  const online = onlineRaw != null ? onlineRaw : (methods.length ? sumByType('ONLINE') : null);
  const offline = offlineRaw != null ? offlineRaw : (methods.length ? sumByType('OFFLINE') : null);

  const details = methods
    .map((m) => {
      const type = String(m?.type || '').toUpperCase();
      const method = String(m?.method || '').toUpperCase();
      const value = money(m?.value);
      const brand = m?.card?.brand ? String(m.card.brand) : '';
      const changeFor = m?.cash?.changeFor != null ? money(m.cash.changeFor) : null;

      const parts = [type, method].filter(Boolean);
      if (brand) parts.push(brand);
      if (value) parts.push(value);
      if (changeFor) parts.push(`troco p/ ${changeFor}`);
      return parts.join(' ').trim();
    })
    .filter(Boolean);

  return {
    online: online != null ? money(online) : null,
    offline: offline != null ? money(offline) : null,
    details,
  };
};

const summarizeIFoodBenefits = (benefits) => {
  if (!Array.isArray(benefits)) return null;
  const toNumber = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const money = (v) => {
    const n = toNumber(v);
    return n == null ? null : `R$ ${n.toFixed(2)}`;
  };
  const lines = [];

  for (const b of benefits) {
    const value = money(b?.value);
    if (!value) continue;
    const target = String(b?.target || '').trim();
    const sponsorship = Array.isArray(b?.sponsorshipValues) ? b.sponsorshipValues : [];
    const sponsors = sponsorship
      .map((s) => {
        const name = String(s?.name || '').trim();
        const val = money(s?.value);
        return name && val ? `${name} ${val}` : null;
      })
      .filter(Boolean);
    const head = target ? `${value} (${target})` : value;
    lines.push(sponsors.length ? `${head} - ${sponsors.join(' | ')}` : head);
  }

  return lines.length ? lines : null;
};

const summarizeIFoodSponsorship = (benefits) => {
  if (!Array.isArray(benefits)) return null;
  const totals = {};
  for (const b of benefits) {
    const sponsorship = Array.isArray(b?.sponsorshipValues) ? b.sponsorshipValues : [];
    for (const s of sponsorship) {
      const name = String(s?.name || '').trim();
      const value = Number(s?.value);
      if (!name || !Number.isFinite(value)) continue;
      totals[name] = (totals[name] || 0) + value;
    }
  }
  const entries = Object.entries(totals)
    .map(([name, value]) => {
      if (!Number.isFinite(value)) return null;
      return { name, value };
    })
    .filter(Boolean);
  return entries.length ? entries : null;
};

const pickOrderTypeLabel = (orderType) => {
  const t = String(orderType || '').trim().toUpperCase();
  if (t === 'TAKEOUT') return 'Pra Retirar';
  if (t === 'DINE_IN' || t === 'INDOOR') return 'Na Mesa';
  return 'Delivery';
};

const formatDateTime = (value) => {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value || '');
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const renderKitchenTicket = (company, order) => {
  // 80mm printers commonly support ~48 columns. Using 48 improves readability on most thermal printers.
  const width = 48;
  const feedLines = Math.max(0, Math.min(15, Number(company?.printFeedLines ?? 4) || 0));
  const sep = '-'.repeat(width);
  const strongSep = '='.repeat(width);
  const lines = [];

  const clip = (s = '') => String(s ?? '').slice(0, width);
  const add = (s = '') => lines.push(clip(s));
  const money = (value) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return '';
    // Keep numeric formatting consistent even when printer/OS locale varies.
    return `R$ ${n.toFixed(2)}`;
  };
  const right = (s = '') => {
    const raw = String(s ?? '').slice(0, width);
    return add(' '.repeat(Math.max(0, width - raw.length)) + raw);
  };
  const twoCol = (leftText, rightText) => {
    const r = String(rightText ?? '').trim();
    const l = String(leftText ?? '').trim();
    if (!r) return add(l);
    const gap = 1;
    const maxLeft = Math.max(0, width - r.length - gap);
    if (maxLeft <= 0) return add(r.slice(0, width));
    if (l.length <= maxLeft) return add(l + ' '.repeat(maxLeft - l.length + gap) + r);
    add(l.slice(0, maxLeft));
    right(r);
  };
  const center = (s = '') => {
    const raw = String(s ?? '').trim();
    if (!raw) return add('');
    if (raw.length >= width) return add(raw.slice(0, width));
    const left = Math.floor((width - raw.length) / 2);
    return add(' '.repeat(left) + raw);
  };
  const addWrap = (label, value, opts = {}) => {
    const raw = String(value ?? '').trim();
    if (!raw) return;
    const indent = opts.indent || '';
    const first = `${label}: ${raw}`;
    const wrapped = wrapText(first, width - indent.length);
    wrapped.forEach((w, idx) => add(`${idx === 0 ? '' : indent}${w}`));
  };

  const rawOrder = order?.ifoodOrder || null;
  const deliveryAddress = rawOrder?.delivery?.deliveryAddress || null;
  const orderTypeLabel = pickOrderTypeLabel(order?.orderType || rawOrder?.orderType);
  const displayId = String(order?.displayId || order?.id || '').trim();

  center(`**** PEDIDO #${displayId || '-'} ****`);
  center(orderTypeLabel);
  center((company?.name || 'Empresa').toUpperCase());
  addWrap('CNPJ', company?.cnpj);
  addWrap('Fone', company?.phone);
  addWrap('Endereco', company?.address);
  add('');

  add(strongSep);
  add('');
  add(sep);

  addWrap('Canal', order?.channel);
  addWrap('Data do Pedido', formatDateTime(order?.createdAt || Date.now()));
  const deliveryDate =
    rawOrder?.delivery?.deliveryDateTime ||
    rawOrder?.takeout?.takeoutDateTime ||
    rawOrder?.dineIn?.deliveryDateTime ||
    rawOrder?.indoor?.deliveryDateTime ||
    order?.scheduledStartAt ||
    null;
  if (deliveryDate) {
    const label = order?.orderType === 'TAKEOUT' ? 'Data Retirada' : 'Data Entrega';
    addWrap(label, formatDateTime(deliveryDate));
  }
  add(sep);

  addWrap('Cliente', order?.customerName);
  addWrap('Fone', order?.customerPhone);
  addWrap('Doc', order?.customerDocument);
  const ordersCount = Number(rawOrder?.customer?.ordersCountOnMerchant);
  if (Number.isFinite(ordersCount) && ordersCount > 0) {
    addWrap('Pedidos na loja', String(ordersCount));
  }
  add('');
  if (order?.isPickup) {
    center(orderTypeLabel === 'Na Mesa' ? 'NA MESA' : 'RETIRADA');
  } else {
    center('ENTREGA');
    addWrap('Obs entrega', order?.deliveryObservations);
  }
  if (String(order?.channel || '').toLowerCase() === 'ifood') {
    addWrap('Localizador', order?.customerLocalizer);
    addWrap('Codigo coleta', order?.pickupCode);
    if (String(order?.orderTiming || '').toUpperCase() === 'SCHEDULED') {
      const s1 = order?.scheduledStartAt ? new Date(order.scheduledStartAt).toLocaleString('pt-BR') : '';
      const s2 = order?.scheduledEndAt ? new Date(order.scheduledEndAt).toLocaleString('pt-BR') : '';
      const span = [s1, s2].filter(Boolean).join(' - ');
      if (span) addWrap('Agendado', span);
    }
  }
  add(sep);

  add('ITENS DO PEDIDO');
  add(sep);
  const rawItems = Array.isArray(rawOrder?.items) ? rawOrder.items : [];
  const items = rawItems.length ? rawItems : (Array.isArray(order?.items) ? order.items : []);
  items.forEach((it, idx) => {
    const qty = Math.max(1, Number(it?.quantity ?? 1) || 1);
    const unit = String(it?.unit || '').trim();
    const name = String(it?.name || 'Item').trim();
    const itemPrice = it?.totalPrice ?? it?.price ?? it?.unitPrice;
    const priceText = itemPrice != null ? money(itemPrice) : '';
    const unitLabel = unit ? ` ${unit}` : '';
    const itemTitle = `${qty}${unitLabel} ${name}`;

    if (priceText && itemTitle.length <= width - priceText.length - 1) {
      twoCol(itemTitle, priceText);
    } else {
      wrapText(itemTitle, width).forEach((w) => add(w));
      if (priceText) right(priceText);
    }

    const options = Array.isArray(it?.options) ? it.options : [];
    options.forEach((opt) => {
      const oqty = Math.max(1, Number(opt?.quantity ?? 1) || 1);
      const ounit = String(opt?.unit || '').trim();
      const oname = String(opt?.name || 'Opcao').trim();
      const oprice = opt?.price ?? opt?.unitPrice;
      const opriceText = oprice != null ? money(oprice) : '';
      const oUnitLabel = ounit ? ` ${ounit}` : '';
      const oTitle = `+ ${oqty}${oUnitLabel} ${oname}`;
      if (opriceText && oTitle.length <= width - opriceText.length - 1) {
        twoCol(oTitle, opriceText);
      } else {
        wrapText(oTitle, width - 2).forEach((w) => add(`  ${w}`));
        if (opriceText) right(opriceText);
      }

      const customizations = Array.isArray(opt?.customizations)
        ? opt.customizations
        : (Array.isArray(opt?.customization) ? opt.customization : []);
      customizations.forEach((cust) => {
        const cqty = Math.max(1, Number(cust?.quantity ?? 1) || 1);
        const cname = String(cust?.name || 'Customizacao').trim();
        const cprice = cust?.price ?? cust?.unitPrice;
        const cpriceText = cprice != null ? money(cprice) : '';
        const cTitle = `- ${cqty}x ${cname}`;
        if (cpriceText && cTitle.length <= width - cpriceText.length - 1) {
          twoCol(cTitle, cpriceText);
        } else {
          wrapText(cTitle, width - 4).forEach((w) => add(`    ${w}`));
          if (cpriceText) right(cpriceText);
        }
      });
    });

    const obs = String(it?.observations || it?.observation || '').trim();
    if (obs) {
      wrapText(`Obs: ${obs}`, width - 2).forEach((w) => add(`  ${w}`));
    }

    if (idx !== items.length - 1) add(sep);
  });

  add(strongSep);
  const totals = rawOrder?.total || {};
  const subtotal = totals?.subTotal ?? null;
  const deliveryFee = totals?.deliveryFee ?? null;
  let benefitsTotal = totals?.benefits ?? null;
  const additionalFees = Array.isArray(rawOrder?.additionalFees) ? rawOrder.additionalFees : [];
  const additionalFeesTotal = additionalFees.reduce((acc, f) => acc + (Number(f?.value) || 0), 0);
  if (benefitsTotal == null && Array.isArray(order?.benefits)) {
    benefitsTotal = order.benefits.reduce((acc, b) => acc + (Number(b?.value) || 0), 0);
  }
  if (subtotal != null) addWrap('Valor total dos itens', money(subtotal));
  if (deliveryFee != null) addWrap('Taxa de entrega', money(deliveryFee));
  if (additionalFeesTotal) addWrap('Taxa adicional', money(additionalFeesTotal));
  if (benefitsTotal != null) addWrap('Desconto (IFOOD / LOJA)', money(benefitsTotal));
  const totalText = totals?.orderAmount != null ? money(totals.orderAmount) : (order?.totalAmount != null ? money(order.totalAmount) : '');
  if (totalText) addWrap('VALOR TOTAL', totalText);
  add(strongSep);

  if (String(order?.channel || '').toLowerCase() === 'ifood') {
    const benefitLines = summarizeIFoodBenefits(order?.benefits);
    const sponsorship = summarizeIFoodSponsorship(order?.benefits);
    if (benefitLines?.length) {
      add('');
      addWrap('Cupons', 'ver detalhes');
      for (const bl of benefitLines) addWrap('-', bl, { indent: '  ' });
      if (sponsorship?.length) {
        const parts = sponsorship.map((s) => `${s.name} ${money(s.value)}`).filter(Boolean).join(' | ');
        if (parts) addWrap('Subsidio', parts);
      }
      add(sep);
    }
  }

  if (String(order?.channel || '').toLowerCase() === 'ifood') {
    const pay = summarizeIFoodPayments(order?.payment);
    if (pay?.online || pay?.offline || (pay?.details || []).length) {
      add('');
      add('FORMAS DE PAGAMENTO');
      add(sep);
      if (pay?.online) addWrap('Pagamento Online', pay.online);
      if (pay?.offline) addWrap('Cobrar do Cliente', pay.offline);
      for (const d of pay?.details || []) addWrap('-', d, { indent: '  ' });
      add(sep);
    }
  }

  if (order?.customerDocument) {
    addWrap('Incluir CPF na nota fiscal', order.customerDocument);
  }

  if (orderTypeLabel === 'Delivery' && deliveryAddress) {
    add('');
    center(`ENTREGA PEDIDO #${displayId || '-'}`);
    addWrap('Endereco', deliveryAddress?.formattedAddress || order?.deliveryAddress);
    addWrap('Comp', deliveryAddress?.complement);
    addWrap('Ref', deliveryAddress?.reference);
    const cityState = [deliveryAddress?.city, deliveryAddress?.state].filter(Boolean).join(' - ');
    addWrap('Cidade', cityState);
    addWrap('CEP', deliveryAddress?.postalCode);
  }

  // Some printers/drivers collapse trailing empty lines; keep a space to force feed.
  for (let i = 0; i < feedLines; i++) add(' ');
  return { width, lines };
};

const renderDriverTicket = (company, order, driver) => {
  const width = 48;
  const feedLines = Math.max(0, Math.min(15, Number(company?.printFeedLines ?? 4) || 0));
  const sep = '-'.repeat(width);
  const strongSep = '='.repeat(width);
  const lines = [];

  const clip = (s = '') => String(s ?? '').slice(0, width);
  const add = (s = '') => lines.push(clip(s));
  const center = (s = '') => {
    const raw = String(s ?? '').trim();
    if (!raw) return add('');
    if (raw.length >= width) return add(raw.slice(0, width));
    const left = Math.floor((width - raw.length) / 2);
    return add(' '.repeat(left) + raw);
  };
  const addWrap = (label, value) => {
    const raw = String(value ?? '').trim();
    if (!raw) return;
    const first = `${label}: ${raw}`;
    wrapText(first, width).forEach((w) => add(w));
  };
  const money = (value) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return '';
    return `R$ ${n.toFixed(2)}`;
  };
  const twoCol = (leftText, rightText) => {
    const r = String(rightText ?? '').trim();
    const l = String(leftText ?? '').trim();
    if (!r) return add(l);
    const gap = 1;
    const maxLeft = Math.max(0, width - r.length - gap);
    if (maxLeft <= 0) return add(r.slice(0, width));
    if (l.length <= maxLeft) return add(l + ' '.repeat(maxLeft - l.length + gap) + r);
    add(l.slice(0, maxLeft));
    add(' '.repeat(Math.max(0, width - r.length)) + r);
  };

  const rawOrder = order?.ifoodOrder || null;
  const orderTypeLabel = pickOrderTypeLabel(order?.orderType || rawOrder?.orderType);
  const displayId = String(order?.displayId || order?.id || '').trim();

  center(`**** PEDIDO #${displayId || '-'} ****`);
  center(orderTypeLabel);
  center((company?.name || 'Empresa').toUpperCase());
  addWrap('CNPJ', company?.cnpj);
  addWrap('Fone', company?.phone);
  addWrap('Endereco', company?.address);
  add('');

  add(strongSep);
  add('');

  addWrap('Data do Pedido', formatDateTime(order?.createdAt || Date.now()));
  const deliveryDate =
    rawOrder?.delivery?.deliveryDateTime ||
    rawOrder?.takeout?.takeoutDateTime ||
    rawOrder?.dineIn?.deliveryDateTime ||
    rawOrder?.indoor?.deliveryDateTime ||
    order?.scheduledStartAt ||
    null;
  if (deliveryDate) {
    const label = order?.orderType === 'TAKEOUT' ? 'Data Retirada' : 'Data Entrega';
    addWrap(label, formatDateTime(deliveryDate));
  }
  add(sep);

  if (driver?.name) addWrap('Entregador', driver.name);
  if (driver?.phone) addWrap('Fone entregador', driver.phone);
  if (driver?.vehicleType) addWrap('Veiculo', driver.vehicleType);
  add(sep);

  addWrap('Cliente', order?.customerName);
  addWrap('Fone', order?.customerPhone);
  addWrap('Doc', order?.customerDocument);
  addWrap('Endereco', order?.deliveryAddress);
  addWrap('Obs entrega', order?.deliveryObservations);
  addWrap('Localizador', order?.customerLocalizer);
  addWrap('Codigo coleta', order?.pickupCode);
  if (String(order?.channel || '').toLowerCase() === 'ifood') {
    const pay = summarizeIFoodPayments(order?.payment);
    if (pay?.online) addWrap('Pago online', pay.online);
    if (pay?.offline) addWrap('Pendente', pay.offline);
    for (const d of pay?.details || []) addWrap('-', d);
  }
  add(sep);

  add('ITENS DO PEDIDO');
  add(sep);
  const rawItems = Array.isArray(rawOrder?.items) ? rawOrder.items : [];
  const items = rawItems.length ? rawItems : (Array.isArray(order?.items) ? order.items : []);
  items.forEach((it) => {
    const qty = Math.max(1, Number(it?.quantity ?? 1) || 1);
    const unit = String(it?.unit || '').trim();
    const name = String(it?.name || 'Item').trim();
    const itemPrice = it?.totalPrice ?? it?.price ?? it?.unitPrice;
    const priceText = itemPrice != null ? money(itemPrice) : '';
    const unitLabel = unit ? ` ${unit}` : '';
    const itemTitle = `${qty}${unitLabel} ${name}`;
    if (priceText && itemTitle.length <= width - priceText.length - 1) {
      twoCol(itemTitle, priceText);
    } else {
      wrapText(itemTitle, width).forEach((w) => add(w));
      if (priceText) add(' '.repeat(Math.max(0, width - priceText.length)) + priceText);
    }
    const options = Array.isArray(it?.options) ? it.options : [];
    options.forEach((opt) => {
      const oqty = Math.max(1, Number(opt?.quantity ?? 1) || 1);
      const oname = String(opt?.name || 'Opcao').trim();
      const oprice = opt?.price ?? opt?.unitPrice;
      const opriceText = oprice != null ? money(oprice) : '';
      const oTitle = `+ ${oqty}x ${oname}`;
      if (opriceText && oTitle.length <= width - opriceText.length - 1) {
        twoCol(oTitle, opriceText);
      } else {
        wrapText(oTitle, width - 2).forEach((w) => add(`  ${w}`));
        if (opriceText) add(' '.repeat(Math.max(0, width - opriceText.length)) + opriceText);
      }

      const customizations = Array.isArray(opt?.customizations)
        ? opt.customizations
        : (Array.isArray(opt?.customization) ? opt.customization : []);
      customizations.forEach((cust) => {
        const cqty = Math.max(1, Number(cust?.quantity ?? 1) || 1);
        const cname = String(cust?.name || 'Customizacao').trim();
        const cprice = cust?.price ?? cust?.unitPrice;
        const cpriceText = cprice != null ? money(cprice) : '';
        const cTitle = `- ${cqty}x ${cname}`;
        if (cpriceText && cTitle.length <= width - cpriceText.length - 1) {
          twoCol(cTitle, cpriceText);
        } else {
          wrapText(cTitle, width - 4).forEach((w) => add(`    ${w}`));
          if (cpriceText) add(' '.repeat(Math.max(0, width - cpriceText.length)) + cpriceText);
        }
      });
    });
  });

  add(strongSep);
  const totals = rawOrder?.total || {};
  const subtotal = totals?.subTotal ?? null;
  const deliveryFee = totals?.deliveryFee ?? null;
  let benefitsTotal = totals?.benefits ?? null;
  const additionalFees = Array.isArray(rawOrder?.additionalFees) ? rawOrder.additionalFees : [];
  const additionalFeesTotal = additionalFees.reduce((acc, f) => acc + (Number(f?.value) || 0), 0);
  if (benefitsTotal == null && Array.isArray(order?.benefits)) {
    benefitsTotal = order.benefits.reduce((acc, b) => acc + (Number(b?.value) || 0), 0);
  }
  if (subtotal != null) addWrap('Valor total dos itens', money(subtotal));
  if (deliveryFee != null) addWrap('Taxa de entrega', money(deliveryFee));
  if (additionalFeesTotal) addWrap('Taxa adicional', money(additionalFeesTotal));
  if (benefitsTotal != null) addWrap('Desconto (IFOOD / LOJA)', money(benefitsTotal));
  const totalText = totals?.orderAmount != null ? money(totals.orderAmount) : (order?.totalAmount != null ? money(order.totalAmount) : '');
  if (totalText) addWrap('VALOR TOTAL', totalText);
  add(strongSep);

  for (let i = 0; i < feedLines; i++) add(' ');
  return { width, lines };
};

const renderCancelTicket = (company, order) => {
  const width = 48;
  const feedLines = Math.max(0, Math.min(15, Number(company?.printFeedLines ?? 4) || 0));
  const sep = '-'.repeat(width);
  const strongSep = '='.repeat(width);
  const lines = [];

  const clip = (s = '') => String(s ?? '').slice(0, width);
  const add = (s = '') => lines.push(clip(s));
  const center = (s = '') => {
    const raw = String(s ?? '').trim();
    if (!raw) return add('');
    if (raw.length >= width) return add(raw.slice(0, width));
    const left = Math.floor((width - raw.length) / 2);
    return add(' '.repeat(left) + raw);
  };
  const addWrap = (label, value) => {
    const raw = String(value ?? '').trim();
    if (!raw) return;
    const first = `${label}: ${raw}`;
    wrapText(first, width).forEach((w) => add(w));
  };

  center((company?.name || 'Empresa').toUpperCase());
  addWrap('CNPJ', company?.cnpj);
  addWrap('Fone', company?.phone);
  addWrap('Endereco', company?.address);
  add('');

  center('CANCELAMENTO');
  add(strongSep);
  add('');

  const orderLabel = `PEDIDO ${String(order?.displayId || order?.id || '').trim()}`.trim();
  center(orderLabel);
  addWrap('Data', new Date(order?.updatedAt || order?.createdAt || Date.now()).toLocaleString('pt-BR'));
  addWrap('Status', 'CANCELADO');
  add(sep);

  addWrap('Cliente', order?.customerName);
  addWrap('Fone', order?.customerPhone);
  addWrap('Doc', order?.customerDocument);
  addWrap('Endereco', order?.deliveryAddress);
  addWrap('Obs entrega', order?.deliveryObservations);
  add(sep);

  addWrap('Canal', order?.channel);
  addWrap('Pagamento', order?.paymentMethod || '');
  if (order?.totalAmount != null) addWrap('Total', `R$ ${Number(order.totalAmount).toFixed(2)}`);

  for (let i = 0; i < feedLines; i++) add(' ');
  return { width, lines };
};

const getCompanyById = async (companyId) => {
  const { rows } = await pool.query('SELECT * FROM companies WHERE id=$1 LIMIT 1', [companyId]);
  return rows[0] ? mapCompanyRow(rows[0]) : null;
};

const getDriverById = async (companyId, driverId) => {
  if (!driverId) return null;
  const { rows } = await pool.query('SELECT * FROM drivers WHERE id=$1 AND company_id=$2 LIMIT 1', [driverId, companyId]);
  return rows[0] ? mapDriverRow(rows[0]) : null;
};

const enqueuePrintJob = async ({ companyId, orderId, kind, payload, idempotencyKey }) => {
  const id = idempotencyKey || `print_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const now = Date.now();
  try {
    await pool.query(
      `
        INSERT INTO print_jobs (id, company_id, order_id, kind, payload, status, attempts, created_at)
        VALUES ($1,$2,$3,$4,$5::jsonb,'PENDING',0,$6)
        ON CONFLICT (id) DO NOTHING;
      `,
      [id, companyId, orderId, kind, JSON.stringify(payload || {}), now]
    );
    console.log(`[print] enqueued id=${id} kind=${kind} company=${companyId} order=${orderId}`);
  } catch (e) {
    console.error(`[print] enqueue failed kind=${kind} company=${companyId} order=${orderId}`, e);
    throw e;
  }
  return id;
};

const mapUserRow = (row) => ({
  id: row.id,
  name: row.name,
  email: row.email,
  role: row.role,
  companyId: row.company_id,
  allowedCompanies: Array.isArray(row.allowed_companies)
    ? row.allowed_companies
    : (typeof row.allowed_companies === 'string'
        ? (() => { try { const parsed = JSON.parse(row.allowed_companies); return Array.isArray(parsed) ? parsed : []; } catch { return []; } })()
        : []),
  permissions: Array.isArray(row.permissions)
    ? row.permissions
    : (typeof row.permissions === 'string'
        ? (() => { try { const parsed = JSON.parse(row.permissions); return Array.isArray(parsed) ? parsed : []; } catch { return []; } })()
        : []),
  createdAt: row.created_at
});

const mapOrderRow = (row) => ({
  id: row.id,
  displayId: row.display_id,
  customerName: row.customer_name,
  customerPhone: row.customer_phone || undefined,
  customerDocument: row.customer_document || undefined,
  deliveryAddress: row.delivery_address || undefined,
  isPickup: row.is_pickup === true,
  channel: row.channel,
  items: Array.isArray(row.items)
    ? row.items
    : (typeof row.items === 'string'
        ? (() => { try { const parsed = JSON.parse(row.items); return Array.isArray(parsed) ? parsed : []; } catch { return []; } })()
        : []),
  status: row.status,
  createdAt: Number(row.created_at),
  updatedAt: row.updated_at != null ? Number(row.updated_at) : Number(row.created_at),
  totalAmount: Number(row.total_amount),
  driverId: row.driver_id || undefined,
  estimatedDeliveryTime: row.estimated_delivery_time ? Number(row.estimated_delivery_time) : undefined,
  issueReported: row.issue_reported || undefined,
  companyId: row.company_id,
  paymentMethod: row.payment_method || undefined,
  orderType: row.order_type || undefined,
  orderTiming: row.order_timing || undefined,
  preparationStartAt: row.preparation_start_at != null ? Number(row.preparation_start_at) : undefined,
  scheduledStartAt: row.scheduled_start_at != null ? Number(row.scheduled_start_at) : undefined,
  scheduledEndAt: row.scheduled_end_at != null ? Number(row.scheduled_end_at) : undefined,
  deliveredBy: row.delivered_by || undefined,
  pickupCode: row.pickup_code || undefined,
  deliveryDropCode: row.delivery_drop_code || undefined,
  customerLocalizer: row.customer_localizer || undefined,
  deliveryObservations: row.delivery_observations || undefined,
  payment: row.payment_json || undefined,
  benefits: row.benefits_json || undefined,
  ifoodOrder: row.ifood_order || undefined,
  ifoodEvent: row.ifood_event || undefined,
  requiresDeliveryCode: row.requires_delivery_code === true
});

const mapDisputeRow = (row) => ({
  id: row.id,
  orderId: row.order_id,
  companyId: row.company_id,
  status: row.status || undefined,
  action: row.action || undefined,
  handshakeType: row.handshake_type || undefined,
  handshakeGroup: row.handshake_group || undefined,
  timeoutAction: row.timeout_action || undefined,
  expiresAt: row.expires_at != null ? Number(row.expires_at) : undefined,
  createdAt: row.created_at != null ? Number(row.created_at) : undefined,
  dispute: row.dispute_json || undefined,
  settlement: row.settlement_json || undefined,
  response: row.response_json || undefined
});

const mapEventRow = (row) => ({
  id: row.id,
  orderId: row.order_id,
  companyId: row.company_id,
  merchantId: row.merchant_id || undefined,
  code: row.code || undefined,
  fullCode: row.full_code || undefined,
  group: row.event_group || undefined,
  salesChannel: row.sales_channel || undefined,
  createdAt: row.created_at != null ? Number(row.created_at) : undefined,
  metadata: row.metadata || undefined,
  raw: row.raw_event || undefined
});

const normalizeAlternativeType = (value) => {
  const raw = String(value || '').trim().toUpperCase();
  if (raw === 'ADDTIONAL_TIME') return 'ADDITIONAL_TIME';
  return raw;
};

const normalizeEventCode = (value) => String(value || '').trim().toUpperCase();

const mapIFoodEventGroup = (code, fullCode) => {
  const c = normalizeEventCode(code);
  const f = normalizeEventCode(fullCode);
  const inSet = (set) => set.has(c) || set.has(f);

  const orderStatus = new Set([
    'PLC', 'PLACED',
    'CFM', 'CONFIRMED',
    'SPS', 'SEPARATION_START', 'SEPARATION_STARTED',
    'SPE', 'SEPARATION_END', 'SEPARATION_ENDED',
    'RTP', 'READY_TO_PICKUP',
    'DSP', 'DISPATCHED',
    'CON', 'CONCLUDED',
    'CAN', 'CANCELLED'
  ]);
  if (inSet(orderStatus)) return 'ORDER_STATUS';

  const cancellationReq = new Set([
    'CAR', 'CANCELLATION_REQUESTED',
    'CARF', 'CANCELLATION_REQUEST_FAILED',
    'CCR', 'CONSUMER_CANCELLATION_REQUESTED',
    'CCA', 'CONSUMER_CANCELLATION_ACCEPTED',
    'CCD', 'CONSUMER_CANCELLATION_DENIED'
  ]);
  if (inSet(cancellationReq)) return 'CANCELLATION_REQUEST';

  const handshake = new Set(['HSD', 'HANDSHAKE_DISPUTE', 'HSS', 'HANDSHAKE_SETTLEMENT']);
  if (inSet(handshake)) return 'ORDER_HANDSHAKE';

  const delivery = new Set([
    'ADR', 'ASSIGN_DRIVER',
    'GTO', 'GOING_TO_ORIGIN',
    'AAO', 'ARRIVED_AT_ORIGIN',
    'DDD', 'DELIVERY_DRIVER_DEALLOCATED',
    'CLT', 'COLLECTED',
    'AAD', 'ARRIVED_AT_DESTINATION',
    'DRGO', 'DELIVERY_RETURNING_TO_ORIGIN',
    'DRDO', 'DELIVERY_RETURNED_TO_ORIGIN',
    'DCR', 'DELIVERY_CANCELLATION_REQUESTED',
    'DDCR', 'DELIVERY_DROP_CODE_REQUESTED',
    'DDCS', 'DELIVERY_DROP_CODE_VALIDATION_SUCCESS',
    'DRCR', 'DELIVERY_RETURN_CODE_REQUESTED',
    'DPCR', 'DELIVERY_PICKUP_CODE_REQUESTED',
    'DPCS', 'DELIVERY_PICKUP_CODE_VALIDATION_SUCCESS'
  ]);
  if (inSet(delivery)) return 'DELIVERY';

  const deliveryAddress = new Set([
    'DAR', 'DELIVERY_ADDRESS_CHANGE_REQUESTED',
    'DAU', 'DELIVERY_ADDRESS_CHANGE_USER_CONFIRMED',
    'DAA', 'DELIVERY_ADDRESS_CHANGE_ACCEPTED',
    'DAD', 'DELIVERY_ADDRESS_CHANGE_DENIED'
  ]);
  if (inSet(deliveryAddress)) return 'DELIVERY_ADDRESS';

  const deliveryGroup = new Set([
    'DGA', 'DELIVERY_GROUP_ASSIGNED',
    'DGD', 'DELIVERY_GROUP_DISMISSED',
    'DGAC', 'DELIVERY_GROUP_ASSOCIATED',
    'DGDC', 'DELIVERY_GROUP_DISSOCIATED',
    'DGU', 'DELIVERY_GROUP_UPDATED'
  ]);
  if (inSet(deliveryGroup)) return 'DELIVERY_GROUP';

  const deliveryOnDemand = new Set([
    'RDR', 'REQUEST_DRIVER',
    'RDS', 'REQUEST_DRIVER_SUCCESS',
    'RDF', 'REQUEST_DRIVER_FAILED',
    'DCRA', 'DELIVERY_CANCELLATION_REQUEST_ACCEPTED',
    'DCRR', 'DELIVERY_CANCELLATION_REQUEST_REJECTED'
  ]);
  if (inSet(deliveryOnDemand)) return 'DELIVERY_ONDEMAND';

  const deliveryComplement = new Set(['RTS', 'RETURN_TO_STORE']);
  if (inSet(deliveryComplement)) return 'DELIVERY_COMPLEMENT';

  const outros = new Set([
    'OPA', 'ORDER_PATCHED',
    'RPS', 'RECOMMENDED_PREPARATION_START',
    'PRS', 'PREPARATION_STARTED',
    'CPR', 'CONSUMER_PREPARATION_TIME_REQUESTED',
    'CPT', 'CHANGE_PREPARATION_TIME',
    'BOA', 'BOX_ASSIGNED',
    'RFI', 'READY_FOR_INVOICE'
  ]);
  if (inSet(outros)) return 'OUTROS';

  return 'OUTROS';
};

const extractDisputeAlternatives = (disputeJson) => {
  if (!disputeJson) return [];
  const alternatives = Array.isArray(disputeJson.alternatives)
    ? disputeJson.alternatives
    : (Array.isArray(disputeJson.disputeAlternatives) ? disputeJson.disputeAlternatives : []);
  return alternatives.filter(Boolean);
};

const extractAcceptReasons = (disputeJson) => {
  if (!disputeJson) return [];
  const meta = disputeJson.metadata || {};
  const reasons = Array.isArray(meta.acceptCancellationReasons)
    ? meta.acceptCancellationReasons
    : (Array.isArray(disputeJson.acceptCancellationReasons) ? disputeJson.acceptCancellationReasons : []);
  return reasons.filter(Boolean);
};

const mapDriverRow = (row) => ({
  id: row.id,
  name: row.name,
  phone: row.phone || '',
  vehicleType: row.vehicle_type,
  driverType: row.driver_type || 'FREELANCER',
  platformName: row.platform_name || undefined,
  status: row.status,
  activeOrders: row.active_orders ?? 0,
  companyId: row.company_id
});

async function recalcDriverFromOrders(companyId, driverId) {
  if (!companyId || !driverId) return null;
  const { rows: countRows } = await pool.query(
    `
      SELECT COUNT(*)::int AS cnt
      FROM orders
      WHERE company_id = $1
        AND driver_id = $2
        AND status NOT IN ('DELIVERED', 'CANCELED');
    `,
    [companyId, driverId]
  );
  const activeOrders = countRows[0]?.cnt ?? 0;
  const status = activeOrders > 0 ? 'BUSY' : 'AVAILABLE';
  const { rows } = await pool.query(
    `
      UPDATE drivers
      SET active_orders = $3,
          status = $4
      WHERE id = $2 AND company_id = $1
      RETURNING *;
    `,
    [companyId, driverId, activeOrders, status]
  );
  if (!rows.length) return null;
  const mapped = mapDriverRow(rows[0]);
  broadcastUpdate(companyId, { type: 'driver', action: 'upsert', data: mapped });
  return mapped;
}

const AUTO_DISPATCH_DEFAULTS = Object.freeze({
  maxOrdersPerDriver: 3,
  maxClusterKm: 5,
  groupWindowMin: 10,
  scheduledLeadMin: 20
});

const autoDispatchLocks = new Map();

const toRadians = (value) => (Number(value) * Math.PI) / 180;

const haversineKm = (a, b) => {
  if (!a || !b) return null;
  const lat1 = toRadians(a.lat);
  const lon1 = toRadians(a.lng);
  const lat2 = toRadians(b.lat);
  const lon2 = toRadians(b.lng);
  if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) return null;
  const dLat = lat2 - lat1;
  const dLon = lon2 - lon1;
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const aa = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLon * sinLon;
  const c = 2 * Math.atan2(Math.sqrt(aa), Math.sqrt(1 - aa));
  return 6371 * c;
};

const extractOrderCoordinates = (order) => {
  const coords =
    order?.ifoodOrder?.delivery?.deliveryAddress?.coordinates ||
    order?.ifoodOrder?.delivery?.deliveryAddress?.coordinate ||
    order?.ifoodOrder?.delivery?.deliveryAddress?.location ||
    null;
  if (!coords || typeof coords !== 'object') return null;
  const lat = Number(coords.latitude ?? coords.lat);
  const lng = Number(coords.longitude ?? coords.lng ?? coords.long);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
};

const getOrderPriorityTime = (order) => {
  return order?.scheduledStartAt || order?.scheduledEndAt || order?.preparationStartAt || order?.createdAt || Date.now();
};

const shouldDispatchScheduledOrder = (order, now, config) => {
  if (String(order?.orderTiming || '').toUpperCase() !== 'SCHEDULED') return true;
  const targetAt = order?.scheduledStartAt || order?.scheduledEndAt;
  if (!targetAt) return true;
  const leadMs = Number(config.scheduledLeadMin) * 60_000;
  return now + leadMs >= Number(targetAt);
};

const isDispatchableOrder = (order, now, config) => {
  if (!order) return false;
  if (String(order.status || '').toUpperCase() !== 'READY') return false;
  if (order.isPickup) return false;
  if (order.driverId) return false;
  const channel = String(order.channel || '').toLowerCase();
  const deliveredBy = String(order.deliveredBy || '').toUpperCase();
  if (channel === 'ifood') {
    if (!deliveredBy) return false;
    if (deliveredBy !== 'MERCHANT') return false;
  } else if (deliveredBy && deliveredBy !== 'MERCHANT') {
    return false;
  }
  return shouldDispatchScheduledOrder(order, now, config);
};

const getOrdersCentroid = (orders) => {
  const points = (orders || [])
    .map(extractOrderCoordinates)
    .filter(Boolean);
  if (!points.length) return null;
  const totals = points.reduce(
    (acc, p) => {
      acc.lat += p.lat;
      acc.lng += p.lng;
      return acc;
    },
    { lat: 0, lng: 0 }
  );
  return {
    lat: totals.lat / points.length,
    lng: totals.lng / points.length
  };
};

const resolveOrderEtaMs = (order) => {
  const deliveryDateTime =
    order?.ifoodOrder?.delivery?.deliveryDateTime ||
    order?.ifoodOrder?.delivery?.estimatedDeliveryDateTime ||
    order?.ifoodOrder?.delivery?.estimatedDateTime ||
    null;
  if (deliveryDateTime) {
    const ms = Number(new Date(deliveryDateTime));
    if (Number.isFinite(ms)) return ms;
  }
  if (order?.scheduledEndAt) return Number(order.scheduledEndAt);
  if (order?.scheduledStartAt) return Number(order.scheduledStartAt);
  return null;
};

const autoDispatchOrdersForCompany = async (companyId, context = {}) => {
  if (!companyId) return { assigned: 0, skipped: true, reason: 'missing_company' };
  if (autoDispatchLocks.get(companyId)) return { assigned: 0, skipped: true, reason: 'locked' };
  autoDispatchLocks.set(companyId, true);
  try {
    const company = await getCompanyById(companyId);
    const config = { ...AUTO_DISPATCH_DEFAULTS };
    const now = Date.now();

    const { rows: orderRows } = await pool.query(
      `SELECT * FROM orders WHERE company_id = $1 AND status IN ('READY')`,
      [companyId]
    );
    const allOrders = orderRows.map(mapOrderRow);
    const dispatchable = allOrders.filter((order) => isDispatchableOrder(order, now, config));
    if (!dispatchable.length) return { assigned: 0, skipped: true, reason: 'no_orders' };

    const { rows: driverRows } = await pool.query(
      `SELECT * FROM drivers WHERE company_id = $1 ORDER BY active_orders ASC, name ASC`,
      [companyId]
    );
    const drivers = driverRows.map(mapDriverRow);
    const driversWithCapacity = drivers
      .map((driver) => {
        const active = Number(driver.activeOrders || 0);
        return {
          ...driver,
          capacity: Math.max(0, config.maxOrdersPerDriver - active)
        };
      })
      .filter((driver) => driver.capacity > 0);

    if (!driversWithCapacity.length) return { assigned: 0, skipped: true, reason: 'no_drivers' };

    const activeOrdersByDriver = new Map();
    driversWithCapacity.forEach((driver) => {
      const active = allOrders.filter(
        (order) =>
          order.driverId === driver.id &&
          !['DELIVERED', 'CANCELED'].includes(String(order.status || '').toUpperCase())
      );
      activeOrdersByDriver.set(driver.id, active);
    });

    const candidates = dispatchable
      .map((order) => ({
        order,
        coords: extractOrderCoordinates(order),
        priorityTime: getOrderPriorityTime(order)
      }))
      .sort((a, b) => a.priorityTime - b.priorityTime);

    const unassigned = [...candidates];
    const assignments = [];
    const groupWindowMs = Number(config.groupWindowMin) * 60_000;

    const pickSeedIndex = (anchorCoords) => {
      if (!anchorCoords) return 0;
      let bestIndex = -1;
      let bestDistance = Number.POSITIVE_INFINITY;
      unassigned.forEach((item, idx) => {
        if (!item.coords) return;
        const dist = haversineKm(anchorCoords, item.coords);
        if (dist == null) return;
        if (dist < bestDistance) {
          bestDistance = dist;
          bestIndex = idx;
        }
      });
      return bestIndex === -1 ? 0 : bestIndex;
    };

    const pickClusterIndex = (seed) => {
      if (!seed?.coords) return -1;
      let bestIndex = -1;
      let bestDistance = Number.POSITIVE_INFINITY;
      unassigned.forEach((item, idx) => {
        if (!item.coords) return;
        const dist = haversineKm(seed.coords, item.coords);
        if (dist == null || dist > config.maxClusterKm) return;
        if (Math.abs(seed.priorityTime - item.priorityTime) > groupWindowMs) return;
        if (dist < bestDistance) {
          bestDistance = dist;
          bestIndex = idx;
        }
      });
      return bestIndex;
    };

    for (const driver of driversWithCapacity) {
      let capacity = driver.capacity;
      if (capacity <= 0 || unassigned.length === 0) continue;

      const anchorCoords = getOrdersCentroid(activeOrdersByDriver.get(driver.id));
      let seed = null;

      while (capacity > 0 && unassigned.length > 0) {
        if (!seed) {
          const seedIndex = pickSeedIndex(anchorCoords);
          const selected = unassigned.splice(seedIndex, 1)[0];
          if (!selected) break;
          seed = selected;
          assignments.push({ order: selected.order, driver });
          capacity -= 1;
          continue;
        }

        const nextIndex = pickClusterIndex(seed);
        if (nextIndex < 0) break;
        const selected = unassigned.splice(nextIndex, 1)[0];
        if (!selected) break;
        assignments.push({ order: selected.order, driver });
        capacity -= 1;
      }
    }

    if (!assignments.length) return { assigned: 0, skipped: true, reason: 'no_assignments' };

    const uniqueDriverIds = new Set();
    for (const assignment of assignments) {
      const { order, driver } = assignment;
      const etaMs = resolveOrderEtaMs(order);
      const { rows: updatedRows } = await pool.query(
        `
          UPDATE orders
          SET driver_id = $1,
              status = 'DELIVERING',
              updated_at = $2,
              estimated_delivery_time = COALESCE(estimated_delivery_time, $3)
          WHERE id = $4 AND company_id = $5
          RETURNING *;
        `,
        [driver.id, now, etaMs, order.id, companyId]
      );
      if (!updatedRows.length) continue;
      const mapped = mapOrderRow(updatedRows[0]);

      try {
        if (company?.printEnabled && !mapped?.isPickup) {
          const ticket = renderDriverTicket(company, mapped, driver);
          await enqueuePrintJob({
            companyId: mapped.companyId,
            orderId: mapped.id,
            kind: 'DRIVER_DISPATCH',
            payload: { ticket, company, order: mapped, driver },
            idempotencyKey: `print_${mapped.companyId}_${mapped.id}_DRIVER_DISPATCH`
          });
        }
      } catch (e) {
        console.error('Auto dispatch print error', e);
      }

      try {
        if (mapped.channel === 'iFood' && !mapped.isPickup) {
          triggerIFoodLogisticsFlow(mapped, driver).catch((e) => console.error('auto dispatch logistics error', e));
          triggerIFoodProgress(mapped, 'DELIVERING').catch((e) => console.error('auto dispatch progress error', e));
        }
      } catch (e) {
        console.error('Auto dispatch iFood error', e);
      }

      broadcastOrder(mapped.companyId, mapped);
      broadcastUpdate(mapped.companyId, { type: 'order', action: 'upsert', data: mapped });
      uniqueDriverIds.add(driver.id);
    }

    for (const driverId of uniqueDriverIds) {
      await recalcDriverFromOrders(companyId, driverId);
    }

    return { assigned: assignments.length, skipped: false, reason: 'ok', context };
  } catch (e) {
    console.error('Auto dispatch error', e);
    return { assigned: 0, skipped: true, reason: 'error' };
  } finally {
    autoDispatchLocks.delete(companyId);
  }
};

const mapIssueRow = (row) => ({
  id: row.id,
  orderDisplayId: row.order_display_id || undefined,
  type: row.type,
  description: row.description,
  channel: row.channel,
  cost: Number(row.cost || 0),
  reportedAt: Number(row.reported_at),
  status: row.status,
  companyId: row.company_id
});

const mapExternalApiTokenRow = (row) => ({
  id: row.id,
  name: row.name,
  scopes: Array.isArray(row.scopes)
    ? row.scopes
    : (typeof row.scopes === 'string'
        ? (() => { try { const parsed = JSON.parse(row.scopes); return Array.isArray(parsed) ? parsed : []; } catch { return []; } })()
        : []),
  createdAt: Number(row.created_at || 0),
  expiresAt: row.expires_at != null ? Number(row.expires_at) : undefined,
  lastUsedAt: row.last_used_at != null ? Number(row.last_used_at) : undefined,
  revokedAt: row.revoked_at != null ? Number(row.revoked_at) : undefined,
  tokenPrefix: row.token_prefix || undefined
});

const readEncKey = () => {
  const raw = String(process.env.EXTERNAL_API_TOKEN_ENC_KEY || '').trim();
  if (!raw) return null;
  // Accept hex(64) or base64/base64url for 32 bytes.
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  try {
    const b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    const buf = Buffer.from(b64, 'base64');
    if (buf.length === 32) return buf;
  } catch {
    // ignore
  }
  return null;
};

const encryptToken = (plaintext) => {
  const key = readEncKey();
  if (!key) return null;
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    nonce: nonce.toString('base64'),
    ciphertext: Buffer.concat([enc, tag]).toString('base64')
  };
};

const decryptToken = (ciphertextB64, nonceB64) => {
  const key = readEncKey();
  if (!key) throw new Error('Missing EXTERNAL_API_TOKEN_ENC_KEY');
  const nonce = Buffer.from(String(nonceB64 || ''), 'base64');
  const raw = Buffer.from(String(ciphertextB64 || ''), 'base64');
  if (nonce.length !== 12) throw new Error('Invalid token nonce');
  if (raw.length < 16) throw new Error('Invalid token ciphertext');
  const enc = raw.subarray(0, raw.length - 16);
  const tag = raw.subarray(raw.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAuthTag(tag);
  const dec = Buffer.concat([decipher.update(enc), decipher.final()]);
  return dec.toString('utf8');
};

const broadcastOrder = (companyId, order) => {
  const streams = orderStreams.get(companyId) || [];
  streams.forEach((res) => {
    res.write(`data: ${JSON.stringify(order)}\n\n`);
  });
};

// Only allow forward progression; never downgrade a status already in preparo/expedição.
const mergeOrderStatus = (current, incoming) => {
  if (!current) return incoming;
  const rank = {
    PENDING: 1,
    PREPARING: 2,
    READY: 3,
    DELIVERING: 4,
    DELIVERED: 5,
    CANCELED: 99
  };
  // Canceled always wins, delivered can override anything not canceled
  if (incoming === 'CANCELED') return 'CANCELED';
  if (current === 'CANCELED') return current;
  if (incoming === 'DELIVERED') return 'DELIVERED';
  if (current === 'DELIVERED') return current;

  const currentRank = rank[current] ?? 0;
  const incomingRank = rank[incoming] ?? 0;
  return incomingRank >= currentRank ? incoming : current;
};

const broadcastUpdate = (companyId, payload) => {
  const send = (cid) => {
    const streams = updateStreams.get(cid) || [];
    streams.forEach((res) => res.write(`data: ${JSON.stringify(payload)}\n\n`));
  };
  // Send to the target company room
  send(companyId);
  // Also send to the "all" room for cross-company events (e.g., companies list)
  send('all');
};

app.get('/health', async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ status: 'ok' });
});

// --- WHOAMI (company resolved exclusively from authenticated token) ---
app.get('/v1/me', async (req, res) => {
  if (!requireScopes(req, res, ['companies:read'])) return;
  const companyId = req.companyId;
  if (!companyId || companyId === 'all') {
    return res.status(400).json({ success: false, message: 'Missing companyId' });
  }
  try {
    const { rows } = await pool.query(`SELECT id, name FROM companies WHERE id=$1 LIMIT 1`, [companyId]);
    if (!rows.length) return res.status(404).json({ success: false, message: 'Company not found' });
    return res.json({ companyId: rows[0].id, companyName: rows[0].name });
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to load company' });
  }
});

// --- PRINT CONFIG (company resolved exclusively from authenticated token) ---
app.get('/v1/print/config', async (req, res) => {
  if (!requireScopes(req, res, ['companies:read'])) return;
  const companyId = req.companyId;
  if (!companyId || companyId === 'all') {
    return res.status(400).json({ success: false, message: 'Missing companyId' });
  }
  try {
    const { rows } = await pool.query(
      `
        SELECT id, print_enabled, print_auto_on_accept, print_feed_lines, print_printer_name
        FROM companies
        WHERE id=$1
        LIMIT 1;
      `,
      [companyId]
    );
    if (!rows.length) return res.status(404).json({ success: false, message: 'Company not found' });
    const row = rows[0];
    return res.json({
      companyId: row.id,
      printEnabled: row.print_enabled === true,
      printAutoOnAccept: row.print_auto_on_accept !== false,
      printFeedLines: row.print_feed_lines != null ? Number(row.print_feed_lines) : 4,
      printPrinterName: row.print_printer_name || null
    });
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to load print config' });
  }
});

app.put('/v1/print/config', async (req, res) => {
  if (!requireScopes(req, res, ['companies:write'])) return;
  const companyId = req.companyId;
  if (!companyId || companyId === 'all') {
    return res.status(400).json({ success: false, message: 'Missing companyId' });
  }

  const body = req.body || {};
  const printEnabled = body.printEnabled === true;
  const printAutoOnAccept = body.printAutoOnAccept !== false;
  const feedRaw = body.printFeedLines;
  const feedLines = Math.max(0, Math.min(15, Number(feedRaw ?? 4) || 0));
  const printerNameRaw = body.printPrinterName;
  const printerName =
    printerNameRaw == null
      ? null
      : String(printerNameRaw).trim().slice(0, 200) || null;

  try {
    await pool.query(
      `
        UPDATE companies
        SET print_enabled=$2, print_auto_on_accept=$3, print_feed_lines=$4, print_printer_name=$5
        WHERE id=$1;
      `,
      [companyId, printEnabled, printAutoOnAccept, feedLines, printerName]
    );
    // Return current config (single source of truth).
    const { rows } = await pool.query(
      `
        SELECT id, print_enabled, print_auto_on_accept, print_feed_lines, print_printer_name
        FROM companies
        WHERE id=$1
        LIMIT 1;
      `,
      [companyId]
    );
    if (!rows.length) return res.status(404).json({ success: false, message: 'Company not found' });
    const row = rows[0];
    return res.json({
      companyId: row.id,
      printEnabled: row.print_enabled === true,
      printAutoOnAccept: row.print_auto_on_accept !== false,
      printFeedLines: row.print_feed_lines != null ? Number(row.print_feed_lines) : 4,
      printPrinterName: row.print_printer_name || null
    });
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to update print config' });
  }
});

// --- IFOOD ORDERS (company resolved exclusively from authenticated token) ---
app.get('/v1/ifood/orders', async (req, res) => {
  if (!requireScopes(req, res, ['orders:read'])) return;
  const companyId = req.companyId;
  if (!companyId || companyId === 'all') {
    return res.status(400).json({ success: false, message: 'Missing companyId' });
  }

  const sinceRaw = req.query?.since;
  const limitRaw = req.query?.limit;
  const since = Number(sinceRaw);
  let limit = Number(limitRaw);
  if (!Number.isFinite(limit) || limit <= 0) limit = 200;
  limit = Math.min(1000, Math.max(1, Math.trunc(limit)));

  try {
    const params = [companyId];
    let sql = `
      SELECT *
      FROM orders
      WHERE company_id = $1
        AND LOWER(channel) = 'ifood'
    `;
    if (Number.isFinite(since) && since > 0) {
      params.push(since);
      sql += ` AND COALESCE(updated_at, created_at) >= $${params.length}`;
    }
    params.push(limit);
    sql += ` ORDER BY COALESCE(updated_at, created_at) DESC LIMIT $${params.length}`;

    const { rows } = await pool.query(sql, params);
    const orders = rows.map(mapOrderRow);
    return res.json({ orders });
  } catch (e) {
    console.error('Failed to load iFood orders', e);
    return res.status(500).json({ success: false, message: 'Failed to load iFood orders' });
  }
});

app.get('/companies', async (_req, res) => {
  const { companyId } = _req;
  let rows = [];
  if (companyId) {
    const result = await pool.query('SELECT * FROM companies WHERE id = $1 ORDER BY name ASC', [companyId]);
    rows = result.rows;
  } else {
    const result = await pool.query('SELECT * FROM companies ORDER BY name ASC');
    rows = result.rows;
  }
  res.json(rows.map(mapCompanyRow));
});

app.post('/companies', async (req, res) => {
  if (req.auth?.scheme === 'api_token') {
    const headerCompanyId = req.companyId;
    if (!headerCompanyId || headerCompanyId === 'all') {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }
  }
  // When creating a new company, do NOT override the provided id with the current header companyId,
  // otherwise we overwrite the existing unit. Default to body id or generate one.
  const company = { ...req.body };
  if (!company.id) {
    company.id = `company_${Date.now()}`;
  }

  // Legacy safety: do not allow upsert/update via POST; only create a new row bound to req.companyId.
  if (req.auth?.scheme === 'api_token') {
    if (String(company.id) !== String(req.companyId)) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }
  }

  // Do not allow this endpoint to set sensitive fields in legacy flow.
  const isLegacy = req.auth?.scheme === 'api_token';
  if (isLegacy) {
    company.integrations = [];
    company.printEnabled = undefined;
    company.printAutoOnAccept = undefined;
    company.printFeedLines = undefined;
    company.printPrinterName = undefined;
  }

  await pool.query(
    `
      INSERT INTO companies (id, name, logo_url, cnpj, address, phone, is_active, integrations, opening_hours, current_interruption, auto_open, auto_accept_ifood, print_enabled, print_auto_on_accept, print_feed_lines, print_printer_name, finance_config)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
      ON CONFLICT (id) DO NOTHING
    `,
    [
      company.id,
      company.name,
      company.logoUrl || null,
      company.cnpj || null,
      company.address || null,
      company.phone || null,
      company.isActive ?? true,
      JSON.stringify(company.integrations || []),
      JSON.stringify(company.openingHours || []),
      company.currentInterruption ? JSON.stringify(company.currentInterruption) : null,
      company.autoOpen ?? true,
      company.autoAcceptIFood ?? false,
      false,
      true,
      4,
      null,
      company.financeConfig ? JSON.stringify(company.financeConfig) : null
    ]
  );
  const created = await findCompanyById(company.id);
  if (!created) return res.status(409).json({ success: false, message: 'Company already exists' });
  res.json(created);
  broadcastUpdate('all', { type: 'company', action: 'upsert', data: created });
});

app.put('/companies/:id', async (req, res) => {
  const companyId = req.params.id;
  if (!enforceLegacyCompanyMatch(req, res, companyId)) return;

  // In legacy mode, do not allow updates of sensitive fields via the generic endpoint.
  const existing = await findCompanyById(companyId);
  if (!existing) return res.status(404).json({ success: false, message: 'Company not found' });

  const body = req.body || {};
  const next = {
    id: companyId,
    name: body.name != null ? String(body.name) : existing.name,
    logoUrl: Object.prototype.hasOwnProperty.call(body, 'logoUrl') ? (body.logoUrl ? String(body.logoUrl) : undefined) : existing.logoUrl,
    cnpj: Object.prototype.hasOwnProperty.call(body, 'cnpj') ? (body.cnpj ? String(body.cnpj) : undefined) : existing.cnpj,
    address: Object.prototype.hasOwnProperty.call(body, 'address') ? (body.address ? String(body.address) : undefined) : existing.address,
    phone: Object.prototype.hasOwnProperty.call(body, 'phone') ? (body.phone ? String(body.phone) : undefined) : existing.phone,
    isActive: typeof body.isActive === 'boolean' ? body.isActive : existing.isActive,
    openingHours: Object.prototype.hasOwnProperty.call(body, 'openingHours') ? (Array.isArray(body.openingHours) ? body.openingHours : existing.openingHours) : existing.openingHours,
    currentInterruption: Object.prototype.hasOwnProperty.call(body, 'currentInterruption') ? (body.currentInterruption ? body.currentInterruption : null) : existing.currentInterruption,
    autoOpen: typeof body.autoOpen === 'boolean' ? body.autoOpen : existing.autoOpen,
    autoAcceptIFood: typeof body.autoAcceptIFood === 'boolean' ? body.autoAcceptIFood : existing.autoAcceptIFood,
    financeConfig: Object.prototype.hasOwnProperty.call(body, 'financeConfig')
      ? (body.financeConfig && typeof body.financeConfig === 'object' ? body.financeConfig : undefined)
      : existing.financeConfig
  };

  await pool.query(
    `
      UPDATE companies SET
        name=$2,
        logo_url=$3,
        cnpj=$4,
        address=$5,
        phone=$6,
        is_active=$7,
        opening_hours=$8,
        current_interruption=$9,
        auto_open=$10,
        auto_accept_ifood=$11,
        finance_config=$12
      WHERE id=$1;
    `,
    [
      companyId,
      next.name,
      next.logoUrl || null,
      next.cnpj || null,
      next.address || null,
      next.phone || null,
      next.isActive ?? true,
      JSON.stringify(next.openingHours || []),
      next.currentInterruption ? JSON.stringify(next.currentInterruption) : null,
      next.autoOpen ?? true,
      next.autoAcceptIFood ?? false,
      next.financeConfig ? JSON.stringify(next.financeConfig) : null
    ]
  );

  const updated = await findCompanyById(companyId);
  res.json(updated);
  broadcastUpdate('all', { type: 'company', action: 'upsert', data: updated });
});

// --- iFood credentials (DEDICATED endpoint, legacy-only, company-bound) ---
app.put('/companies/:id/integrations/ifood', async (req, res) => {
  const companyId = req.params.id;
  if (!enforceLegacyCompanyMatch(req, res, companyId)) return;

  const existing = await findCompanyById(companyId);
  if (!existing) return res.status(404).json({ success: false, message: 'Company not found' });

  const body = req.body || {};
  const statusRaw = String(body.status || '').trim().toUpperCase();
  const isEnabled = body.isEnabled === true;
  const merchantIdRaw = body?.credentials?.merchantId ?? body.merchantId ?? '';
  const merchantId = String(merchantIdRaw || '').trim();
  const lastSync = body.lastSync != null && Number.isFinite(Number(body.lastSync)) ? Number(body.lastSync) : undefined;
  const lastErrorMessage =
    body.lastErrorMessage == null ? undefined : String(body.lastErrorMessage).trim().slice(0, 500) || undefined;

  const allowedStatuses = new Set(['CONNECTED', 'DISCONNECTED', 'ERROR', 'PENDING']);
  const status = allowedStatuses.has(statusRaw) ? statusRaw : isEnabled ? 'PENDING' : 'DISCONNECTED';

  const nextIntegrations = (Array.isArray(existing.integrations) ? existing.integrations : [])
    .filter((i) => String(i?.provider || '').toUpperCase() !== 'IFOOD')
    .concat([
      {
        provider: 'IFOOD',
        status,
        isEnabled,
        lastSync,
        lastErrorMessage,
        credentials: { merchantId }
      }
    ]);

  try {
    await pool.query(`UPDATE companies SET integrations=$2 WHERE id=$1`, [companyId, JSON.stringify(nextIntegrations)]);
    const updated = await findCompanyById(companyId);
    res.json(updated);
    broadcastUpdate('all', { type: 'company', action: 'upsert', data: updated });
  } catch (e) {
    res.status(500).json({ success: false, message: 'Failed to update iFood integration' });
  }
});

app.delete('/companies/:id', async (req, res) => {
  const id = req.params.id;
  if (!enforceLegacyCompanyMatch(req, res, id)) return;
  await pool.query('DELETE FROM companies WHERE id=$1', [id]);
  res.json({ ok: true });
  broadcastUpdate('all', { type: 'company', action: 'delete', id });
});

const findCompanyById = async (id) => {
  const { rows } = await pool.query('SELECT * FROM companies WHERE id=$1 LIMIT 1', [id]);
  return rows.length ? mapCompanyRow(rows[0]) : null;
};

const getCompanyMerchantId = async (companyId) => {
  const company = await findCompanyById(companyId);
  const ifood = company?.integrations?.find((i) => i.provider === 'IFOOD');
  return ifood?.credentials?.merchantId || null;
};

app.get('/users', async (req, res) => {
  const { email } = req.query;
  const companyId = req.companyId;
  const params = [];
  const conditions = [];
  if (companyId) {
    params.push(companyId);
    params.push(JSON.stringify([companyId]));
    conditions.push(`(company_id = $${params.length - 1} OR allowed_companies @> $${params.length}::jsonb)`);
  }
  if (email) {
    params.push(email);
    conditions.push(`email = $${params.length}`);
  }
  let query = 'SELECT * FROM users';
  if (conditions.length) {
    query += ' WHERE ' + conditions.join(' AND ');
  }
  query += ' ORDER BY created_at DESC NULLS LAST';
  const { rows } = await pool.query(query, params);
  res.json(rows.map(mapUserRow));
});

app.post('/users', async (req, res) => {
  const user = { ...req.body };
  const allowed = Array.isArray(user.allowedCompanies) && user.allowedCompanies.length ? user.allowedCompanies : (req.companyId ? [req.companyId] : []);
  const primaryCompany = user.companyId || allowed[0] || req.companyId;
  await pool.query(
    `
      INSERT INTO users (id, name, email, role, company_id, permissions, allowed_companies, created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        email = EXCLUDED.email,
        role = EXCLUDED.role,
        company_id = EXCLUDED.company_id,
        permissions = EXCLUDED.permissions,
        allowed_companies = EXCLUDED.allowed_companies,
        created_at = EXCLUDED.created_at;
    `,
    [
      user.id,
      user.name,
      user.email,
      user.role,
      primaryCompany,
      JSON.stringify(user.permissions || []),
      JSON.stringify(allowed),
      user.createdAt || Date.now()
    ]
  );
  const mapped = { ...user, companyId: primaryCompany, allowedCompanies: allowed };
  res.json(mapped);
  const targets = new Set([primaryCompany, ...allowed, 'all']);
  targets.forEach((cid) => broadcastUpdate(cid, { type: 'user', action: 'upsert', data: mapped }));
});

app.put('/users/:id', async (req, res) => {
  const user = { ...req.body };
  const allowed = Array.isArray(user.allowedCompanies) && user.allowedCompanies.length ? user.allowedCompanies : (req.companyId ? [req.companyId] : []);
  const primaryCompany = user.companyId || allowed[0] || req.companyId;
  await pool.query(
    `
      UPDATE users SET
        name=$2,
        email=$3,
        role=$4,
        company_id=$5,
        permissions=$6,
        allowed_companies=$7,
        created_at=$8
      WHERE id=$1;
    `,
    [
      user.id,
      user.name,
      user.email,
      user.role,
      primaryCompany,
      JSON.stringify(user.permissions || []),
      JSON.stringify(allowed),
      user.createdAt || Date.now()
    ]
  );
  const mapped = { ...user, companyId: primaryCompany, allowedCompanies: allowed };
  res.json(mapped);
  const targets = new Set([primaryCompany, ...allowed, 'all']);
  targets.forEach((cid) => broadcastUpdate(cid, { type: 'user', action: 'upsert', data: mapped }));
});

app.delete('/users/:id', async (req, res) => {
  const { id } = req.params;
  let targets = ['all'];
  try {
    const existing = await pool.query('SELECT company_id, allowed_companies FROM users WHERE id=$1', [id]);
    if (existing.rows.length) {
      const row = existing.rows[0];
      const allowed = Array.isArray(row.allowed_companies) ? row.allowed_companies : [];
      targets = Array.from(new Set([row.company_id, ...allowed, 'all']).values());
    }
    await pool.query('DELETE FROM users WHERE id=$1', [id]);
    res.json({ ok: true });
    targets.forEach((cid) => broadcastUpdate(cid, { type: 'user', action: 'delete', id }));
  } catch (err) {
    res.status(500).json({ success: false, message: 'Failed to delete user' });
  }
});

// --- EXTERNAL API TOKENS (ADMIN UI) ---
app.get('/external-api/tokens', async (req, res) => {
  const companyId = req.companyId;
  if (!companyId || companyId === 'all') return res.status(400).json({ success: false, message: 'Missing companyId' });
  try {
    const { rows } = await pool.query(
      `
        SELECT id, company_id, name, scopes, created_at, expires_at, last_used_at, revoked_at, token_prefix
        FROM external_api_tokens
        WHERE company_id = $1
        ORDER BY created_at DESC NULLS LAST;
      `,
      [companyId]
    );
    res.json(rows.map(mapExternalApiTokenRow));
  } catch (e) {
    res.status(500).json({ success: false, message: 'Failed to list tokens' });
  }
});

app.post('/external-api/tokens', async (req, res) => {
  const companyId = req.companyId;
  if (!companyId || companyId === 'all') return res.status(400).json({ success: false, message: 'Missing companyId' });
  const body = req.body || {};
  const name = String(body.name || '').trim();
  const expiresAtRaw = body.expiresAt;
  const scopesRaw = body.scopes;

  if (!name) return res.status(400).json({ success: false, message: 'Missing name' });

  const scopes = Array.isArray(scopesRaw)
    ? Array.from(new Set(scopesRaw.map((s) => String(s || '').trim()).filter(Boolean))).slice(0, 50)
    : [];
  if (!scopes.length) return res.status(400).json({ success: false, message: 'Missing scopes' });

  let expiresAt = null;
  if (expiresAtRaw != null && expiresAtRaw !== '') {
    const ts = Number(expiresAtRaw);
    if (!Number.isFinite(ts) || ts < 0) return res.status(400).json({ success: false, message: 'Invalid expiresAt' });
    expiresAt = ts;
  }

  const id = `tok_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
  const token = generateExternalToken();
  const tokenHash = sha256Hex(token);
  const tokenPrefix = token.slice(0, 12);
  const now = Date.now();
  const enc = encryptToken(token);
  const tokenCiphertext = enc?.ciphertext || null;
  const tokenNonce = enc?.nonce || null;

  try {
    await pool.query(
      `
        INSERT INTO external_api_tokens (id, company_id, name, token_hash, token_prefix, token_ciphertext, token_nonce, scopes, created_at, expires_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10);
      `,
      [id, companyId, name, tokenHash, tokenPrefix, tokenCiphertext, tokenNonce, JSON.stringify(scopes), now, expiresAt]
    );

    const { rows } = await pool.query(
      `
        SELECT id, company_id, name, scopes, created_at, expires_at, last_used_at, revoked_at, token_prefix
        FROM external_api_tokens
        WHERE id = $1 AND company_id = $2
        LIMIT 1;
      `,
      [id, companyId]
    );

    res.json({ token, tokenInfo: rows.length ? mapExternalApiTokenRow(rows[0]) : null });
  } catch (e) {
    res.status(500).json({ success: false, message: 'Failed to create token' });
  }
});

app.post('/external-api/tokens/:id/revoke', async (req, res) => {
  const companyId = req.companyId;
  if (!companyId || companyId === 'all') return res.status(400).json({ success: false, message: 'Missing companyId' });
  const { id } = req.params;
  try {
    await pool.query(
      `
        UPDATE external_api_tokens
        SET revoked_at = $3
        WHERE id = $1 AND company_id = $2;
      `,
      [id, companyId, Date.now()]
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ success: false, message: 'Failed to revoke token' });
  }
});

app.get('/external-api/tokens/:id/reveal', async (req, res) => {
  const companyId = req.companyId;
  if (!companyId || companyId === 'all') return res.status(400).json({ success: false, message: 'Missing companyId' });
  const { id } = req.params;
  try {
    const { rows } = await pool.query(
      `
        SELECT token_ciphertext, token_nonce
        FROM external_api_tokens
        WHERE id = $1 AND company_id = $2
        LIMIT 1;
      `,
      [id, companyId]
    );
    if (!rows.length) return res.status(404).json({ success: false, message: 'Token not found' });

    const ciphertext = rows[0]?.token_ciphertext;
    const nonce = rows[0]?.token_nonce;
    if (!ciphertext || !nonce) {
      return res.status(400).json({
        success: false,
        message: 'Token value is not stored. Set EXTERNAL_API_TOKEN_ENC_KEY and generate a new token.'
      });
    }

    const token = decryptToken(ciphertext, nonce);
    res.json({ token });
  } catch (e) {
    const msg = String(e && e.message ? e.message : '');
    if (msg.includes('EXTERNAL_API_TOKEN_ENC_KEY')) {
      return res.status(400).json({ success: false, message: 'Missing EXTERNAL_API_TOKEN_ENC_KEY on server' });
    }
    res.status(500).json({ success: false, message: 'Failed to reveal token' });
  }
});

app.delete('/external-api/tokens/:id', async (req, res) => {
  const companyId = req.companyId;
  if (!companyId || companyId === 'all') return res.status(400).json({ success: false, message: 'Missing companyId' });
  const { id } = req.params;
  try {
    const existing = await pool.query(
      `
        SELECT revoked_at
        FROM external_api_tokens
        WHERE id = $1 AND company_id = $2
        LIMIT 1;
      `,
      [id, companyId]
    );
    if (!existing.rows.length) return res.status(404).json({ success: false, message: 'Token not found' });
    const revokedAt = existing.rows[0]?.revoked_at;
    if (!revokedAt) return res.status(400).json({ success: false, message: 'Only revoked tokens can be deleted' });

    await pool.query('DELETE FROM external_api_tokens WHERE id=$1 AND company_id=$2', [id, companyId]);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ success: false, message: 'Failed to delete token' });
  }
});

app.get('/orders', async (req, res) => {
  const companyId = req.companyId;
  const { rows } = await pool.query(
    `
      SELECT * FROM orders
      WHERE company_id = $1
      ORDER BY created_at DESC;
    `,
    [companyId]
  );
  res.json(rows.map(mapOrderRow));
});

app.get('/orders/:id/disputes', async (req, res) => {
  const { id } = req.params;
  try {
    const { rows } = await pool.query(
      `SELECT * FROM order_disputes WHERE order_id = $1 AND company_id = $2 ORDER BY created_at DESC NULLS LAST`,
      [id, req.companyId]
    );
    return res.json(rows.map(mapDisputeRow));
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to load disputes' });
  }
});

app.get('/orders/:id/events', async (req, res) => {
  const { id } = req.params;
  const limitRaw = Number(req.query.limit || 200);
  const limit = Number.isFinite(limitRaw) ? Math.min(500, Math.max(1, limitRaw)) : 200;
  try {
    const { rows } = await pool.query(
      `
        SELECT * FROM order_events
        WHERE order_id = $1 AND company_id = $2
        ORDER BY created_at DESC NULLS LAST
        LIMIT $3;
      `,
      [id, req.companyId, limit]
    );
    return res.json(rows.map(mapEventRow));
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to load events' });
  }
});

app.post('/orders', async (req, res) => {
  const order = { ...req.body, companyId: req.companyId };
  const updatedAt = Date.now();
  await pool.query(
    `
      INSERT INTO orders (
        id, display_id, customer_name, customer_phone, delivery_address, channel, items, status, created_at, updated_at,
        total_amount, driver_id, estimated_delivery_time, issue_reported,
        company_id, payment_method
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
      ON CONFLICT (id) DO UPDATE SET
        display_id = EXCLUDED.display_id,
        customer_name = EXCLUDED.customer_name,
        customer_phone = EXCLUDED.customer_phone,
        delivery_address = EXCLUDED.delivery_address,
        channel = EXCLUDED.channel,
        items = EXCLUDED.items,
        status = EXCLUDED.status,
        created_at = EXCLUDED.created_at,
        updated_at = EXCLUDED.updated_at,
        total_amount = EXCLUDED.total_amount,
        driver_id = EXCLUDED.driver_id,
        estimated_delivery_time = EXCLUDED.estimated_delivery_time,
        issue_reported = EXCLUDED.issue_reported,
        company_id = EXCLUDED.company_id,
        payment_method = EXCLUDED.payment_method;
    `,
    [
      order.id,
      order.displayId,
      order.customerName,
      order.customerPhone || null,
      order.deliveryAddress || null,
      order.channel,
      JSON.stringify(order.items || []),
      order.status,
      order.createdAt || Date.now(),
      updatedAt,
      order.totalAmount ?? 0,
      order.driverId || null,
      order.estimatedDeliveryTime || null,
      order.issueReported || null,
      order.companyId,
      order.paymentMethod || null
    ]
  );

  const mapped = {
    ...order,
    createdAt: order.createdAt || Date.now(),
    updatedAt
  };
  broadcastOrder(order.companyId, mapped);
  broadcastUpdate(order.companyId, { type: 'order', action: 'upsert', data: mapped });
  res.json(mapped);
});

app.patch('/orders/:id', async (req, res) => {
  if (req.auth?.scheme === 'external_token' && !hasAllScopes(req.auth?.scopes, ['orders:write'])) {
    return res.status(403).json({ success: false, message: 'Missing scope' });
  }
  const { id } = req.params;
  const payload = req.body;
  const prev = await pool.query(`SELECT status, driver_id FROM orders WHERE id=$1 AND company_id=$2 LIMIT 1`, [id, req.companyId]);
  const prevStatus = prev.rows[0]?.status;
  const prevDriverId = prev.rows[0]?.driver_id || null;
  const hasDriverId = Object.prototype.hasOwnProperty.call(payload || {}, 'driverId');
  const nextDriverIdInput = hasDriverId
    ? (payload.driverId === null || payload.driverId === '' ? null : String(payload.driverId))
    : null;
  const { rows } = await pool.query(
    `
      UPDATE orders SET
        status = COALESCE($2, status),
        items = COALESCE($3, items),
        driver_id = CASE WHEN $8 THEN $4 ELSE driver_id END,
        customer_phone = COALESCE($5, customer_phone),
        delivery_address = COALESCE($6, delivery_address),
        updated_at = $9
      WHERE id = $1 AND company_id = $7
      RETURNING *;
    `,
    [
      id,
      payload.status || null,
      payload.items ? JSON.stringify(payload.items) : null,
      nextDriverIdInput,
      payload.customerPhone || null,
      payload.deliveryAddress || null,
      req.companyId,
      hasDriverId,
      Date.now()
    ]
  );

  if (!rows.length) return res.status(404).json({ success: false, message: 'Order not found' });
  const mapped = mapOrderRow(rows[0]);
  const nextStatus = (payload.status || '').toString().toUpperCase();

  // Auto-print when order is accepted and moves to PREPARING (kitchen)
  try {
    console.log(`[print] order status change company=${mapped.companyId} order=${mapped.id} ${prevStatus || 'null'} -> ${nextStatus || '(no change)'}`);
    if (nextStatus === 'PREPARING' && prevStatus !== 'PREPARING') {
      const company = await getCompanyById(mapped.companyId);
      console.log(`[print] company print settings company=${mapped.companyId} enabled=${company?.printEnabled} autoOnAccept=${company?.printAutoOnAccept} feedLines=${company?.printFeedLines}`);
      if (company?.printEnabled && company?.printAutoOnAccept) {
        const ticket = renderKitchenTicket(company, mapped);
        await enqueuePrintJob({
          companyId: mapped.companyId,
          orderId: mapped.id,
          kind: 'KITCHEN_AUTO',
          payload: { ticket, company, order: mapped },
          idempotencyKey: `print_${mapped.companyId}_${mapped.id}_KITCHEN_AUTO`
        });
      }
    }

    // Print delivery copy when moving to DELIVERING (dispatch / em rota).
    if (nextStatus === 'DELIVERING' && prevStatus !== 'DELIVERING' && !mapped?.isPickup) {
      const company = await getCompanyById(mapped.companyId);
      if (company?.printEnabled) {
        const driver = await getDriverById(mapped.companyId, mapped.driverId);
        const ticket = renderDriverTicket(company, mapped, driver);
        await enqueuePrintJob({
          companyId: mapped.companyId,
          orderId: mapped.id,
          kind: 'DRIVER_DISPATCH',
          payload: { ticket, company, order: mapped, driver },
          idempotencyKey: `print_${mapped.companyId}_${mapped.id}_DRIVER_DISPATCH`
        });
      }
    }

    // Print cancellation ticket when order moves to CANCELED.
    if (nextStatus === 'CANCELED' && prevStatus !== 'CANCELED') {
      const company = await getCompanyById(mapped.companyId);
      if (company?.printEnabled) {
        const ticket = renderCancelTicket(company, mapped);
        await enqueuePrintJob({
          companyId: mapped.companyId,
          orderId: mapped.id,
          kind: 'CANCEL',
          payload: { ticket, company, order: mapped },
          idempotencyKey: `print_${mapped.companyId}_${mapped.id}_CANCEL`
        });
      }
    }
  } catch (e) {
    console.error('Auto print enqueue error', e);
  }

  // iFood Logistics (MERCHANT delivery): trigger logistics milestones when driver is assigned / order is delivered.
  try {
    if (mapped.channel === 'iFood' && nextStatus === 'DELIVERING' && prevStatus !== 'DELIVERING' && !mapped.isPickup) {
      const deliveredBy = String(mapped.deliveredBy || '').toUpperCase();
      if (deliveredBy === 'MERCHANT' && mapped.driverId && mapped.driverId !== prevDriverId) {
        const driver = await getDriverById(mapped.companyId, mapped.driverId);
        if (driver) {
          triggerIFoodLogisticsFlow(mapped, driver).catch((e) => console.error('iFood logistics flow error', e));
        }
      }
    }
    if (mapped.channel === 'iFood' && nextStatus === 'DELIVERED' && prevStatus !== 'DELIVERED') {
      triggerIFoodLogisticsArrivedAtDestination(mapped).catch((e) => console.error('iFood arrivedAtDestination error', e));
    }
  } catch (e) {
    console.error('iFood logistics hook error', e);
  }

  if (mapped.channel === 'iFood' && payload.status) {
    // For delivered we only require deliveryCode when the order was flagged by DDCR event.
    if (payload.status === 'DELIVERED' && mapped.requiresDeliveryCode === true && !payload.deliveryCode) {
      return res.status(400).json({ success: false, message: 'deliveryCode required to finalize delivery' });
    }
    triggerIFoodProgress(mapped, payload.status, payload.deliveryCode).catch((e) => console.error('iFood progress error', e));
  }

  // Keep driver availability consistent even when no UI is open.
  try {
    const nextDriverId = mapped.driverId || null;
    const prevWasTerminal = ['DELIVERED', 'CANCELED'].includes(String(prevStatus || '').toUpperCase());
    const nextIsTerminal = ['DELIVERED', 'CANCELED'].includes(String(nextStatus || '').toUpperCase());
    const statusChanged = Boolean(payload && payload.status) && String(prevStatus || '').toUpperCase() !== String(nextStatus || '').toUpperCase();

    if (prevDriverId && prevDriverId !== nextDriverId) {
      await recalcDriverFromOrders(mapped.companyId, prevDriverId);
    }
    if (nextDriverId) {
      if (
        prevDriverId !== nextDriverId ||
        statusChanged ||
        (!prevWasTerminal && nextIsTerminal) ||
        (prevWasTerminal && !nextIsTerminal)
      ) {
        await recalcDriverFromOrders(mapped.companyId, nextDriverId);
      }
    }
  } catch (e) {
    console.error('Driver recalc error (order patch)', e);
  }

  broadcastOrder(mapped.companyId, mapped);
  broadcastUpdate(mapped.companyId, { type: 'order', action: 'upsert', data: mapped });
  try {
    const nextUpper = String(nextStatus || '').toUpperCase();
    const prevUpper = String(prevStatus || '').toUpperCase();
    const becameReady = nextUpper === 'READY' && prevUpper !== 'READY';
    const freedDriver = ['DELIVERED', 'CANCELED'].includes(nextUpper) && prevDriverId;
    if (becameReady || freedDriver) {
      autoDispatchOrdersForCompany(mapped.companyId, { reason: 'order_patch', nextStatus: nextUpper })
        .catch((e) => console.error('Auto dispatch (order patch) error', e));
    }
  } catch (e) {
    console.error('Auto dispatch (order patch) error', e);
  }
  res.json({ success: true, order: mapped });
});

// --- PRINT JOBS ---
app.get('/print/jobs/next', async (req, res) => {
  if (req.auth?.scheme === 'external_token' && !hasAllScopes(req.auth?.scopes, ['print:jobs:read'])) {
    return res.status(403).json({ success: false, message: 'Missing scope' });
  }
  const companyId = req.companyId;
  if (!companyId) return res.status(400).json({ success: false, message: 'Missing companyId' });
  if (req.auth?.scheme === 'api_token' && companyId === 'all') {
    return res.status(403).json({ success: false, message: 'Forbidden' });
  }

  const { rows } = await pool.query(
    `
      WITH next AS (
        SELECT id FROM print_jobs
        WHERE status = 'PENDING' AND ($1 = 'all' OR company_id = $1)
        ORDER BY created_at ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      UPDATE print_jobs
      SET status = 'IN_PROGRESS',
          attempts = attempts + 1
      WHERE id IN (SELECT id FROM next)
      RETURNING *;
    `,
    [companyId]
  );

  if (!rows.length) return res.status(204).end();
  const job = rows[0];
  console.log(`[print] claimed job id=${job.id} kind=${job.kind} company=${job.company_id} order=${job.order_id} attempts=${job.attempts}`);
  res.json({
    id: job.id,
    companyId: job.company_id,
    orderId: job.order_id,
    kind: job.kind,
    payload: job.payload
  });
});

app.post('/print/jobs/:id/ack', async (req, res) => {
  if (req.auth?.scheme === 'external_token' && !hasAllScopes(req.auth?.scopes, ['print:jobs:ack'])) {
    return res.status(403).json({ success: false, message: 'Missing scope' });
  }
  const { id } = req.params;
  const companyId = req.companyId;
  if (!companyId) return res.status(400).json({ success: false, message: 'Missing companyId' });
  if (req.auth?.scheme === 'api_token' && companyId === 'all') {
    return res.status(403).json({ success: false, message: 'Forbidden' });
  }
  const { ok, error } = req.body || {};
  const now = Date.now();

  if (ok) {
    const result = await pool.query(
      `UPDATE print_jobs SET status='PRINTED', printed_at=$2, last_error=NULL WHERE id=$1 AND ($3='all' OR company_id=$3)`,
      [id, now, companyId]
    );
    if (!result.rowCount) return res.status(404).json({ success: false, message: 'Job not found' });
    console.log(`[print] ack ok job=${id}`);
    return res.json({ success: true });
  }

  const errText = (error || 'print failed').toString().slice(0, 2000);
  const { rows } = await pool.query(
    `SELECT attempts FROM print_jobs WHERE id=$1 AND ($2='all' OR company_id=$2) LIMIT 1`,
    [id, companyId]
  );
  if (!rows.length) return res.status(404).json({ success: false, message: 'Job not found' });
  const attempts = rows[0]?.attempts ?? 0;
  const status = attempts >= 5 ? 'FAILED' : 'PENDING';
  await pool.query(`UPDATE print_jobs SET status=$2, last_error=$3 WHERE id=$1 AND ($4='all' OR company_id=$4)`, [
    id,
    status,
    errText,
    companyId
  ]);
  console.log(`[print] ack fail job=${id} attempts=${attempts} nextStatus=${status} err=${errText}`);
  return res.json({ success: true, status });
});

app.post('/print/orders/:id/reprint', async (req, res) => {
  const { id } = req.params;
  const companyId = req.companyId;
  const { rows } = await pool.query(`SELECT * FROM orders WHERE id=$1 AND company_id=$2 LIMIT 1`, [id, companyId]);
  if (!rows.length) return res.status(404).json({ success: false, message: 'Order not found' });
  const order = mapOrderRow(rows[0]);
  const company = await getCompanyById(companyId);
  const ticket = renderKitchenTicket(company, order);
  const jobId = await enqueuePrintJob({
    companyId,
    orderId: order.id,
    kind: 'KITCHEN_REPRINT',
    payload: { ticket, company, order }
  });
  console.log(`[print] reprint requested job=${jobId} company=${companyId} order=${order.id}`);
  res.json({ success: true, jobId });
});

app.post('/print/orders/:id/cancel', async (req, res) => {
  const { id } = req.params;
  const companyId = req.companyId;
  const { rows } = await pool.query(`SELECT * FROM orders WHERE id=$1 AND company_id=$2 LIMIT 1`, [id, companyId]);
  if (!rows.length) return res.status(404).json({ success: false, message: 'Order not found' });
  const order = mapOrderRow(rows[0]);
  const company = await getCompanyById(companyId);
  const ticket = renderCancelTicket(company, order);
  const jobId = await enqueuePrintJob({
    companyId,
    orderId: order.id,
    kind: 'CANCEL',
    payload: { ticket, company, order }
  });
  console.log(`[print] cancel print requested job=${jobId} company=${companyId} order=${order.id}`);
  res.json({ success: true, jobId });
});

app.post('/orders/simulate', async (req, res) => {
  const { provider = 'SIMULATED' } = req.body;
  const companyId = req.companyId;
  const now = Date.now();
  const order = {
    id: `order_${now}`,
    displayId: `#${Math.floor(Math.random() * 9000) + 1000}`,
    customerName: 'Cliente Demo',
    channel: provider,
    items: [
      { id: 'item_1', name: 'Combo Burger', quantity: 1, price: 32.9 },
      { id: 'item_2', name: 'Batata', quantity: 1, price: 12.9 }
    ],
    status: 'PENDING',
    createdAt: now,
    updatedAt: now,
    totalAmount: 45.8,
    companyId
  };
  await pool.query(
    `
      INSERT INTO orders (
        id, display_id, customer_name, channel, items, status, created_at,
        updated_at, total_amount, company_id, is_pickup
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      ON CONFLICT (id) DO NOTHING;
    `,
    [
      order.id,
      order.displayId,
      order.customerName,
      order.channel,
      JSON.stringify(order.items),
      order.status,
      order.createdAt,
      order.updatedAt,
      order.totalAmount,
      order.companyId,
      false
    ]
  );
  broadcastOrder(companyId, order);
  res.json(order);
});

app.delete('/orders/:id', async (req, res) => {
  const { id } = req.params;
  const { rows } = await pool.query(
    `DELETE FROM orders WHERE id=$1 AND company_id=$2 RETURNING company_id`,
    [id, req.companyId]
  );
  const companyId = rows[0]?.company_id || 'default_store';
  broadcastUpdate(companyId, { type: 'order', action: 'delete', id });
  res.json({ success: true });
});

// --- DRIVERS ---
app.get('/drivers', async (req, res) => {
  const companyId = req.companyId;
  const { rows } = await pool.query(
    `
      SELECT * FROM drivers
      WHERE company_id = $1
      ORDER BY name ASC;
    `,
    [companyId]
  );
  res.json(rows.map(mapDriverRow));
});

app.post('/drivers', async (req, res) => {
  const d = { ...req.body, companyId: req.companyId };
  const driverType = ['FIXO', 'FREELANCER', 'PLATAFORMA'].includes(String(d.driverType || '').toUpperCase())
    ? String(d.driverType).toUpperCase()
    : 'FREELANCER';
  const platformName = driverType === 'PLATAFORMA' ? String(d.platformName || '').trim() : '';
  if (driverType === 'PLATAFORMA' && !platformName) {
    return res.status(400).json({ success: false, message: 'Missing platformName' });
  }
  const status = ['AVAILABLE', 'BUSY'].includes(String(d.status || '').toUpperCase())
    ? String(d.status).toUpperCase()
    : 'AVAILABLE';
  const activeOrders = Number.isFinite(Number(d.activeOrders)) ? Math.max(0, Number(d.activeOrders)) : 0;
  await pool.query(
    `
      INSERT INTO drivers (id, name, phone, vehicle_type, driver_type, platform_name, status, active_orders, company_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT (id) DO UPDATE SET
        name=EXCLUDED.name,
        phone=EXCLUDED.phone,
        vehicle_type=EXCLUDED.vehicle_type,
        driver_type=EXCLUDED.driver_type,
        platform_name=EXCLUDED.platform_name,
        status=EXCLUDED.status,
        active_orders=EXCLUDED.active_orders,
        company_id=EXCLUDED.company_id;
    `,
    [
      d.id,
      d.name,
      d.phone || '',
      d.vehicleType,
      driverType,
      platformName || null,
      status,
      activeOrders,
      d.companyId
    ]
  );
  const mapped = { ...d, driverType, platformName: platformName || undefined, status, activeOrders };
  res.json(mapped);
  broadcastUpdate(d.companyId, { type: 'driver', action: 'upsert', data: mapped });
  try {
    if (status === 'AVAILABLE') {
      autoDispatchOrdersForCompany(d.companyId, { reason: 'driver_added' })
        .catch((e) => console.error('Auto dispatch (driver added) error', e));
    }
  } catch (e) {
    console.error('Auto dispatch (driver added) error', e);
  }
});

app.delete('/drivers/:id', async (req, res) => {
  const { id } = req.params;
  await pool.query('DELETE FROM drivers WHERE id=$1 AND company_id=$2', [id, req.companyId]);
  res.json({ ok: true });
  broadcastUpdate(req.companyId, { type: 'driver', action: 'delete', id });
});

app.get('/drivers/stats', async (req, res) => {
  const companyId = req.companyId;
  const { rows } = await pool.query(
    `
      SELECT status, COUNT(*) as count
      FROM drivers
      WHERE company_id = $1
      GROUP BY status;
    `,
    [companyId]
  );
  const stats = rows.reduce((acc, row) => ({ ...acc, [row.status]: Number(row.count) }), {});
  res.json(stats);
});

// --- ISSUES ---
app.get('/issues', async (req, res) => {
  const companyId = req.companyId;
  const { rows } = await pool.query(
    `
      SELECT * FROM issues
      WHERE company_id = $1
      ORDER BY reported_at DESC;
    `,
    [companyId]
  );
  res.json(rows.map(mapIssueRow));
});

// --- DISPUTES (Handshake) ---
app.get('/disputes', async (req, res) => {
  const companyId = req.companyId;
  try {
    const { rows } = await pool.query(
      `
        SELECT * FROM order_disputes
        WHERE company_id = $1
        ORDER BY created_at DESC NULLS LAST;
      `,
      [companyId]
    );
    return res.json(rows.map(mapDisputeRow));
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to load disputes' });
  }
});

app.post('/issues', async (req, res) => {
  const issue = { ...req.body, companyId: req.companyId };
  await pool.query(
    `
      INSERT INTO issues (id, order_display_id, type, description, channel, cost, reported_at, status, company_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT (id) DO UPDATE SET
        order_display_id=EXCLUDED.order_display_id,
        type=EXCLUDED.type,
        description=EXCLUDED.description,
        channel=EXCLUDED.channel,
        cost=EXCLUDED.cost,
        reported_at=EXCLUDED.reported_at,
        status=EXCLUDED.status,
        company_id=EXCLUDED.company_id;
    `,
    [
      issue.id,
      issue.orderDisplayId || null,
      issue.type,
      issue.description,
      issue.channel,
      issue.cost ?? 0,
      issue.reportedAt ?? Date.now(),
      issue.status,
      issue.companyId
    ]
  );
  res.json(issue);
  broadcastUpdate(issue.companyId, { type: 'issue', action: 'upsert', data: issue });
});

app.delete('/issues/:id', async (req, res) => {
  const { id } = req.params;
  await pool.query('DELETE FROM issues WHERE id=$1 AND company_id=$2', [id, req.companyId]);
  res.json({ ok: true });
  broadcastUpdate('all', { type: 'issue', action: 'delete', id });
});

app.get('/events/orders/:companyId', (req, res) => {
  const { companyId } = req.params;
  if (companyId !== req.companyId) {
    return res.status(403).end();
  }
  res.set({
    'Cache-Control': 'no-cache',
    'Content-Type': 'text/event-stream',
    Connection: 'keep-alive'
  });
  res.flushHeaders?.();
  res.write('event: connected\ndata: ok\n\n');

  const existing = orderStreams.get(companyId) || [];
  existing.push(res);
  orderStreams.set(companyId, existing);

  const keepAlive = setInterval(() => {
    res.write('event: ping\ndata: {}\n\n');
  }, 30000);

  req.on('close', () => {
    clearInterval(keepAlive);
    const updated = (orderStreams.get(companyId) || []).filter((r) => r !== res);
    orderStreams.set(companyId, updated);
    res.end();
  });
});

app.get('/events/updates/:companyId', (req, res) => {
  const { companyId } = req.params;
  if (companyId !== 'all' && req.companyId && companyId !== req.companyId) {
    return res.status(403).end();
  }
  res.set({
    'Cache-Control': 'no-cache',
    'Content-Type': 'text/event-stream',
    Connection: 'keep-alive'
  });
  res.flushHeaders?.();
  res.write('event: connected\ndata: ok\n\n');

  const key = companyId || 'all';
  const existing = updateStreams.get(key) || [];
  existing.push(res);
  updateStreams.set(key, existing);

  const keepAlive = setInterval(() => {
    res.write('event: ping\ndata: {}\n\n');
  }, 30000);

  req.on('close', () => {
    clearInterval(keepAlive);
    const updated = (updateStreams.get(key) || []).filter((r) => r !== res);
    updateStreams.set(key, updated);
    res.end();
  });
});

// --- INTEGRATIONS ---
app.post('/integrations/ifood/validate', async (req, res) => {
  const { merchantId } = req.body;
  try {
    const resp = await fetch(`${IFOOD_SERVICE_URL}/auth/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchantId })
    });
    if (!resp.ok) {
      const text = await resp.text();
      return res.status(502).json({ success: false, message: `iFood service error: ${text}` });
    }
    const data = await resp.json();
    return res.json({ success: true, message: data.message || 'Conectado', expiresIn: data.expiresIn });
  } catch (err) {
    console.error('iFood validate error', err);
    return res.status(500).json({ success: false, message: 'Falha ao validar com iFood' });
  }
});

// --- iFood Merchant (homologation helpers) ---
app.get('/integrations/ifood/merchants', async (req, res) => {
  try {
    if (req.auth?.scheme === 'api_token' && (!req.companyId || req.companyId === 'all')) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    const resp = await fetch(`${IFOOD_SERVICE_URL}/merchants`, { method: 'GET' });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to list merchants' });
    try {
      return res.json(text ? JSON.parse(text) : []);
    } catch {
      return res.json([]);
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to list merchants' });
  }
});

// --- iFood Order Negotiation (Handshake) ---
app.post('/integrations/ifood/disputes/:disputeId/accept', async (req, res) => {
  const { disputeId } = req.params;
  if (req.auth?.scheme === 'api_token' && (!req.companyId || req.companyId === 'all')) {
    return res.status(403).json({ success: false, message: 'Forbidden' });
  }
  try {
    const { rows } = await pool.query(
      `SELECT * FROM order_disputes WHERE id = $1 AND company_id = $2 LIMIT 1`,
      [disputeId, req.companyId]
    );
    if (!rows.length) return res.status(404).json({ success: false, message: 'Dispute not found' });
    const payload = req.body || {};
    const disputeJson = rows[0].dispute_json || {};
    const acceptReasons = extractAcceptReasons(disputeJson);
    const detailReason = String(payload.detailReason || '').trim();
    if (detailReason && detailReason.length > 250) {
      return res.status(400).json({ success: false, message: 'Detail reason exceeds 250 characters' });
    }
    if (acceptReasons.length > 0) {
      const reason = String(payload.reason || '').trim();
      if (!reason || !acceptReasons.includes(reason)) {
        return res.status(400).json({ success: false, message: 'Invalid accept reason' });
      }
    }
    const resp = await fetch(`${IFOOD_SERVICE_URL}/disputes/${encodeURIComponent(disputeId)}/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to accept dispute' });
    const responseJson = text ? JSON.parse(text) : { success: true };
    await pool.query(
      `UPDATE order_disputes SET status=$3, response_json=$4, updated_at=$5 WHERE id=$1 AND company_id=$2`,
      [disputeId, req.companyId, 'RESPONDED', JSON.stringify(responseJson), Date.now()]
    );
    return res.json(responseJson);
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to accept dispute' });
  }
});

app.post('/integrations/ifood/disputes/:disputeId/reject', async (req, res) => {
  const { disputeId } = req.params;
  if (req.auth?.scheme === 'api_token' && (!req.companyId || req.companyId === 'all')) {
    return res.status(403).json({ success: false, message: 'Forbidden' });
  }
  try {
    const { rows } = await pool.query(
      `SELECT * FROM order_disputes WHERE id = $1 AND company_id = $2 LIMIT 1`,
      [disputeId, req.companyId]
    );
    if (!rows.length) return res.status(404).json({ success: false, message: 'Dispute not found' });
    const disputeRow = rows[0];
    const disputeJson = disputeRow.dispute_json || {};
    const handshakeType = String(disputeRow.handshake_type || disputeJson.handshakeType || '').trim().toUpperCase();
    if (handshakeType === 'DELAY') {
      return res.status(400).json({ success: false, message: 'Reject is not allowed for DELAY disputes' });
    }
    const payload = req.body || {};
    const rejectReason = String(payload.reason || '').trim();
    if (!rejectReason) {
      return res.status(400).json({ success: false, message: 'Reject reason required' });
    }
    if (rejectReason.length > 250) {
      return res.status(400).json({ success: false, message: 'Reject reason exceeds 250 characters' });
    }
    const resp = await fetch(`${IFOOD_SERVICE_URL}/disputes/${encodeURIComponent(disputeId)}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to reject dispute' });
    const responseJson = text ? JSON.parse(text) : { success: true };
    await pool.query(
      `UPDATE order_disputes SET status=$3, response_json=$4, updated_at=$5 WHERE id=$1 AND company_id=$2`,
      [disputeId, req.companyId, 'RESPONDED', JSON.stringify(responseJson), Date.now()]
    );
    return res.json(responseJson);
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to reject dispute' });
  }
});

app.post('/integrations/ifood/disputes/:disputeId/alternatives/:alternativeId', async (req, res) => {
  const { disputeId, alternativeId } = req.params;
  if (req.auth?.scheme === 'api_token' && (!req.companyId || req.companyId === 'all')) {
    return res.status(403).json({ success: false, message: 'Forbidden' });
  }
  try {
    const { rows } = await pool.query(
      `SELECT * FROM order_disputes WHERE id = $1 AND company_id = $2 LIMIT 1`,
      [disputeId, req.companyId]
    );
    if (!rows.length) return res.status(404).json({ success: false, message: 'Dispute not found' });
    const disputeRow = rows[0];
    const disputeJson = disputeRow.dispute_json || {};
    const alternatives = extractDisputeAlternatives(disputeJson);
    const targetAlternative = alternatives.find((alt) => String(alt?.id || '') === String(alternativeId));
    if (!targetAlternative) {
      return res.status(400).json({ success: false, message: 'Alternative not available for this dispute' });
    }
    const payload = req.body || {};
    const payloadType = normalizeAlternativeType(payload.type);
    const altType = normalizeAlternativeType(targetAlternative.type);
    if (!payloadType || payloadType !== altType) {
      return res.status(400).json({ success: false, message: 'Alternative type mismatch' });
    }
    if (payloadType === 'REFUND' || payloadType === 'BENEFIT') {
      const amountValue = Number(payload?.metadata?.amount?.value);
      if (!Number.isFinite(amountValue) || amountValue <= 0) {
        return res.status(400).json({ success: false, message: 'Invalid alternative amount' });
      }
      const maxValue = Number(targetAlternative?.metadata?.maxAmount?.value);
      if (Number.isFinite(maxValue) && amountValue > maxValue) {
        return res.status(400).json({ success: false, message: 'Amount exceeds max allowed' });
      }
    }
    if (payloadType === 'ADDITIONAL_TIME') {
      const minutes = Number(payload?.metadata?.additionalTimeInMinutes);
      const reason = String(payload?.metadata?.additionalTimeReason || '').trim();
      const allowedMinutes = Array.isArray(targetAlternative?.metadata?.allowedsAdditionalTimeInMinutes)
        ? targetAlternative.metadata.allowedsAdditionalTimeInMinutes.map((m) => Number(m))
        : [];
      const allowedReasons = Array.isArray(targetAlternative?.metadata?.allowedsAdditionalTimeReasons)
        ? targetAlternative.metadata.allowedsAdditionalTimeReasons.map((r) => String(r))
        : [];
      if (!Number.isFinite(minutes) || minutes <= 0) {
        return res.status(400).json({ success: false, message: 'Invalid additional time' });
      }
      if (allowedMinutes.length > 0 && !allowedMinutes.includes(minutes)) {
        return res.status(400).json({ success: false, message: 'Additional time not allowed' });
      }
      if (!reason) {
        return res.status(400).json({ success: false, message: 'Additional time reason required' });
      }
      if (allowedReasons.length > 0 && !allowedReasons.includes(reason)) {
        return res.status(400).json({ success: false, message: 'Additional time reason not allowed' });
      }
    }
    const resp = await fetch(`${IFOOD_SERVICE_URL}/disputes/${encodeURIComponent(disputeId)}/alternatives/${encodeURIComponent(alternativeId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to submit alternative' });
    const responseJson = text ? JSON.parse(text) : { success: true };
    await pool.query(
      `UPDATE order_disputes SET status=$3, response_json=$4, updated_at=$5 WHERE id=$1 AND company_id=$2`,
      [disputeId, req.companyId, 'RESPONDED', JSON.stringify(responseJson), Date.now()]
    );
    return res.json(responseJson);
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to submit alternative' });
  }
});

app.get('/integrations/ifood/media', async (req, res) => {
  const url = String(req.query.url || '').trim();
  if (!url) {
    return res.status(400).json({ success: false, message: 'url required' });
  }
  if (req.auth?.scheme === 'api_token' && (!req.companyId || req.companyId === 'all')) {
    return res.status(403).json({ success: false, message: 'Forbidden' });
  }
  try {
    const resp = await fetch(`${IFOOD_SERVICE_URL}/media?url=${encodeURIComponent(url)}`, { method: 'GET' });
    const buf = await resp.arrayBuffer();
    if (!resp.ok) {
      const text = Buffer.from(buf).toString() || 'Failed to fetch media';
      return res.status(resp.status).json({ success: false, message: text });
    }
    const contentType = resp.headers.get('content-type') || 'application/octet-stream';
    res.set('Content-Type', contentType);
    res.set('Cache-Control', 'private, max-age=300');
    return res.send(Buffer.from(buf));
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to fetch media' });
  }
});

app.get('/integrations/ifood/merchants/:merchantId', async (req, res) => {
  try {
    if (req.auth?.scheme === 'api_token' && (!req.companyId || req.companyId === 'all')) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    const { merchantId } = req.params;
    const resp = await fetch(`${IFOOD_SERVICE_URL}/merchants/${encodeURIComponent(merchantId)}`, { method: 'GET' });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to fetch merchant' });
    try {
      return res.json(text ? JSON.parse(text) : {});
    } catch {
      return res.json({});
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to fetch merchant' });
  }
});

// --- iFood Merchant (homologation endpoints: exact paths) ---
app.get('/merchants', async (req, res) => {
  try {
    const resp = await fetch(`${IFOOD_SERVICE_URL}/merchants`, { method: 'GET' });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to list merchants' });
    try {
      return res.json(text ? JSON.parse(text) : []);
    } catch {
      return res.json([]);
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to list merchants' });
  }
});

app.get('/merchants/:merchantId', async (req, res) => {
  try {
    const { merchantId } = req.params;
    const resp = await fetch(`${IFOOD_SERVICE_URL}/merchants/${encodeURIComponent(merchantId)}`, { method: 'GET' });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to fetch merchant' });
    try {
      return res.json(text ? JSON.parse(text) : {});
    } catch {
      return res.json({});
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to fetch merchant' });
  }
});

app.get('/merchants/:merchantId/status', async (req, res) => {
  try {
    const { merchantId } = req.params;
    const resp = await fetch(`${IFOOD_SERVICE_URL}/merchants/${encodeURIComponent(merchantId)}/status`, { method: 'GET' });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to fetch status' });
    try {
      return res.json(text ? JSON.parse(text) : {});
    } catch {
      return res.json({});
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to fetch status' });
  }
});

app.get('/merchants/:merchantId/interruptions', async (req, res) => {
  try {
    const { merchantId } = req.params;
    const resp = await fetch(`${IFOOD_SERVICE_URL}/merchants/${encodeURIComponent(merchantId)}/interruptions`, { method: 'GET' });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to list interruptions' });
    try {
      return res.json(text ? JSON.parse(text) : []);
    } catch {
      return res.json([]);
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to list interruptions' });
  }
});

app.post('/merchants/:merchantId/interruptions', async (req, res) => {
  try {
    const { merchantId } = req.params;
    const { start, end, reason, description } = req.body || {};
    const payloadDescription = String(description || reason || 'Pausa operacional').trim();
    const resp = await fetch(`${IFOOD_SERVICE_URL}/merchants/${encodeURIComponent(merchantId)}/interruptions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId: merchantId, start, end, reason, description: payloadDescription })
    });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to create interruption' });
    try {
      return res.json(text ? JSON.parse(text) : {});
    } catch {
      return res.json({});
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to create interruption' });
  }
});

app.delete('/merchants/:merchantId/interruptions/:interruptionId', async (req, res) => {
  try {
    const { merchantId, interruptionId } = req.params;
    const resp = await fetch(`${IFOOD_SERVICE_URL}/merchants/${encodeURIComponent(merchantId)}/interruptions/${encodeURIComponent(interruptionId)}`, {
      method: 'DELETE'
    });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to delete interruption' });
    return res.json({ success: true });
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to delete interruption' });
  }
});

app.get('/merchants/:merchantId/opening-hours', async (req, res) => {
  try {
    const { merchantId } = req.params;
    const resp = await fetch(`${IFOOD_SERVICE_URL}/merchants/${encodeURIComponent(merchantId)}/opening-hours`, { method: 'GET' });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to fetch opening hours' });
    try {
      return res.json(text ? JSON.parse(text) : { shifts: [] });
    } catch {
      return res.json({ shifts: [] });
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to fetch opening hours' });
  }
});

app.put('/merchants/:merchantId/opening-hours', async (req, res) => {
  try {
    const { merchantId } = req.params;
    const shifts = req.body?.shifts || [];
    const resp = await fetch(`${IFOOD_SERVICE_URL}/merchants/${encodeURIComponent(merchantId)}/opening-hours`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId: merchantId, shifts })
    });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to update opening hours' });
    return res.json({ success: true, openingHours: shifts });
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to update opening hours' });
  }
});

// --- iFood Events ingest (from ifood-service) ---
app.post('/integrations/ifood/events', async (req, res) => {
  const incoming = req.body;
  if (!Array.isArray(incoming)) {
    return res.status(400).json({ success: false, message: 'Eventos inválidos' });
  }

  // Load companies once to resolve merchantId -> companyId
  const { rows: companyRows } = await pool.query('SELECT * FROM companies');
  const companies = companyRows.map(mapCompanyRow);
  const parseMs = (value) => {
    if (!value) return null;
    const ms = Number(new Date(value));
    return Number.isFinite(ms) ? ms : null;
  };

  for (const entry of incoming) {
    const ev = entry.event || {};
    const order = entry.order || {};
    const orderId = ev.orderId || ev.id || order.id;
    if (!orderId) continue;

    const merchantId = ev.merchantId || order.merchantId;
    const company = findCompanyByMerchantId(companies, merchantId) || companies[0];

    const items = (order.items || []).map((it, idx) => ({
      id: it.id || `${orderId}_item_${idx}`,
      name: it.name || it.description || 'Item',
      quantity: it.quantity || 1,
      price: it.unitPrice?.value || it.price || 0,
      observation: it.observations || it.observation || undefined
    }));

    const totalAmount = order.total?.amount || order.totalPrice || items.reduce((sum, it) => sum + (it.price * it.quantity), 0);
    const eventCode = String(ev.code || ev.fullCode || '').toUpperCase();
    const eventFullCode = String(ev.fullCode || ev.fullcode || '').toUpperCase();
    let mappedStatus =
      mapIFoodStatus(eventFullCode) ||
      mapIFoodStatus(eventCode) ||
      mapIFoodStatus(order.status) ||
      mapIFoodStatus(ev.status) ||
      'PENDING';

    const orderType = String(order.orderType || '').trim().toUpperCase() || null; // DELIVERY | TAKEOUT | DINE_IN ...
    const orderTiming = String(order.orderTiming || '').trim().toUpperCase() || null; // IMMEDIATE | SCHEDULED
    const preparationStartDateTime = order.preparationStartDateTime || null;
    const schedule = order.schedule || order.scheduled || {};
    const scheduledStart = schedule.deliveryDateTimeStart || schedule.deliveryDateTimeStartAt || null;
    const scheduledEnd = schedule.deliveryDateTimeEnd || schedule.deliveryDateTimeEndAt || null;

    const delivery = order.delivery || {};
    const deliveredBy = String(delivery.deliveredBy || '').trim().toUpperCase() || null; // IFOOD | MERCHANT
    const pickupCode = delivery.pickupCode || null;
    const deliveryObs = delivery.observations || null;
    const customerLocalizer = order.customer?.phone?.localizer || null;
    const customerDocument = order.customer?.documentNumber || null;

    const isPickup = orderType === 'TAKEOUT' || orderType === 'DINE_IN' || orderType === 'INDOOR';

    const payments = order.payments || null;
    const benefits = order.benefits || null;
    const meta = ev.metadata || ev.meta || {};
    const eventGroup = mapIFoodEventGroup(eventCode, eventFullCode);
    const dropCodeRaw =
      meta.code ||
      meta.deliveryCode ||
      meta.dropCode ||
      meta.deliveryDropCode ||
      meta.CODE ||
      order?.delivery?.deliveryCode ||
      order?.delivery?.dropCode ||
      order?.delivery?.deliveryDropCode ||
      null;
    const deliveryDropCode = String(dropCodeRaw || '').trim() || null;
    const requiresDeliveryCode =
      String(ev.code || '').toUpperCase() === 'DDCR' ||
      String(ev.fullCode || '').toUpperCase() === 'DELIVERY_DROP_CODE_REQUESTED' ||
      Boolean(deliveryDropCode);
    if (deliveryDropCode) {
      console.log(`[ifood] delivery drop code received order=${orderId} code=${deliveryDropCode}`);
    }
    if (String(ev.code || '').toUpperCase() === 'DDCR' || String(ev.fullCode || '').toUpperCase() === 'DELIVERY_DROP_CODE_REQUESTED') {
      console.log(`[ifood] DDCR event received order=${orderId}`);
    }

    const resolvedCompanyId = company?.id || 'default_store';

    // Keep current status if it is already ahead of the incoming event (avoid regressions to PENDING)
    const { rows: existingRows } = await pool.query(
      `SELECT * FROM orders WHERE id = $1 AND company_id = $2 LIMIT 1`,
      [orderId, resolvedCompanyId]
    );
    const existingRow = existingRows[0] || null;
    const currentStatus = existingRow?.status;
    const currentDriverId = existingRow?.driver_id || null;
    const existingOrder = existingRow ? mapOrderRow(existingRow) : null;
    const hasOrderDetail = order && Object.keys(order).length > 1;
    let mergedStatus = mergeOrderStatus(currentStatus, mappedStatus);

    // Handshake events should not modify order status.
    if (eventCode === 'HSD' || eventCode === 'HANDSHAKE_DISPUTE' || eventCode === 'HSS' || eventCode === 'HANDSHAKE_SETTLEMENT') {
      mergedStatus = currentStatus || mergedStatus;
    }

    // Auto-aceitar: se configurado e status pendente, sobe para PREPARING
    if ((company?.autoAcceptIFood || false) && mergedStatus === 'PENDING') {
      mergedStatus = 'PREPARING';
    }

    const createdAtMs = parseMs(order.createdAt) || existingOrder?.createdAt || Date.now();
    const updatedAtMs = parseMs(order.updatedAt) || parseMs(ev.createdAt) || createdAtMs;

    const formatAddress = (addr) => {
      if (!addr || typeof addr !== 'object') return null;
      if (addr.formattedAddress) return addr.formattedAddress;
      const street = [addr.streetName, addr.streetNumber].filter(Boolean).join(', ');
      const extra = [addr.neighborhood, addr.city, addr.state].filter(Boolean).join(' - ');
      const parts = [street, extra].filter(Boolean);
      return parts.length ? parts.join(' | ') : null;
    };
    let deliveryAddress = order.delivery?.deliveryAddress?.formattedAddress || order.delivery?.deliveryAddress?.streetName || null;
    if (!hasOrderDetail && existingOrder?.deliveryAddress) deliveryAddress = existingOrder.deliveryAddress;
    if (eventGroup === 'DELIVERY_ADDRESS') {
      const addr = meta.address || meta.deliveryAddress || null;
      const code = eventCode || eventFullCode;
      if (code === 'DAA' || code === 'DELIVERY_ADDRESS_CHANGE_ACCEPTED') {
        deliveryAddress = formatAddress(addr) || deliveryAddress;
      }
    }

    const dbOrder = {
      id: orderId,
      displayId: hasOrderDetail ? (order.orderIdentifier || order.reference || orderId.slice(0, 8)) : (existingOrder?.displayId || orderId.slice(0, 8)),
      customerName: hasOrderDetail ? (order.customer?.name || 'Cliente iFood') : (existingOrder?.customerName || 'Cliente iFood'),
      customerPhone: hasOrderDetail ? (order.customer?.phone?.number || order.customer?.phone?.localNumber || null) : (existingOrder?.customerPhone || null),
      customerDocument: hasOrderDetail ? customerDocument : (existingOrder?.customerDocument || null),
      deliveryAddress,
      channel: 'iFood',
      items: hasOrderDetail ? items : (existingOrder?.items || []),
      status: mergedStatus,
      createdAt: createdAtMs,
      updatedAt: updatedAtMs,
      totalAmount: hasOrderDetail ? Number(totalAmount || 0) : Number(existingOrder?.totalAmount || 0),
      isPickup: hasOrderDetail ? isPickup : (existingOrder?.isPickup || false),
      companyId: resolvedCompanyId,
      orderType: hasOrderDetail ? orderType : (existingOrder?.orderType || null),
      orderTiming: hasOrderDetail ? orderTiming : (existingOrder?.orderTiming || null),
      preparationStartAt: hasOrderDetail ? (preparationStartDateTime ? Number(new Date(preparationStartDateTime)) : null) : (existingOrder?.preparationStartAt || null),
      scheduledStartAt: hasOrderDetail ? (scheduledStart ? Number(new Date(scheduledStart)) : null) : (existingOrder?.scheduledStartAt || null),
      scheduledEndAt: hasOrderDetail ? (scheduledEnd ? Number(new Date(scheduledEnd)) : null) : (existingOrder?.scheduledEndAt || null),
      deliveredBy: hasOrderDetail ? deliveredBy : (existingOrder?.deliveredBy || null),
      pickupCode: hasOrderDetail ? pickupCode : (existingOrder?.pickupCode || null),
      deliveryDropCode: deliveryDropCode || existingOrder?.deliveryDropCode || null,
      customerLocalizer: hasOrderDetail ? customerLocalizer : (existingOrder?.customerLocalizer || null),
      deliveryObservations: hasOrderDetail ? deliveryObs : (existingOrder?.deliveryObservations || null),
      payment: hasOrderDetail ? payments : (existingOrder?.payment || null),
      benefits: hasOrderDetail ? benefits : (existingOrder?.benefits || null),
      ifoodOrder: hasOrderDetail ? order : (existingOrder?.ifoodOrder || {}),
      ifoodEvent: ev,
      requiresDeliveryCode: existingOrder?.requiresDeliveryCode === true || requiresDeliveryCode === true
    };
    const estimatedDeliveryTime = hasOrderDetail
      ? (resolveOrderEtaMs(dbOrder) || null)
      : (existingOrder?.estimatedDeliveryTime || null);
    dbOrder.estimatedDeliveryTime = estimatedDeliveryTime;

    await pool.query(
      `
      INSERT INTO orders (
        id, display_id, customer_name, channel, items, status, created_at,
        updated_at, total_amount, estimated_delivery_time, company_id, customer_phone, customer_document, delivery_address, is_pickup,
        order_type, order_timing, preparation_start_at, scheduled_start_at, scheduled_end_at,
        delivered_by, pickup_code, delivery_drop_code, customer_localizer, delivery_observations, payment_json, benefits_json, ifood_order, ifood_event,
        requires_delivery_code
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26::jsonb,$27::jsonb,$28::jsonb,$29::jsonb,$30)
      ON CONFLICT (id) DO UPDATE SET
        display_id = EXCLUDED.display_id,
        customer_name = EXCLUDED.customer_name,
        channel = EXCLUDED.channel,
        items = EXCLUDED.items,
        status = EXCLUDED.status,
        created_at = EXCLUDED.created_at,
        updated_at = EXCLUDED.updated_at,
        total_amount = EXCLUDED.total_amount,
        estimated_delivery_time = COALESCE(EXCLUDED.estimated_delivery_time, orders.estimated_delivery_time),
        company_id = EXCLUDED.company_id,
        customer_phone = EXCLUDED.customer_phone,
        customer_document = EXCLUDED.customer_document,
        delivery_address = EXCLUDED.delivery_address,
        is_pickup = EXCLUDED.is_pickup,
        order_type = EXCLUDED.order_type,
        order_timing = EXCLUDED.order_timing,
        preparation_start_at = EXCLUDED.preparation_start_at,
        scheduled_start_at = EXCLUDED.scheduled_start_at,
        scheduled_end_at = EXCLUDED.scheduled_end_at,
        delivered_by = EXCLUDED.delivered_by,
        pickup_code = EXCLUDED.pickup_code,
        delivery_drop_code = COALESCE(EXCLUDED.delivery_drop_code, orders.delivery_drop_code),
        customer_localizer = EXCLUDED.customer_localizer,
        delivery_observations = EXCLUDED.delivery_observations,
        payment_json = EXCLUDED.payment_json,
        benefits_json = EXCLUDED.benefits_json,
        ifood_order = EXCLUDED.ifood_order,
        ifood_event = EXCLUDED.ifood_event,
        requires_delivery_code = (orders.requires_delivery_code OR EXCLUDED.requires_delivery_code);
    `,
    [
      dbOrder.id,
      dbOrder.displayId,
      dbOrder.customerName,
      dbOrder.channel,
      JSON.stringify(dbOrder.items),
      dbOrder.status,
      dbOrder.createdAt,
      dbOrder.updatedAt,
      dbOrder.totalAmount,
      dbOrder.estimatedDeliveryTime,
      dbOrder.companyId,
      dbOrder.customerPhone,
      dbOrder.customerDocument,
      dbOrder.deliveryAddress,
      dbOrder.isPickup,
      dbOrder.orderType,
      dbOrder.orderTiming,
      dbOrder.preparationStartAt,
      dbOrder.scheduledStartAt,
      dbOrder.scheduledEndAt,
      dbOrder.deliveredBy,
      dbOrder.pickupCode,
      dbOrder.deliveryDropCode,
      dbOrder.customerLocalizer,
      dbOrder.deliveryObservations,
      JSON.stringify(dbOrder.payment || {}),
      JSON.stringify(dbOrder.benefits || []),
      JSON.stringify(dbOrder.ifoodOrder || {}),
      JSON.stringify(dbOrder.ifoodEvent || {}),
      dbOrder.requiresDeliveryCode === true
    ]
  );

    // Store negotiation (handshake) events when present.
    if (eventCode === 'HSD' || eventCode === 'HANDSHAKE_DISPUTE' || eventCode === 'HSS' || eventCode === 'HANDSHAKE_SETTLEMENT') {
      const disputeId = meta.disputeId || meta.id || null;
      if (disputeId) {
        const disputeAction = String(meta.action || '').trim() || null;
        const handshakeType = String(meta.handshakeType || '').trim() || null;
        const handshakeGroup = String(meta.handshakeGroup || '').trim() || null;
        const timeoutAction = String(meta.timeoutAction || '').trim() || null;
        const expiresAtMs = meta.expiresAt ? parseMs(meta.expiresAt) : null;
        const createdAtMs = meta.createdAt ? parseMs(meta.createdAt) : null;
        const nowMs = Date.now();
        const disputeStatus =
          eventCode === 'HSS' || eventCode === 'HANDSHAKE_SETTLEMENT'
            ? String(meta.status || '').trim() || 'SETTLED'
            : 'OPEN';
        const disputeJson = eventCode === 'HSD' || eventCode === 'HANDSHAKE_DISPUTE' ? meta : null;
        const settlementJson = eventCode === 'HSS' || eventCode === 'HANDSHAKE_SETTLEMENT' ? meta : null;

        await pool.query(
          `
          INSERT INTO order_disputes (
            id, order_id, company_id, status, action, handshake_type, handshake_group, timeout_action,
            expires_at, dispute_json, settlement_json, created_at, updated_at
          )
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12,$13)
          ON CONFLICT (id) DO UPDATE SET
            order_id = EXCLUDED.order_id,
            company_id = EXCLUDED.company_id,
            status = COALESCE(EXCLUDED.status, order_disputes.status),
            action = COALESCE(EXCLUDED.action, order_disputes.action),
            handshake_type = COALESCE(EXCLUDED.handshake_type, order_disputes.handshake_type),
            handshake_group = COALESCE(EXCLUDED.handshake_group, order_disputes.handshake_group),
            timeout_action = COALESCE(EXCLUDED.timeout_action, order_disputes.timeout_action),
            expires_at = COALESCE(EXCLUDED.expires_at, order_disputes.expires_at),
            dispute_json = COALESCE(EXCLUDED.dispute_json, order_disputes.dispute_json),
            settlement_json = COALESCE(EXCLUDED.settlement_json, order_disputes.settlement_json),
            updated_at = EXCLUDED.updated_at;
          `,
          [
            disputeId,
            orderId,
            resolvedCompanyId,
            disputeStatus,
            disputeAction,
            handshakeType,
            handshakeGroup,
            timeoutAction,
            expiresAtMs,
            disputeJson ? JSON.stringify(disputeJson) : null,
            settlementJson ? JSON.stringify(settlementJson) : null,
            createdAtMs || nowMs,
            nowMs
          ]
        );
      }
    }

    // Store order events (full audit trail).
    try {
      const eventId = String(ev.eventId || ev.id || '').trim();
      if (eventId) {
        const eventCreatedAt = parseMs(ev.createdAt) || Date.now();
        await pool.query(
          `
          INSERT INTO order_events (
            id, order_id, company_id, merchant_id, code, full_code, event_group,
            sales_channel, created_at, metadata, raw_event
          )
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb)
          ON CONFLICT (id) DO UPDATE SET
            order_id = EXCLUDED.order_id,
            company_id = EXCLUDED.company_id,
            merchant_id = EXCLUDED.merchant_id,
            code = EXCLUDED.code,
            full_code = EXCLUDED.full_code,
            event_group = EXCLUDED.event_group,
            sales_channel = EXCLUDED.sales_channel,
            created_at = EXCLUDED.created_at,
            metadata = EXCLUDED.metadata,
            raw_event = EXCLUDED.raw_event;
        `,
          [
            eventId,
            orderId,
            resolvedCompanyId,
            merchantId || null,
            eventCode || null,
            eventFullCode || null,
            eventGroup,
            ev.salesChannel || null,
            eventCreatedAt,
            JSON.stringify(meta || {}),
            JSON.stringify(ev || {})
          ]
        );
      }
    } catch (e) {
      console.error('Failed to store order event', e);
    }

    // Keep driver availability consistent with order status changes (even if no UI is open).
    try {
      const prevWasTerminal = ['DELIVERED', 'CANCELED'].includes(String(currentStatus || '').toUpperCase());
      const nextIsTerminal = ['DELIVERED', 'CANCELED'].includes(String(mergedStatus || '').toUpperCase());
      if (currentDriverId && !prevWasTerminal && nextIsTerminal) {
        await recalcDriverFromOrders(resolvedCompanyId, currentDriverId);
      }
    } catch (e) {
      console.error('Driver recalc error (ifood ingest)', e);
    }

    // Auto print: when iFood auto-accept (or incoming status) moves the order into PREPARING.
    // Use an idempotency key because iFood events can be replayed/duplicated.
    try {
      if (
        mergedStatus === 'PREPARING' &&
        currentStatus !== 'PREPARING' &&
        (company?.printEnabled === true) &&
        (company?.printAutoOnAccept !== false)
      ) {
        const ticket = renderKitchenTicket(company, dbOrder);
        await enqueuePrintJob({
          companyId: dbOrder.companyId,
          orderId: dbOrder.id,
          kind: 'KITCHEN_AUTO',
          payload: { ticket, company, order: dbOrder },
          idempotencyKey: `print_${dbOrder.companyId}_${dbOrder.id}_KITCHEN_AUTO`
        });
      }
      if (
        mergedStatus === 'CANCELED' &&
        currentStatus !== 'CANCELED' &&
        (company?.printEnabled === true)
      ) {
        const ticket = renderCancelTicket(company, dbOrder);
        await enqueuePrintJob({
          companyId: dbOrder.companyId,
          orderId: dbOrder.id,
          kind: 'CANCEL',
          payload: { ticket, company, order: dbOrder },
          idempotencyKey: `print_${dbOrder.companyId}_${dbOrder.id}_CANCEL`
        });
      }
    } catch (e) {
      console.error('Auto print enqueue error (ifood ingest)', e);
    }

    if ((company?.autoAcceptIFood || false) && mergedStatus === 'PREPARING') {
      triggerIFoodProgress(dbOrder, 'PREPARING').catch((e) => console.error('auto accept progress error', e));
    }
    broadcastOrder(dbOrder.companyId, dbOrder);
    try {
      const currentUpper = String(currentStatus || '').toUpperCase();
      const nextUpper = String(mergedStatus || '').toUpperCase();
      const becameReady = nextUpper === 'READY' && currentUpper !== 'READY';
      const freedDriver = ['DELIVERED', 'CANCELED'].includes(nextUpper) && currentDriverId;
      if (becameReady || freedDriver) {
        autoDispatchOrdersForCompany(dbOrder.companyId, { reason: 'ifood_event', nextStatus: nextUpper })
          .catch((e) => console.error('Auto dispatch (ifood ingest) error', e));
      }
    } catch (e) {
      console.error('Auto dispatch (ifood ingest) error', e);
    }
    console.log(`Saved iFood order ${dbOrder.id} for company ${dbOrder.companyId}`);
  }

  res.json({ success: true });
});

app.post('/integrations/ifood/orders/:orderId/cancel', async (req, res) => {
  const { orderId } = req.params;
  const { reason, cancellationCode } = req.body || {};
  try {
    if (req.auth?.scheme === 'api_token' && (!req.companyId || req.companyId === 'all')) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    // Check if the order is iFood; if not, only cancel locally
    const { rows: localRows } = await pool.query(
      `SELECT channel, company_id FROM orders WHERE id = $1 AND company_id = $2 LIMIT 1`,
      [orderId, req.companyId]
    );
    if (!localRows.length) return res.status(404).json({ success: false, message: 'Order not found' });
    const localChannel = localRows[0]?.channel;
    const companyId = localRows[0]?.company_id;

    if (localChannel !== 'iFood') {
      await pool.query(`UPDATE orders SET status=$3 WHERE id=$1 AND company_id=$2`, [orderId, companyId, 'CANCELED']);
      broadcastUpdate(companyId, { type: 'order', action: 'upsert', data: { id: orderId, status: 'CANCELED', companyId } });
      try {
        const { rows: orderRows } = await pool.query(
          `SELECT * FROM orders WHERE id=$1 AND company_id=$2 LIMIT 1`,
          [orderId, companyId]
        );
        if (orderRows.length) {
          const order = mapOrderRow(orderRows[0]);
          const company = await getCompanyById(companyId);
          if (company?.printEnabled) {
            const ticket = renderCancelTicket(company, order);
            await enqueuePrintJob({
              companyId,
              orderId: order.id,
              kind: 'CANCEL',
              payload: { ticket, company, order },
              idempotencyKey: `print_${companyId}_${order.id}_CANCEL`
            });
          }
        }
      } catch (e) {
        console.error('Cancel print enqueue error (local cancel)', e);
      }
      return res.json({ success: true, message: 'Pedido local cancelado (não iFood).' });
    }

    const resp = await fetch(`${IFOOD_SERVICE_URL}/orders/${orderId}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, reason, cancellationCode })
    });
    const text = await resp.text();
    if (!resp.ok) {
      // If iFood rejects (e.g., 404), still cancel locally to keep UI consistent.
      await pool.query(`UPDATE orders SET status=$3 WHERE id=$1 AND company_id=$2`, [orderId, companyId, 'CANCELED']);
      broadcastUpdate(companyId, { type: 'order', action: 'upsert', data: { id: orderId, status: 'CANCELED', companyId } });
      try {
        const { rows: orderRows } = await pool.query(
          `SELECT * FROM orders WHERE id=$1 AND company_id=$2 LIMIT 1`,
          [orderId, companyId]
        );
        if (orderRows.length) {
          const order = mapOrderRow(orderRows[0]);
          const company = await getCompanyById(companyId);
          if (company?.printEnabled) {
            const ticket = renderCancelTicket(company, order);
            await enqueuePrintJob({
              companyId,
              orderId: order.id,
              kind: 'CANCEL',
              payload: { ticket, company, order },
              idempotencyKey: `print_${companyId}_${order.id}_CANCEL`
            });
          }
        }
      } catch (e) {
        console.error('Cancel print enqueue error (ifood cancel fallback)', e);
      }
      return res.status(resp.status).json({ success: false, message: `iFood cancel failed: ${text}` });
    }
    // Update local order to canceled
    const { rows } = await pool.query(
      `UPDATE orders SET status=$3 WHERE id=$1 AND company_id=$2 RETURNING *`,
      [orderId, companyId, 'CANCELED']
    );
    const mapped = rows.length ? mapOrderRow(rows[0]) : { id: orderId, status: 'CANCELED', companyId };
    try {
      const company = await getCompanyById(companyId);
      if (company?.printEnabled) {
        const ticket = renderCancelTicket(company, mapped);
        await enqueuePrintJob({
          companyId,
          orderId: mapped.id,
          kind: 'CANCEL',
          payload: { ticket, company, order: mapped },
          idempotencyKey: `print_${companyId}_${mapped.id}_CANCEL`
        });
      }
    } catch (e) {
      console.error('Cancel print enqueue error (ifood cancel)', e);
    }
    broadcastOrder(companyId, mapped);
    broadcastUpdate(companyId, { type: 'order', action: 'upsert', data: mapped });
    res.json({ success: true, order: mapped, message: text || 'Canceled' });
  } catch (err) {
    console.error('Cancel order error', err);
    res.status(500).json({ success: false, message: 'Erro ao cancelar pedido iFood' });
  }
});

app.get('/integrations/ifood/orders/:orderId/cancellationReasons', async (req, res) => {
  const { orderId } = req.params;
  try {
    if (req.auth?.scheme === 'api_token' && (!req.companyId || req.companyId === 'all')) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    const { rows: localRows } = await pool.query(
      `SELECT channel FROM orders WHERE id = $1 AND company_id = $2 LIMIT 1`,
      [orderId, req.companyId]
    );
    if (!localRows.length) return res.status(404).json({ success: false, message: 'Order not found' });
    if (localRows[0]?.channel !== 'iFood') return res.json([]);

    const resp = await fetch(`${IFOOD_SERVICE_URL}/orders/${encodeURIComponent(orderId)}/cancellationReasons`, { method: 'GET' });
    const text = await resp.text();
    if (!resp.ok) {
      return res.status(resp.status).json({ success: false, message: text || 'Failed to fetch cancellation reasons' });
    }
    try {
      return res.json(text ? JSON.parse(text) : []);
    } catch {
      return res.json([]);
    }
  } catch (err) {
    console.error('Cancel reasons error', err);
    return res.status(500).json({ success: false, message: 'Failed to fetch cancellation reasons' });
  }
});

// --- COMPANY OPENING HOURS / STATUS / INTERRUPTIONS ---
app.get('/companies/:id/status', async (req, res) => {
  if (!enforceLegacyCompanyMatch(req, res, req.params.id)) return;
  res.setHeader('Cache-Control', 'no-store');
  const merchantId = await getCompanyMerchantId(req.params.id);
  if (!merchantId) return res.json({ status: 'LOCAL', ok: true });
  try {
    const resp = await fetch(`${IFOOD_SERVICE_URL}/merchants/${merchantId}/status`, { method: 'GET' });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to fetch status' });
    if (!text) return res.json({});
    try {
      return res.json(JSON.parse(text));
    } catch {
      return res.json({});
    }
  } catch (e) {
    res.status(500).json({ success: false, message: 'Failed to fetch status' });
  }
});

app.get('/companies/:id/opening-hours', async (req, res) => {
  if (!enforceLegacyCompanyMatch(req, res, req.params.id)) return;
  const merchantId = await getCompanyMerchantId(req.params.id);
  if (!merchantId) return res.json({ shifts: [] });
  try {
    const resp = await fetch(`${IFOOD_SERVICE_URL}/merchants/${merchantId}/opening-hours`, { method: 'GET' });
    const data = await resp.json();
    res.json(data);
  } catch (e) {
    res.status(500).json({ success: false, message: 'Failed to fetch opening hours' });
  }
});

app.put('/companies/:id/opening-hours', async (req, res) => {
  if (!enforceLegacyCompanyMatch(req, res, req.params.id)) return;
  const merchantId = await getCompanyMerchantId(req.params.id);
  if (!merchantId) return res.status(400).json({ success: false, message: 'iFood merchantId not configured for this company' });
  const companyId = req.params.id;
  const shifts = req.body?.shifts || [];
  try {
    await fetch(`${IFOOD_SERVICE_URL}/merchants/${merchantId}/opening-hours`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId: merchantId, shifts })
    });
    await pool.query('UPDATE companies SET opening_hours=$2 WHERE id=$1', [companyId, JSON.stringify(shifts)]);
    const updated = await findCompanyById(companyId);
    broadcastUpdate('all', { type: 'company', action: 'upsert', data: updated });
    res.json({ success: true, openingHours: shifts });
  } catch (e) {
    res.status(500).json({ success: false, message: 'Failed to update opening hours' });
  }
});

app.get('/companies/:id/interruptions', async (req, res) => {
  if (!enforceLegacyCompanyMatch(req, res, req.params.id)) return;
  const merchantId = await getCompanyMerchantId(req.params.id);
  if (!merchantId) return res.json([]);
  try {
    const resp = await fetch(`${IFOOD_SERVICE_URL}/merchants/${merchantId}/interruptions`, { method: 'GET' });
    const data = await resp.json();
    res.json(data);
  } catch (e) {
    res.status(500).json({ success: false, message: 'Failed to list interruptions' });
  }
});

app.post('/companies/:id/interruptions', async (req, res) => {
  if (!enforceLegacyCompanyMatch(req, res, req.params.id)) return;
  const merchantId = await getCompanyMerchantId(req.params.id);
  if (!merchantId) return res.status(400).json({ success: false, message: 'iFood merchantId not configured for this company' });
  const { start, end, reason, description } = req.body || {};
  const payloadDescription = String(description || reason || 'Pausa operacional').trim();
  try {
    const resp = await fetch(`${IFOOD_SERVICE_URL}/merchants/${merchantId}/interruptions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId: merchantId, start, end, reason, description: payloadDescription })
    });
    const data = await resp.json();
    await pool.query('UPDATE companies SET current_interruption=$2 WHERE id=$1', [req.params.id, JSON.stringify(data)]);
    const updated = await findCompanyById(req.params.id);
    broadcastUpdate('all', { type: 'company', action: 'upsert', data: updated });
    res.json({ success: true, interruption: data });
  } catch (e) {
    res.status(500).json({ success: false, message: 'Failed to create interruption' });
  }
});

app.delete('/companies/:id/interruptions/:interruptionId', async (req, res) => {
  if (!enforceLegacyCompanyMatch(req, res, req.params.id)) return;
  const merchantId = await getCompanyMerchantId(req.params.id);
  if (!merchantId) return res.status(400).json({ success: false, message: 'iFood merchantId not configured for this company' });
  const { interruptionId } = req.params;
  try {
    await fetch(`${IFOOD_SERVICE_URL}/merchants/${merchantId}/interruptions/${interruptionId}`, { method: 'DELETE' });
    await pool.query('UPDATE companies SET current_interruption=NULL WHERE id=$1', [req.params.id]);
    const updated = await findCompanyById(req.params.id);
    broadcastUpdate('all', { type: 'company', action: 'upsert', data: updated });
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, message: 'Failed to delete interruption' });
  }
});

dbInit()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`API listening on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Failed to init database', err);
    process.exit(1);
  });
const mapIFoodStatus = (status) => {
  const key = String(status || '').toUpperCase();
  switch (key) {
    case 'PLC':
    case 'PLACED':
    case 'CREATED':
      return 'PENDING';
    case 'CFM':
    case 'CONFIRMED':
    case 'IN_PREPARATION':
    case 'PRS':
    case 'PREPARATION_STARTED':
    case 'SPS':
    case 'SEPARATION_START':
    case 'SEPARATION_STARTED':
    case 'SPE':
    case 'SEPARATION_END':
    case 'SEPARATION_ENDED':
      return 'PREPARING';
    case 'RTP':
    case 'READY_TO_PICKUP':
    case 'READY_FOR_DISPATCH':
    case 'READY_FOR_PICKUP':
    case 'READY_FOR_COLLECTION':
      return 'READY';
    case 'DSP':
    case 'DISPATCHED':
      return 'DELIVERING';
    case 'CON':
    case 'CONCLUDED':
    case 'DELIVERED':
      return 'DELIVERED';
    case 'CAN':
    case 'CANCELLED':
    case 'CANCELED':
      return 'CANCELED';
    default:
      return null;
  }
};

const findCompanyByMerchantId = (companies, merchantId) => {
  if (!merchantId) return null;
  return companies.find((c) => {
    const integrations = Array.isArray(c.integrations)
      ? c.integrations
      : [];
    return integrations.some((i) => i.provider === 'IFOOD' && i.credentials?.merchantId === merchantId);
  });
};

const mapStatusToIFoodActions = (order, targetStatus, deliveryCode) => {
  const status = String(targetStatus || '').toUpperCase();
  const deliveredBy = String(order?.deliveredBy || '').toUpperCase(); // IFOOD | MERCHANT | ''
  const isPickup = order?.isPickup === true;
  const orderTiming = String(order?.orderTiming || '').toUpperCase(); // SCHEDULED | IMMEDIATE
  const prepStartAt = order?.preparationStartAt != null ? Number(order.preparationStartAt) : null;
  const now = Date.now();

  // iFood: /dispatch is for merchant delivery; for iFood logistics, DISPATCHED is driven by logistics events.
  if (status === 'DELIVERING' && deliveredBy && deliveredBy !== 'MERCHANT') return [];
  if (status === 'DELIVERING' && isPickup) return [];

  switch (status) {
    case 'PREPARING': {
      // Confirm is required. startPreparation is recommended but should not be sent too early for scheduled orders.
      if (orderTiming === 'SCHEDULED' && prepStartAt && now + 30_000 < prepStartAt) {
        return ['confirm'];
      }
      return ['confirm', 'startPreparation'];
    }
    case 'READY': {
      // For TAKEOUT, READY must use readyToPickup (never dispatch).
      return ['readyToPickup'];
    }
    case 'DELIVERING': {
      return ['dispatch'];
    }
    case 'DELIVERED': {
      // Use PIN when available; otherwise, send arrival for merchant delivery.
      if (deliveryCode) return ['verifyDeliveryCode'];
      if (deliveredBy === 'MERCHANT' && !isPickup) return ['arrivedAtDestination'];
      return [];
    }
    default:
      return [];
  }
};

const triggerIFoodProgress = async (order, status, deliveryCode) => {
  const actions = mapStatusToIFoodActions(order, status, deliveryCode);
  if (!actions.length) return;
  try {
    await fetch(`${IFOOD_SERVICE_URL}/orders/${order.id}/progress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actions, deliveryCode })
    });
  } catch (e) {
    console.error('Failed to send iFood progress', e);
  }
};

const mapDriverVehicleToIFood = (vehicleType) => {
  const t = String(vehicleType || '').toUpperCase();
  if (t === 'BIKE') return 'BICYCLE';
  if (t === 'CAR') return 'CAR';
  return 'MOTORCYCLE';
};

const triggerIFoodLogisticsFlow = async (order, driver) => {
  const deliveredBy = String(order?.deliveredBy || '').toUpperCase();
  if (String(order?.channel || '').toLowerCase() !== 'ifood') return;
  if (order?.isPickup) return;
  if (deliveredBy !== 'MERCHANT') return;
  if (!driver?.name || !driver?.phone) return;

  const payload = {
    workerName: String(driver.name || '').trim(),
    workerPhone: String(driver.phone || '').trim(),
    workerVehicleType: mapDriverVehicleToIFood(driver.vehicleType)
  };

  try {
    await fetch(`${IFOOD_SERVICE_URL}/logistics/orders/${encodeURIComponent(order.id)}/assignDriver`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    await fetch(`${IFOOD_SERVICE_URL}/logistics/orders/${encodeURIComponent(order.id)}/goingToOrigin`, { method: 'POST' });
    await fetch(`${IFOOD_SERVICE_URL}/logistics/orders/${encodeURIComponent(order.id)}/arrivedAtOrigin`, { method: 'POST' });
    await fetch(`${IFOOD_SERVICE_URL}/logistics/orders/${encodeURIComponent(order.id)}/dispatch`, { method: 'POST' });
  } catch (e) {
    console.error('Failed to send iFood logistics flow', e);
  }
};

const triggerIFoodLogisticsArrivedAtDestination = async (order) => {
  const deliveredBy = String(order?.deliveredBy || '').toUpperCase();
  if (String(order?.channel || '').toLowerCase() !== 'ifood') return;
  if (order?.isPickup) return;
  if (deliveredBy !== 'MERCHANT') return;
  try {
    await fetch(`${IFOOD_SERVICE_URL}/logistics/orders/${encodeURIComponent(order.id)}/arrivedAtDestination`, { method: 'POST' });
  } catch (e) {
    console.error('Failed to send iFood logistics arrivedAtDestination', e);
  }
};

// --- iFood Shipping (request iFood driver for merchant orders) ---
app.get('/integrations/ifood/shipping/orders/:orderId/deliveryAvailabilities', async (req, res) => {
  const { orderId } = req.params;
  try {
    if (req.auth?.scheme === 'api_token' && (!req.companyId || req.companyId === 'all')) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    const resp = await fetch(`${IFOOD_SERVICE_URL}/shipping/orders/${encodeURIComponent(orderId)}/deliveryAvailabilities`, { method: 'GET' });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to fetch delivery availabilities' });
    try { return res.json(text ? JSON.parse(text) : {}); } catch { return res.json({}); }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to fetch delivery availabilities' });
  }
});

app.post('/integrations/ifood/shipping/orders/:orderId/requestDriver', async (req, res) => {
  const { orderId } = req.params;
  const { quoteId } = req.body || {};
  try {
    if (req.auth?.scheme === 'api_token' && (!req.companyId || req.companyId === 'all')) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    const resp = await fetch(`${IFOOD_SERVICE_URL}/shipping/orders/${encodeURIComponent(orderId)}/requestDriver`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ quoteId })
    });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to request driver' });
    try { return res.json(text ? JSON.parse(text) : { success: true }); } catch { return res.json({ success: true }); }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to request driver' });
  }
});

app.post('/integrations/ifood/shipping/orders/:orderId/cancelRequestDriver', async (req, res) => {
  const { orderId } = req.params;
  try {
    if (req.auth?.scheme === 'api_token' && (!req.companyId || req.companyId === 'all')) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    const resp = await fetch(`${IFOOD_SERVICE_URL}/shipping/orders/${encodeURIComponent(orderId)}/cancelRequestDriver`, { method: 'POST' });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to cancel request driver' });
    try { return res.json(text ? JSON.parse(text) : { success: true }); } catch { return res.json({ success: true }); }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to cancel request driver' });
  }
});

app.get('/integrations/ifood/shipping/orders/:orderId/tracking', async (req, res) => {
  const { orderId } = req.params;
  try {
    if (req.auth?.scheme === 'api_token' && (!req.companyId || req.companyId === 'all')) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    const resp = await fetch(`${IFOOD_SERVICE_URL}/shipping/orders/${encodeURIComponent(orderId)}/tracking`, { method: 'GET' });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to fetch tracking' });
    try { return res.json(text ? JSON.parse(text) : {}); } catch { return res.json({}); }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to fetch tracking' });
  }
});

// --- iFood Shipping (homologation endpoints: exact paths) ---
app.get('/shipping/v1.0/orders/:orderId/deliveryAvailabilities', async (req, res) => {
  const { orderId } = req.params;
  try {
    const resp = await fetch(`${IFOOD_SERVICE_URL}/shipping/orders/${encodeURIComponent(orderId)}/deliveryAvailabilities`, { method: 'GET' });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to fetch delivery availabilities' });
    try {
      return res.json(text ? JSON.parse(text) : {});
    } catch {
      return res.json({});
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to fetch delivery availabilities' });
  }
});

app.post('/shipping/v1.0/orders/:orderId/requestDriver', async (req, res) => {
  const { orderId } = req.params;
  try {
    const resp = await fetch(`${IFOOD_SERVICE_URL}/shipping/orders/${encodeURIComponent(orderId)}/requestDriver`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body || {})
    });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to request driver' });
    try {
      return res.json(text ? JSON.parse(text) : { success: true });
    } catch {
      return res.json({ success: true });
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to request driver' });
  }
});

app.post('/shipping/v1.0/orders/:orderId/cancelRequestDriver', async (req, res) => {
  const { orderId } = req.params;
  try {
    const resp = await fetch(`${IFOOD_SERVICE_URL}/shipping/orders/${encodeURIComponent(orderId)}/cancelRequestDriver`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to cancel request driver' });
    try {
      return res.json(text ? JSON.parse(text) : { success: true });
    } catch {
      return res.json({ success: true });
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to cancel request driver' });
  }
});

app.get('/shipping/v1.0/orders/:orderId/tracking', async (req, res) => {
  const { orderId } = req.params;
  try {
    const resp = await fetch(`${IFOOD_SERVICE_URL}/shipping/orders/${encodeURIComponent(orderId)}/tracking`, { method: 'GET' });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to fetch tracking' });
    try {
      return res.json(text ? JSON.parse(text) : {});
    } catch {
      return res.json({});
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to fetch tracking' });
  }
});

// --- iFood Events (status) ---
app.get('/events/status', async (req, res) => {
  try {
    if (req.auth?.scheme === 'api_token' && (!req.companyId || req.companyId === 'all')) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    const resp = await fetch(`${IFOOD_SERVICE_URL}/events/status`, { method: 'GET' });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to fetch events status' });
    try {
      return res.json(text ? JSON.parse(text) : {});
    } catch {
      return res.json({});
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to fetch events status' });
  }
});

app.get('/shipping/v1.0/merchants/:merchantId/deliveryAvailabilities', async (req, res) => {
  const { merchantId } = req.params;
  const { latitude, longitude } = req.query || {};
  try {
    const qs = new URLSearchParams();
    if (latitude != null) qs.set('latitude', String(latitude));
    if (longitude != null) qs.set('longitude', String(longitude));
    const resp = await fetch(`${IFOOD_SERVICE_URL}/shipping/merchants/${encodeURIComponent(merchantId)}/deliveryAvailabilities?${qs.toString()}`, {
      method: 'GET'
    });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to fetch delivery availabilities' });
    try {
      return res.json(text ? JSON.parse(text) : {});
    } catch {
      return res.json({});
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to fetch delivery availabilities' });
  }
});

app.post('/shipping/v1.0/merchants/:merchantId/orders', async (req, res) => {
  const { merchantId } = req.params;
  try {
    const resp = await fetch(`${IFOOD_SERVICE_URL}/shipping/merchants/${encodeURIComponent(merchantId)}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body || {})
    });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to create order' });
    try {
      return res.json(text ? JSON.parse(text) : { success: true });
    } catch {
      return res.json({ success: true });
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to create order' });
  }
});

app.get('/shipping/v1.0/orders/:orderId/cancellationReasons', async (req, res) => {
  const { orderId } = req.params;
  try {
    const resp = await fetch(`${IFOOD_SERVICE_URL}/shipping/orders/${encodeURIComponent(orderId)}/cancellationReasons`, { method: 'GET' });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to fetch cancellation reasons' });
    try {
      return res.json(text ? JSON.parse(text) : []);
    } catch {
      return res.json([]);
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to fetch cancellation reasons' });
  }
});

app.post('/shipping/v1.0/orders/:orderId/cancel', async (req, res) => {
  const { orderId } = req.params;
  try {
    const resp = await fetch(`${IFOOD_SERVICE_URL}/shipping/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body || {})
    });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to cancel order' });
    try {
      return res.json(text ? JSON.parse(text) : { success: true });
    } catch {
      return res.json({ success: true });
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to cancel order' });
  }
});

app.post('/shipping/v1.0/orders/:orderId/userConfirmAddress', async (req, res) => {
  const { orderId } = req.params;
  try {
    const resp = await fetch(`${IFOOD_SERVICE_URL}/shipping/orders/${encodeURIComponent(orderId)}/userConfirmAddress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to confirm address' });
    try {
      return res.json(text ? JSON.parse(text) : { success: true });
    } catch {
      return res.json({ success: true });
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to confirm address' });
  }
});

app.post('/shipping/v1.0/orders/:orderId/deliveryAddressChangeRequest', async (req, res) => {
  const { orderId } = req.params;
  try {
    const resp = await fetch(`${IFOOD_SERVICE_URL}/shipping/orders/${encodeURIComponent(orderId)}/deliveryAddressChangeRequest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body || {})
    });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to request address change' });
    try {
      return res.json(text ? JSON.parse(text) : { success: true });
    } catch {
      return res.json({ success: true });
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to request address change' });
  }
});

app.post('/shipping/v1.0/orders/:orderId/acceptDeliveryAddressChange', async (req, res) => {
  const { orderId } = req.params;
  try {
    const resp = await fetch(`${IFOOD_SERVICE_URL}/shipping/orders/${encodeURIComponent(orderId)}/acceptDeliveryAddressChange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to accept address change' });
    try {
      return res.json(text ? JSON.parse(text) : { success: true });
    } catch {
      return res.json({ success: true });
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to accept address change' });
  }
});

app.post('/shipping/v1.0/orders/:orderId/denyDeliveryAddressChange', async (req, res) => {
  const { orderId } = req.params;
  try {
    const resp = await fetch(`${IFOOD_SERVICE_URL}/shipping/orders/${encodeURIComponent(orderId)}/denyDeliveryAddressChange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to deny address change' });
    try {
      return res.json(text ? JSON.parse(text) : { success: true });
    } catch {
      return res.json({ success: true });
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to deny address change' });
  }
});

app.get('/shipping/v1.0/orders/:orderId/safeDelivery', async (req, res) => {
  const { orderId } = req.params;
  try {
    const resp = await fetch(`${IFOOD_SERVICE_URL}/shipping/orders/${encodeURIComponent(orderId)}/safeDelivery`, { method: 'GET' });
    const text = await resp.text();
    if (!resp.ok) return res.status(resp.status).json({ success: false, message: text || 'Failed to fetch safe delivery' });
    try {
      return res.json(text ? JSON.parse(text) : {});
    } catch {
      return res.json({});
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to fetch safe delivery' });
  }
});
