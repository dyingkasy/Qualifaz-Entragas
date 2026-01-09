import React from 'react';
import { CheckCircle2, Info, AlertTriangle, XCircle, X } from 'lucide-react';

export type ToastType = 'success' | 'error' | 'info' | 'warning';

export type Toast = {
  id: string;
  type: ToastType;
  title?: string;
  message: string;
};

const toastStyles = (type: ToastType) => {
  switch (type) {
    case 'success':
      return { border: 'border-emerald-200', bg: 'bg-emerald-50', text: 'text-emerald-900', icon: <CheckCircle2 size={18} className="text-emerald-600" /> };
    case 'error':
      return { border: 'border-rose-200', bg: 'bg-rose-50', text: 'text-rose-900', icon: <XCircle size={18} className="text-rose-600" /> };
    case 'warning':
      return { border: 'border-amber-200', bg: 'bg-amber-50', text: 'text-amber-900', icon: <AlertTriangle size={18} className="text-amber-600" /> };
    default:
      return { border: 'border-sky-200', bg: 'bg-sky-50', text: 'text-sky-900', icon: <Info size={18} className="text-sky-600" /> };
  }
};

export const ToastStack: React.FC<{
  toasts: Toast[];
  onDismiss: (id: string) => void;
}> = ({ toasts, onDismiss }) => {
  if (!toasts.length) return null;
  return (
    <div className="fixed bottom-4 right-4 z-[100] space-y-3 w-[340px] max-w-[calc(100vw-2rem)]">
      {toasts.map((t) => {
        const s = toastStyles(t.type);
        return (
          <div key={t.id} className={`border ${s.border} ${s.bg} rounded-xl shadow-lg p-3`}>
            <div className="flex items-start gap-3">
              <div className="mt-0.5">{s.icon}</div>
              <div className={`flex-1 ${s.text}`}>
                {t.title && <div className="font-bold text-sm">{t.title}</div>}
                <div className="text-sm leading-snug">{t.message}</div>
              </div>
              <button
                onClick={() => onDismiss(t.id)}
                className="p-1 rounded-lg hover:bg-white/40 text-slate-600"
                aria-label="Fechar"
                title="Fechar"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
};

export type DialogKind = 'alert' | 'confirm' | 'prompt';

export type DialogConfig = {
  kind: DialogKind;
  title: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  inputLabel?: string;
  inputPlaceholder?: string;
  inputType?: string;
};

export const DialogModal: React.FC<{
  open: boolean;
  config: DialogConfig | null;
  inputValue?: string;
  onChangeInput?: (v: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}> = ({ open, config, inputValue, onChangeInput, onCancel, onConfirm }) => {
  if (!open || !config) return null;
  const confirmText = config.confirmText || (config.kind === 'alert' ? 'OK' : 'Confirmar');
  const cancelText = config.cancelText || 'Cancelar';

  return (
    <div className="fixed inset-0 bg-black/50 z-[90] flex items-center justify-center p-4 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
          <h3 className="font-bold text-slate-800">{config.title}</h3>
          <button onClick={onCancel} className="text-slate-400 hover:text-slate-600 text-sm font-semibold">Fechar</button>
        </div>
        <div className="p-6 space-y-4">
          {config.message && <p className="text-sm text-slate-600">{config.message}</p>}

          {config.kind === 'prompt' && (
            <div>
              {config.inputLabel && <label className="block text-sm font-semibold text-slate-700 mb-1">{config.inputLabel}</label>}
              <input
                value={inputValue || ''}
                onChange={(e) => onChangeInput?.(e.target.value)}
                placeholder={config.inputPlaceholder}
                type={config.inputType || 'text'}
                className="w-full p-3 border border-slate-300 rounded-lg focus:ring-red-500 focus:border-red-500"
                autoFocus
              />
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            {config.kind !== 'alert' && (
              <button
                onClick={onCancel}
                className="px-4 py-2 text-sm font-semibold text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                {cancelText}
              </button>
            )}
            <button
              onClick={onConfirm}
              className={`px-4 py-2 text-sm font-bold rounded-lg ${
                config.kind === 'confirm' ? 'bg-red-600 hover:bg-red-700 text-white' : 'bg-slate-900 hover:bg-black text-white'
              }`}
            >
              {confirmText}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

