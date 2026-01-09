import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Company } from '../types';

declare global {
  interface Window {
    iFoodWidget?: {
      init: (cfg: { widgetId: string; merchantIds: string[] }) => void;
    };
  }
}

const WIDGET_SRC = 'https://widgets.ifood.com.br/widget.js';
const STORAGE_KEY = 'dh_ifood_widget_merchant_ids';
const ORDER_STORAGE_KEY = 'dh_ifood_widget_order_ids_by_company';
const ORDER_CONTEXT_KEY = 'dh_ifood_widget_order_context';
const MAX_MERCHANTS = 10;
const DEFAULT_WIDGET_ID = '2bfa43d2-2499-426e-b4e0-ad31a9f78b50';

const normalizeId = (value: any) => String(value || '').trim();

const readStoredIds = () => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.map(normalizeId).filter(Boolean) : [];
  } catch {
    return [];
  }
};

const writeStoredIds = (ids: string[]) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // ignore
  }
};

const mergeIdsPreserveOrder = (base: string[], incoming: string[]) => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of [...base, ...incoming]) {
    const norm = normalizeId(id);
    if (!norm) continue;
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
};

const readOrderIdsByCompany = (): Record<string, string[]> => {
  try {
    const raw = localStorage.getItem(ORDER_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(parsed)) {
      out[String(k)] = Array.isArray(v) ? (v as any[]).map(normalizeId).filter(Boolean) : [];
    }
    return out;
  } catch {
    return {};
  }
};

const writeOrderIdsByCompany = (value: Record<string, string[]>) => {
  try {
    localStorage.setItem(ORDER_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // ignore
  }
};

export default function IfoodWidgetManager(props: {
  companies: Company[];
  selectedCompanyId?: string;
  selectedOrderId?: string;
  onNotify?: (type: 'success' | 'error' | 'info' | 'warning', message: string, title?: string) => void;
}) {
  const { companies, selectedCompanyId, selectedOrderId, onNotify } = props;
  const [scriptReady, setScriptReady] = useState(false);
  const lastInitKeyRef = useRef<string>('');

  const env = (import.meta as any)?.env || {};
  const enabledRaw = env.VITE_IFOOD_WIDGET_ENABLED;
  // Default is disabled unless explicitly enabled at build time.
  const widgetEnabled = String(enabledRaw || '').trim().toLowerCase() === 'true';
  const widgetId = String(env.VITE_IFOOD_WIDGET_ID || DEFAULT_WIDGET_ID).trim();

  // If the widget was previously initialized (older build / old session), remove injected DOM/script to fully stop it.
  useEffect(() => {
    if (widgetEnabled) return;
    try {
      const scripts = Array.from(document.querySelectorAll(`script[src="${WIDGET_SRC}"]`));
      scripts.forEach((s) => s.remove());

      const wrappers = Array.from(document.querySelectorAll('.embeddables-focus-wrapper'));
      wrappers.forEach((w) => w.remove());

      const iframes = Array.from(document.querySelectorAll('iframe'))
        .filter((f) => String((f as HTMLIFrameElement).src || '').includes('ifood'));
      iframes.forEach((f) => f.remove());

      delete (window as any).iFoodWidget;
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(ORDER_STORAGE_KEY);
      localStorage.removeItem(ORDER_CONTEXT_KEY);
    } catch {
      // ignore
    }
  }, [widgetEnabled]);

  if (!widgetEnabled || !widgetId) return null;

  const companyMerchantIds = useMemo(() => {
    const ids: string[] = [];
    for (const c of companies || []) {
      const ifood = (c.integrations || []).find((i: any) => i?.provider === 'IFOOD');
      const merchantId = normalizeId((ifood as any)?.credentials?.merchantId);
      if (merchantId) ids.push(merchantId);
    }
    return ids;
  }, [companies]);

  const mergedMerchantIds = useMemo(() => {
    // Avoid booting the widget with stale localStorage merchantIds (common source of console errors).
    if (!companyMerchantIds.length) {
      writeStoredIds([]);
      return [];
    }
    const stored = readStoredIds();
    const merged = mergeIdsPreserveOrder(stored, companyMerchantIds);
    writeStoredIds(merged);
    return merged;
  }, [companyMerchantIds]);

  const effectiveMerchantIds = useMemo(() => mergedMerchantIds.slice(0, MAX_MERCHANTS), [mergedMerchantIds]);

  useEffect(() => {
    if (!selectedCompanyId || !selectedOrderId) return;
    const orderId = normalizeId(selectedOrderId);
    if (!orderId) return;
    const current = readOrderIdsByCompany();
    const existing = Array.isArray(current[selectedCompanyId]) ? current[selectedCompanyId] : [];
    const merged = mergeIdsPreserveOrder(existing, [orderId]).slice(0, MAX_MERCHANTS);
    current[selectedCompanyId] = merged;
    writeOrderIdsByCompany(current);
    try {
      localStorage.setItem(ORDER_CONTEXT_KEY, JSON.stringify({ companyId: selectedCompanyId, orderId }));
    } catch {
      // ignore
    }
  }, [selectedCompanyId, selectedOrderId]);

  useEffect(() => {
    if (mergedMerchantIds.length > MAX_MERCHANTS) {
      onNotify?.(
        'warning',
        `O iFood Widget suporta até ${MAX_MERCHANTS} empresas. Mantive as ${MAX_MERCHANTS} primeiras e ignorei as demais.`,
        'Limite do Widget'
      );
    }
  }, [mergedMerchantIds.length, onNotify]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (!effectiveMerchantIds.length) return;
    if (window.iFoodWidget?.init) {
      setScriptReady(true);
      return;
    }
    const existing = document.querySelector(`script[src="${WIDGET_SRC}"]`) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener('load', () => setScriptReady(true), { once: true } as any);
      return;
    }
    const script = document.createElement('script');
    script.async = true;
    script.src = WIDGET_SRC;
    script.onload = () => setScriptReady(true);
    script.onerror = () => {
      onNotify?.('error', 'Falha ao carregar o script do iFood Widget.', 'Widget iFood');
    };
    document.head.appendChild(script);
  }, [onNotify]);

  useEffect(() => {
    if (!scriptReady) return;
    if (!window.iFoodWidget?.init) return;
    if (!effectiveMerchantIds.length) return;

    const initKey = `${widgetId}|${effectiveMerchantIds.join(',')}`;
    if (lastInitKeyRef.current === initKey) return;
    lastInitKeyRef.current = initKey;

    try {
      window.iFoodWidget.init({
        widgetId,
        merchantIds: effectiveMerchantIds
      });
    } catch (e: any) {
      onNotify?.('error', e?.message || 'Falha ao inicializar o iFood Widget.', 'Widget iFood');
    }
  }, [scriptReady, widgetId, effectiveMerchantIds, onNotify]);

  return null;
}
