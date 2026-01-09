import React, { useEffect, useMemo, useState } from 'react';
import { Printer, RefreshCw, Save } from 'lucide-react';
import { Company } from '../types';

interface PrintSettingsProps {
  company: Company;
  onUpdateCompany: (updatedCompany: Company) => void;
}

type LocalPrinter = {
  name: string;
  isDefault?: boolean;
  status?: string;
};

const PrintSettings: React.FC<PrintSettingsProps> = ({ company, onUpdateCompany }) => {
  const [enabled, setEnabled] = useState<boolean>(company.printEnabled ?? false);
  const [autoOnAccept, setAutoOnAccept] = useState<boolean>(company.printAutoOnAccept ?? true);
  const [feedLines, setFeedLines] = useState<number>(company.printFeedLines ?? 4);
  const [printerName, setPrinterName] = useState<string>(company.printPrinterName ?? '');
  const [printers, setPrinters] = useState<LocalPrinter[]>([]);
  const [printersLoading, setPrintersLoading] = useState(false);
  const [printersError, setPrintersError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [agentRetryMs, setAgentRetryMs] = useState(3000);

  useEffect(() => {
    setEnabled(company.printEnabled ?? false);
    setAutoOnAccept(company.printAutoOnAccept ?? true);
    setFeedLines(company.printFeedLines ?? 4);
    setPrinterName(company.printPrinterName ?? '');
  }, [company.id]);

  const canSave = useMemo(() => {
    if (!enabled) return true;
    return feedLines >= 0 && feedLines <= 15;
  }, [enabled, feedLines]);

  const loadPrinters = async () => {
    setPrintersLoading(true);
    setPrintersError(null);
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4000);
      try {
        const res = await fetch('http://127.0.0.1:43110/printers', { signal: controller.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const list: LocalPrinter[] = Array.isArray(data?.printers) ? data.printers : [];
        setPrinters(list);
        setAgentRetryMs(3000);
      } finally {
        clearTimeout(timeout);
      }
    } catch (e: any) {
      setPrinters([]);
      setPrintersError(
        e?.name === 'AbortError'
          ? 'Tempo esgotado ao conectar no Print Agent.'
          : (e?.message || 'Falha ao listar impressoras.')
      );
    } finally {
      setPrintersLoading(false);
    }
  };

  useEffect(() => {
    loadPrinters().catch(() => {});
  }, []);

  useEffect(() => {
    let stopped = false;
    let es: EventSource | null = null;
    let retryTimer: number | null = null;

    const connect = () => {
      if (stopped) return;
      try {
        es = new EventSource('http://127.0.0.1:43110/printers/stream');
        es.addEventListener('printers', (ev: MessageEvent) => {
          try {
            const data = JSON.parse(String(ev.data || '{}'));
            const list: LocalPrinter[] = Array.isArray(data?.printers) ? data.printers : [];
            setPrinters(list);
            setPrintersError(null);
            setAgentRetryMs(3000);
          } catch {
            // ignore
          }
        });
        es.addEventListener('error', () => {
          // Prevent the browser from spamming retries: close and backoff.
          try { es?.close(); } catch {}
          es = null;
          setPrintersError('Print Agent offline. Clique em "Atualizar" após instalar/iniciar.');
          const next = Math.min(30000, agentRetryMs * 2);
          setAgentRetryMs(next);
          if (retryTimer != null) window.clearTimeout(retryTimer);
          retryTimer = window.setTimeout(connect, next);
        });
      } catch {
        // ignore
      }
    };

    connect();
    return () => {
      stopped = true;
      try { es?.close(); } catch {}
      if (retryTimer != null) window.clearTimeout(retryTimer);
    };
    // agentRetryMs intentionally in deps for backoff behavior
  }, [agentRetryMs]);

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      onUpdateCompany({
        ...company,
        printEnabled: enabled,
        printAutoOnAccept: autoOnAccept,
        printFeedLines: Math.max(0, Math.min(15, Number(feedLines) || 0)),
        printPrinterName: (printerName || '').trim() ? printerName.trim() : undefined
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-bold text-slate-800 flex items-center gap-2">
            <Printer size={18} /> Impressão
          </h3>
          <p className="text-sm text-slate-500">
            Configurações de impressão (fila no backend + Print Agent no Windows).
          </p>
        </div>
        <button
          onClick={save}
          disabled={!canSave || saving}
          className="px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-semibold hover:bg-black disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-2"
        >
          <Save size={16} />
          {saving ? 'Salvando...' : 'Salvar'}
        </button>
      </div>

      <div className="mt-4">
        <div className="flex items-end justify-between gap-2">
          <div className="flex-1">
            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Impressora (Windows)</label>
            <select
              value={printerName}
              onChange={(e) => setPrinterName(e.target.value)}
              className="w-full p-2.5 border border-slate-300 rounded-lg focus:ring-red-500 focus:border-red-500"
            >
              <option value="">Usar impressora padrão do Windows</option>
              {printers.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.isDefault ? `${p.name} (padrão)` : p.name}
                </option>
              ))}
            </select>
            <p className="text-xs text-slate-500 mt-1">Para listar, mantenha o Print Agent rodando neste PC.</p>
            {printersError && <p className="text-xs text-red-600 mt-1">{printersError}</p>}
            {!!printerName && printers.length > 0 && !printers.some((p) => p.name === printerName) && (
              <p className="text-xs text-amber-700 mt-1">
                Impressora selecionada não encontrada (provavelmente foi renomeada). Selecione novamente.
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={loadPrinters}
            disabled={printersLoading}
            className="px-3 py-2.5 border border-slate-300 rounded-lg text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 flex items-center gap-2"
            title="Atualizar lista de impressoras"
          >
            <RefreshCw size={16} />
            {printersLoading ? 'Carregando...' : 'Atualizar'}
          </button>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3">
        <label className="flex items-center gap-3 cursor-pointer p-3 border border-slate-200 rounded-lg hover:bg-slate-50">
          <input
            type="checkbox"
            className="h-4 w-4"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          <div>
            <span className="block font-semibold text-slate-800">Habilitar impressão</span>
            <span className="text-xs text-slate-500">Ativa a fila de impressão no backend.</span>
          </div>
        </label>

        <label
          className={`flex items-center gap-3 cursor-pointer p-3 border border-slate-200 rounded-lg hover:bg-slate-50 ${
            !enabled ? 'opacity-60' : ''
          }`}
        >
          <input
            type="checkbox"
            className="h-4 w-4"
            checked={autoOnAccept}
            onChange={(e) => setAutoOnAccept(e.target.checked)}
            disabled={!enabled}
          />
          <div>
            <span className="block font-semibold text-slate-800">Imprimir ao aceitar</span>
            <span className="text-xs text-slate-500">Ao mover para “Na cozinha” (PREPARING).</span>
          </div>
        </label>
      </div>

      <div className="mt-3">
        <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Linhas extras no final</label>
        <input
          type="number"
          min={0}
          max={15}
          step={1}
          value={feedLines}
          onChange={(e) => setFeedLines(parseInt(e.target.value, 10) || 0)}
          disabled={!enabled}
          className="w-full p-2.5 border border-slate-300 rounded-lg focus:ring-red-500 focus:border-red-500 disabled:opacity-60"
        />
        <p className="text-xs text-slate-500 mt-1">Ajuda a dar espaço para corte na térmica.</p>
      </div>
    </div>
  );
};

export default PrintSettings;
