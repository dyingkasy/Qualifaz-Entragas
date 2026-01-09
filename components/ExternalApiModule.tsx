import React, { useEffect, useMemo, useState } from 'react';
import { Copy, Eye, EyeOff, KeyRound, Plus, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import { ExternalApiToken } from '../types';
import { createExternalApiToken, deleteExternalApiToken, listExternalApiTokens, revokeExternalApiToken, revealExternalApiToken } from '../services/realtimeService';

type ExternalTokenPresetId = 'PRINTER_CONFIG' | 'PRINT_AGENT' | 'CUSTOM';

const TOKEN_PRESETS: Record<
  Exclude<ExternalTokenPresetId, 'CUSTOM'>,
  { label: string; defaultName: string; scopesCsv: string; hint: string }
> = {
  PRINTER_CONFIG: {
    label: 'Printer Configurator (Delphi)',
    defaultName: 'Printer Configurator',
    scopesCsv: 'companies:read,companies:write,orders:read',
    hint: 'GET /v1/me, GET/PUT /v1/print/config, GET /v1/ifood/orders'
  },
  PRINT_AGENT: {
    label: 'Print Agent (futuro)',
    defaultName: 'Print Agent',
    scopesCsv: 'print:jobs:read,print:jobs:ack',
    hint: 'GET /print/jobs/next, POST /print/jobs/:id/ack'
  }
};

type TabId = 'TOKENS';

const formatDateTime = (ts?: number) => {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString('pt-BR');
  } catch {
    return '—';
  }
};

const computeStatus = (t: ExternalApiToken) => {
  if (t.revokedAt) return { label: 'Revogado', klass: 'bg-slate-100 text-slate-700' };
  if (t.expiresAt && t.expiresAt < Date.now()) return { label: 'Expirado', klass: 'bg-amber-100 text-amber-800' };
  return { label: 'Ativo', klass: 'bg-emerald-100 text-emerald-800' };
};

