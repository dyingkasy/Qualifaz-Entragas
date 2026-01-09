import React from 'react';
import { X, RefreshCw, MapPin, Clock } from 'lucide-react';

type TrackingData = {
  latitude?: number | null;
  longitude?: number | null;
  expectedDelivery?: string | null;
  pickupEtaStart?: number | null;
  deliveryEtaEnd?: number | null;
  trackDate?: string | null;
  [key: string]: any;
};

const fmtIso = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm} ${hh}:${mi}`;
};

const fmtMinutes = (seconds?: number | null) => {
  if (seconds == null) return '—';
  const n = Number(seconds);
  if (!Number.isFinite(n)) return '—';
  const minutes = Math.round(n / 60);
  return `${minutes} min`;
};

export interface ShippingTrackingModalProps {
  isOpen: boolean;
  orderLabel: string;
  loading: boolean;
  error?: string | null;
  data?: TrackingData | null;
  onClose: () => void;
  onRefresh: () => void;
}

const ShippingTrackingModal: React.FC<ShippingTrackingModalProps> = ({ isOpen, orderLabel, loading, error, data, onClose, onRefresh }) => {
  if (!isOpen) return null;

  const lat = data?.latitude ?? null;
  const lng = data?.longitude ?? null;

  return (
    <div className="fixed inset-0 bg-black/50 z-[80] flex items-center justify-center p-4 backdrop-blur-sm">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div>
            <p className="text-xs text-slate-500 uppercase font-bold">Tracking (Shipping iFood)</p>
            <p className="text-sm font-bold text-slate-800">{orderLabel}</p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X size={20} />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="flex gap-2">
            <button
              onClick={onRefresh}
              disabled={loading}
              className="px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold disabled:opacity-60 flex items-center gap-2"
            >
              <RefreshCw size={16} /> Atualizar
            </button>
            <button
              onClick={onClose}
              className="px-3 py-2 rounded-lg border border-slate-200 text-sm font-semibold hover:bg-slate-50"
            >
              Fechar
            </button>
          </div>

          {loading && (
            <div className="text-sm text-slate-600">Carregando tracking…</div>
          )}

          {!loading && error && (
            <div className="text-sm text-red-600">{error}</div>
          )}

          {!loading && !error && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2 text-sm text-slate-700">
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500">Última atualização</span>
                <span className="font-mono">{fmtIso(data?.trackDate)}</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500">Previsão de entrega</span>
                <span className="font-mono">{fmtIso(data?.expectedDelivery)}</span>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-2">
                <div className="bg-white border border-slate-200 rounded-lg p-3">
                  <div className="flex items-center gap-2 text-xs text-slate-500 font-bold uppercase">
                    <Clock size={14} /> ETA coleta
                  </div>
                  <div className="text-base font-bold text-slate-800 mt-1">{fmtMinutes(data?.pickupEtaStart)}</div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-3">
                  <div className="flex items-center gap-2 text-xs text-slate-500 font-bold uppercase">
                    <Clock size={14} /> ETA entrega
                  </div>
                  <div className="text-base font-bold text-slate-800 mt-1">{fmtMinutes(data?.deliveryEtaEnd)}</div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 pt-2">
                <span className="text-slate-500 flex items-center gap-2">
                  <MapPin size={14} /> Posição
                </span>
                <span className="font-mono">
                  {lat == null || lng == null ? '—' : `${Number(lat).toFixed(6)}, ${Number(lng).toFixed(6)}`}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ShippingTrackingModal;

