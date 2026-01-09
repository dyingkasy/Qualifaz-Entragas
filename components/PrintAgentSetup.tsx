import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, RefreshCw, ShieldCheck } from 'lucide-react';

const AGENT_BASE = 'http://127.0.0.1:43110';

const PrintAgentSetup: React.FC = () => {
  const downloadUrl =
    (import.meta as any)?.env?.VITE_PRINT_AGENT_DOWNLOAD_URL ||
    'http://localhost:4000/downloads/DeliveryHubPrintAgentSetup.exe';

  const [checking, setChecking] = useState(false);
  const [online, setOnline] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const check = useCallback(async () => {
    setChecking(true);
    setError(null);
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2500);
      try {
        const res = await fetch(`${AGENT_BASE}/health`, { signal: controller.signal });
        setOnline(res.ok);
        if (!res.ok) setError(`Print Agent respondeu HTTP ${res.status}`);
      } finally {
        clearTimeout(timeout);
      }
    } catch (e: any) {
      setOnline(false);
      setError(e?.name === 'AbortError' ? 'Tempo esgotado ao conectar no Print Agent.' : (e?.message || 'Print Agent offline.'));
    } finally {
      setChecking(false);
    }
  }, []);

  const checkInstaller = useCallback(async (): Promise<boolean> => {
    try {
      const res = await fetch(downloadUrl, { method: 'HEAD' });
      return res.ok;
    } catch {
      return false;
    }
  }, [downloadUrl]);

  const downloadInstaller = useCallback(async () => {
    setDownloading(true);
    setError(null);
    try {
      const ok = await checkInstaller();
      if (!ok) {
        setError('Instalador ainda não está disponível no servidor. Envie o EXE para o servidor e atualize a API.');
        return;
      }
      window.open(downloadUrl, '_blank', 'noopener,noreferrer');
    } finally {
      setDownloading(false);
    }
  }, [checkInstaller, downloadUrl]);

  useEffect(() => {
    check().catch(() => {});
  }, [check]);

  const statusLabel = useMemo(() => {
    if (online === null) return 'Verificando...';
    return online ? 'Ativo' : 'Não detectado';
  }, [online]);

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-bold text-slate-800 flex items-center gap-2">
            <ShieldCheck size={18} /> Print Agent (Windows)
          </h3>
          <p className="text-sm text-slate-500">Necessário para listar impressoras e imprimir via spooler do Windows.</p>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`px-3 py-1 rounded-full text-xs font-bold ${
              online ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-700'
            }`}
          >
            {statusLabel}
          </span>
          <button
            type="button"
            onClick={check}
            disabled={checking}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 flex items-center gap-2"
            title="Verificar novamente"
          >
            <RefreshCw size={16} />
            {checking ? 'Verificando...' : 'Verificar'}
          </button>
        </div>
      </div>

      {!online && (
        <div className="mt-4 p-3 bg-slate-50 border border-slate-200 rounded-lg">
          <p className="text-sm text-slate-700">
            1) Baixe e instale o Print Agent.
            <br />
            2) Após instalar, clique em “Verificar” e recarregue a página.
          </p>
          {!!error && <p className="text-xs text-slate-500 mt-2">Detalhe: {error}</p>}

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={downloadInstaller}
              disabled={downloading}
              className="px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-semibold hover:bg-black disabled:opacity-60 flex items-center gap-2"
            >
              <Download size={16} /> {downloading ? 'Verificando...' : 'Baixar instalador'}
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 border border-slate-300 rounded-lg text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Recarregar página
            </button>
          </div>
        </div>
      )}

      {online && (
        <div className="mt-4 p-3 bg-emerald-50 border border-emerald-200 rounded-lg">
          <p className="text-sm text-emerald-800 font-semibold">
            Print Agent detectado. A lista de impressoras deve aparecer abaixo em “Impressão”.
          </p>
        </div>
      )}
    </div>
  );
};

export default PrintAgentSetup;