const ExternalApiModule: React.FC<{
  companyId: string;
  companyName: string;
  onConfirm: (title: string, message?: string, confirmText?: string, cancelText?: string) => Promise<boolean>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', message: string, title?: string) => void;
}> = ({ companyId, companyName, onConfirm, onNotify }) => {
  const [activeTab, setActiveTab] = useState<TabId>('TOKENS');
  const [tokens, setTokens] = useState<ExternalApiToken[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [preset, setPreset] = useState<ExternalTokenPresetId>('PRINTER_CONFIG');
  const [name, setName] = useState('');
  const [expiresAtLocal, setExpiresAtLocal] = useState(''); // datetime-local
  const [scopesText, setScopesText] = useState(TOKEN_PRESETS.PRINTER_CONFIG.scopesCsv);
  const [creating, setCreating] = useState(false);

  const [newTokenValue, setNewTokenValue] = useState<string | null>(null);
  const [showNewToken, setShowNewToken] = useState(false);
  const [revealTokenValue, setRevealTokenValue] = useState<string | null>(null);
  const [showRevealToken, setShowRevealToken] = useState(false);

  const scopes = useMemo(() => {
    const parts = String(scopesText || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return Array.from(new Set(parts));
  }, [scopesText]);

  const reload = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listExternalApiTokens();
      setTokens(Array.isArray(list) ? list : []);
    } catch (e: any) {
      setError(e?.message || 'Falha ao carregar tokens.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    reload().catch(() => {});
  }, [companyId]);

  const createToken = async () => {
    if (!name.trim()) {
      setError('Informe um nome para o token.');
      return;
    }
    if (!scopes.length) {
      setError('Informe ao menos 1 escopo.');
      return;
    }
    let expiresAt: number | undefined;
    if (expiresAtLocal) {
      const ts = new Date(expiresAtLocal).getTime();
      if (!Number.isFinite(ts)) {
        setError('Expiração inválida.');
        return;
      }
      expiresAt = ts;
    }

    setCreating(true);
    setError(null);
    try {
      const res = await createExternalApiToken({ name: name.trim(), expiresAt, scopes });
      setNewTokenValue(res.token);
      setShowNewToken(false);
      setPreset('PRINTER_CONFIG');
      setName('');
      setExpiresAtLocal('');
      setScopesText(TOKEN_PRESETS.PRINTER_CONFIG.scopesCsv);
      await reload();
    } catch (e: any) {
      setError(e?.message || 'Falha ao criar token.');
    } finally {
      setCreating(false);
    }
  };

  const revoke = async (id: string) => {
    const ok = await onConfirm('Revogar token', 'Revogar este token? Ele não poderá mais ser usado.', 'Revogar', 'Cancelar');
    if (!ok) return;
    setError(null);
    try {
      await revokeExternalApiToken(id);
      onNotify('success', 'Token revogado.', 'Sucesso');
      await reload();
    } catch (e: any) {
      setError(e?.message || 'Falha ao revogar token.');
    }
  };

  const remove = async (id: string) => {
    const ok = await onConfirm('Excluir token', 'Excluir este token revogado? Esta ação não pode ser desfeita.', 'Excluir', 'Cancelar');
    if (!ok) return;
    setError(null);
    try {
      await deleteExternalApiToken(id);
      onNotify('success', 'Token excluído.', 'Sucesso');
      await reload();
    } catch (e: any) {
      setError(e?.message || 'Falha ao excluir token.');
    }
  };

  const reveal = async (id: string) => {
    setError(null);
    try {
      const res = await revealExternalApiToken(id);
      setRevealTokenValue(res.token);
      setShowRevealToken(false);
    } catch (e: any) {
      setError(e?.message || 'Falha ao visualizar token.');
    }
  };

  const copyToken = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      onNotify('success', 'Token copiado para a área de transferência.', 'Copiado');
    } catch {
      onNotify('warning', 'Não foi possível copiar automaticamente. Copie manualmente.', 'Atenção');
    }
  };

  return (
    <div className="space-y-6">
      <header>
        <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
          <KeyRound size={20} /> API-EXTERNA
        </h2>
        <p className="text-slate-500 text-sm">Gerencie tokens de acesso para integrações externas — empresa: <span className="font-bold text-slate-700">{companyName}</span>.</p>
      </header>

      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
        <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
          <button
            onClick={() => setActiveTab('TOKENS')}
            className={`px-3 py-2 rounded-lg text-sm font-bold ${activeTab === 'TOKENS' ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-white'}`}
          >
            Tokens
          </button>
          <div className="flex-1" />
          <button
            onClick={reload}
            disabled={loading}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm font-semibold text-slate-700 hover:bg-white disabled:opacity-60 flex items-center gap-2"
            title="Atualizar"
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> Atualizar
          </button>
        </div>

        <div className="p-4 md:p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm flex items-start gap-2">
              <ShieldAlert size={18} className="mt-0.5" /> <span>{error}</span>
            </div>
          )}

          <div className="border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-slate-800">Criar Token</h3>
                <p className="text-sm text-slate-500">O valor completo do token aparece apenas uma vez, após criar.</p>
              </div>
              <button
                onClick={createToken}
                disabled={creating}
                className="px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-semibold hover:bg-black disabled:opacity-60 flex items-center gap-2"
              >
                <Plus size={16} /> {creating ? 'Criando...' : 'Criar'}
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="md:col-span-1">
                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Empresa</label>
                <div className="w-full p-2.5 border border-slate-200 rounded-lg bg-slate-50 text-slate-700 font-semibold">
                  {companyName}
                </div>
                <p className="text-[11px] text-slate-500 mt-1">O token sempre fica vinculado a esta empresa.</p>
              </div>

              <div className="md:col-span-1">
                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Tipo</label>
                <select
                  value={preset}
                  onChange={(e) => {
                    const next = e.target.value as ExternalTokenPresetId;
                    setPreset(next);
                    if (next === 'CUSTOM') return;
                    setScopesText(TOKEN_PRESETS[next].scopesCsv);
                    if (!name.trim()) setName(TOKEN_PRESETS[next].defaultName);
                  }}
                  className="w-full p-2.5 border border-slate-300 rounded-lg focus:ring-red-500 focus:border-red-500"
                >
                  <option value="PRINTER_CONFIG">{TOKEN_PRESETS.PRINTER_CONFIG.label}</option>
                  <option value="PRINT_AGENT">{TOKEN_PRESETS.PRINT_AGENT.label}</option>
                  <option value="CUSTOM">Custom</option>
                </select>
                {preset !== 'CUSTOM' && <p className="text-[11px] text-slate-500 mt-1">{TOKEN_PRESETS[preset].hint}</p>}
              </div>
              <div className="md:col-span-1">
                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Nome</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full p-2.5 border border-slate-300 rounded-lg focus:ring-red-500 focus:border-red-500"
                  placeholder="Ex: Integração ERP"
                />
              </div>
              <div className="md:col-span-1">
                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Expiração (opcional)</label>
                <input
                  type="datetime-local"
                  value={expiresAtLocal}
                  onChange={(e) => setExpiresAtLocal(e.target.value)}
                  className="w-full p-2.5 border border-slate-300 rounded-lg focus:ring-red-500 focus:border-red-500"
                />
              </div>
              <div className="md:col-span-1">
                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Escopos (separados por vírgula)</label>
                <input
                  value={scopesText}
                  onChange={(e) => setScopesText(e.target.value)}
                  className="w-full p-2.5 border border-slate-300 rounded-lg focus:ring-red-500 focus:border-red-500 font-mono text-sm"
                  placeholder="companies:read,companies:write"
                />
              </div>
            </div>
          </div>

          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-bold text-slate-800">Tokens</h3>
              <span className="text-xs text-slate-500">{tokens.length} item(ns)</span>
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-white border-b border-slate-200">
                  <tr className="text-left text-slate-600">
                    <th className="p-3 font-semibold">Nome</th>
                    <th className="p-3 font-semibold">Escopos</th>
                    <th className="p-3 font-semibold">Expira</th>
                    <th className="p-3 font-semibold">Último uso</th>
                    <th className="p-3 font-semibold">Status</th>
                    <th className="p-3 font-semibold text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {tokens.map((t) => {
                    const status = computeStatus(t);
                    return (
                      <tr key={t.id} className="hover:bg-slate-50">
                        <td className="p-3">
                          <div className="font-semibold text-slate-800">{t.name}</div>
                          <div className="text-xs text-slate-500 font-mono">{t.tokenPrefix ? `${t.tokenPrefix}…` : t.id}</div>
                        </td>
                        <td className="p-3">
                          <div className="flex flex-wrap gap-1">
                            {(t.scopes || []).slice(0, 6).map((s) => (
                              <span key={s} className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200 font-mono">
                                {s}
                              </span>
                            ))}
                            {(t.scopes || []).length > 6 && (
                              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                                +{(t.scopes || []).length - 6}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-3 text-slate-700">{t.expiresAt ? formatDateTime(t.expiresAt) : '—'}</td>
                        <td className="p-3 text-slate-700">{t.lastUsedAt ? formatDateTime(t.lastUsedAt) : 'Nunca'}</td>
                        <td className="p-3">
                          <span className={`px-2 py-1 rounded-full text-xs font-bold ${status.klass}`}>{status.label}</span>
                        </td>
                        <td className="p-3 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              onClick={() => reveal(t.id)}
                              className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-white"
                              title="Visualizar token"
                            >
                              <Eye size={16} /> Ver
                            </button>
                            <button
                              onClick={() => revoke(t.id)}
                              disabled={!!t.revokedAt}
                              className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-white disabled:opacity-50"
                              title="Revogar"
                            >
                              <Trash2 size={16} /> Revogar
                            </button>
                            <button
                              onClick={() => remove(t.id)}
                              disabled={!t.revokedAt}
                              className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                              title="Excluir (somente revogados)"
                            >
                              <Trash2 size={16} /> Excluir
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {!tokens.length && (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-slate-500">
                        Nenhum token criado ainda.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {newTokenValue && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <h3 className="font-bold text-slate-800">Token criado</h3>
              <button
                onClick={() => {
                  setNewTokenValue(null);
                  setShowNewToken(false);
                }}
                className="text-slate-400 hover:text-slate-600 text-sm font-semibold"
              >
                Fechar
              </button>
            </div>
            <div className="p-6 space-y-3">
              <p className="text-sm text-slate-600">Copie e guarde este token agora. Ele não será exibido novamente.</p>
              <div className="flex items-stretch gap-2">
                <input
                  readOnly
                  value={newTokenValue}
                  type={showNewToken ? 'text' : 'password'}
                  className="flex-1 p-3 border border-slate-300 rounded-lg font-mono text-sm bg-slate-50"
                />
                <button
                  onClick={() => setShowNewToken((v) => !v)}
                  className="px-4 py-2 border border-slate-300 rounded-lg text-sm font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                  title={showNewToken ? 'Ocultar token' : 'Mostrar token'}
                >
                  {showNewToken ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
                <button
                  onClick={() => copyToken(newTokenValue)}
                  className="px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-semibold hover:bg-black flex items-center gap-2"
                >
                  <Copy size={16} /> Copiar
                </button>
              </div>
              <p className="text-xs text-slate-500">Envie este token no header `Authorization: Bearer &lt;token&gt;` nas integrações externas (quando habilitadas).</p>
            </div>
          </div>
        </div>
      )}

      {revealTokenValue && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <h3 className="font-bold text-slate-800">Token</h3>
              <button
                onClick={() => {
                  setRevealTokenValue(null);
                  setShowRevealToken(false);
                }}
                className="text-slate-400 hover:text-slate-600 text-sm font-semibold"
              >
                Fechar
              </button>
            </div>
            <div className="p-6 space-y-3">
              <p className="text-sm text-slate-600">Este token foi recuperado do servidor. Trate como senha.</p>
              <div className="flex items-stretch gap-2">
                <input
                  readOnly
                  value={revealTokenValue}
                  type={showRevealToken ? 'text' : 'password'}
                  className="flex-1 p-3 border border-slate-300 rounded-lg font-mono text-sm bg-slate-50"
                />
                <button
                  onClick={() => setShowRevealToken((v) => !v)}
                  className="px-4 py-2 border border-slate-300 rounded-lg text-sm font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                  title={showRevealToken ? 'Ocultar token' : 'Mostrar token'}
                >
                  {showRevealToken ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
                <button
                  onClick={() => copyToken(revealTokenValue)}
                  className="px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-semibold hover:bg-black flex items-center gap-2"
                >
                  <Copy size={16} /> Copiar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ExternalApiModule;
