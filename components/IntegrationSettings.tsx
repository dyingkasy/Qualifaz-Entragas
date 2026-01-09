
import React, { useState, useEffect } from 'react';
import { Company, IntegrationProvider, IntegrationConfig, IFoodCredentials } from '../types';
import { Save, RefreshCw, CheckCircle, XCircle, ExternalLink, Power, Link as LinkIcon, Play, AlertCircle } from 'lucide-react';
import {
  validateIntegration,
  listIFoodMerchants,
  getIFoodMerchant,
  fetchCompanyStatus,
  fetchOpeningHours,
  saveOpeningHours,
  listInterruptions,
  createInterruption,
  deleteInterruption,
} from '../services/realtimeService';

interface IntegrationSettingsProps {
  company: Company;
  onUpdateCompany: (updatedCompany: Company) => void | Promise<void>;
}

// --- Status Header Component ---
const StatusHeader = ({ config }: { config: IntegrationConfig }) => {
  const isConnected = config.status === 'CONNECTED';
  const isError = config.status === 'ERROR';
  const isPending = config.status === 'PENDING';

  return (
    <div className={`p-4 rounded-lg border mb-6 flex items-center justify-between ${
      isConnected ? 'bg-green-50 border-green-200' :
      isError ? 'bg-red-50 border-red-200' :
      isPending ? 'bg-yellow-50 border-yellow-200' :
      'bg-slate-50 border-slate-200'
    }`}>
      <div className="flex items-center gap-3">
         <div className={`w-10 h-10 rounded-full flex items-center justify-center ${
            isConnected ? 'bg-green-100 text-green-600' :
            isError ? 'bg-red-100 text-red-600' :
            isPending ? 'bg-yellow-100 text-yellow-600' :
            'bg-slate-200 text-slate-500'
         }`}>
            {isConnected ? <CheckCircle size={24} /> :
             isError ? <XCircle size={24} /> :
             isPending ? <RefreshCw className="animate-spin" size={24} /> :
             <Power size={24} />}
         </div>
         <div>
            <h4 className={`font-bold ${
              isConnected ? 'text-green-800' :
              isError ? 'text-red-800' :
              isPending ? 'text-yellow-800' :
              'text-slate-700'
            }`}>
              {isConnected ? 'Integração Ativa' :
               isError ? 'Erro de Conexão' :
               isPending ? 'Verificando Conexão...' :
               'Integração Desativada'}
            </h4>
            <p className="text-xs text-slate-500">
              {isConnected ? 'O sistema está recebendo pedidos normalmente.' :
               isError ? 'Houve um problema ao conectar. Verifique as credenciais.' :
               isPending ? 'Aguarde enquanto testamos a comunicação.' :
               'Configure as credenciais abaixo para conectar.'}
            </p>
         </div>
      </div>
    </div>
  );
};

const IntegrationSettings: React.FC<IntegrationSettingsProps> = ({ company, onUpdateCompany }) => {
  const [activeTab, setActiveTab] = useState<IntegrationProvider>('IFOOD');
  
  // Local state for inputs to allow editing before saving
  const [ifoodMerchantId, setIfoodMerchantId] = useState('');
  const [showDisconnectConfirm, setShowDisconnectConfirm] = useState(false);
  const [merchantToolsOpen, setMerchantToolsOpen] = useState(false);
  const [merchantToolsBusy, setMerchantToolsBusy] = useState(false);
  const [merchantList, setMerchantList] = useState<any[]>([]);
  const [merchantDetail, setMerchantDetail] = useState<any>(null);
  const [merchantStatus, setMerchantStatus] = useState<any>(null);
  const [openingHoursJson, setOpeningHoursJson] = useState<string>('');
  const [interruptions, setInterruptions] = useState<any[]>([]);
  const [interruptionMinutes, setInterruptionMinutes] = useState<number>(15);
  const [interruptionReason, setInterruptionReason] = useState<string>('FECHADO_PARA_HOMOLOGACAO');

  const getConfig = (provider: IntegrationProvider): IntegrationConfig => {
    return company.integrations.find(i => i.provider === provider) || {
      provider,
      status: 'DISCONNECTED',
      isEnabled: false,
      credentials: {}
    };
  };

  // Sync local state with company prop
  useEffect(() => {
    const ifoodConfig = getConfig('IFOOD');
    setIfoodMerchantId((ifoodConfig.credentials as IFoodCredentials).merchantId || '');
    setShowDisconnectConfirm(false);
    setMerchantList([]);
    setMerchantDetail(null);
    setMerchantStatus(null);
    setOpeningHoursJson('');
    setInterruptions([]);
  }, [company, activeTab]);

  const runMerchantTool = async (fn: () => Promise<void>) => {
    setMerchantToolsBusy(true);
    try {
      await fn();
    } finally {
      setMerchantToolsBusy(false);
    }
  };

  const handleSave = async (provider: IntegrationProvider, credentials: any, isEnabled: boolean) => {
    const updateState = async (status: string, updatedCreds = credentials, errorMessage?: string) => {
      const existingIntegrations = company.integrations.filter(i => i.provider !== provider);
      const newConfig: IntegrationConfig = {
        provider,
        status: status as any,
        isEnabled,
        lastSync: status === 'CONNECTED' ? Date.now() : undefined,
        lastErrorMessage: errorMessage,
        credentials: updatedCreds
      };

      try {
        await Promise.resolve(
          onUpdateCompany({
            ...company,
            integrations: [...existingIntegrations, newConfig]
          })
        );
      } catch (e: any) {
        console.error('Failed to persist integration config', e);
      }
    };

    if (!isEnabled) {
      await updateState('DISCONNECTED', credentials, undefined);
      return;
    }

    await updateState('PENDING');

    try {
      // Mock validation logic
      const result = await validateIntegration(provider, credentials);
      await updateState(result.success ? 'CONNECTED' : 'ERROR', credentials, result.message);
    } catch (error) {
      await updateState('ERROR', credentials, 'Erro inesperado.');
    }
  };

  const activeConfig = getConfig(activeTab);

  return (
    <div className="space-y-6">
      <header className="mb-8">
        <h2 className="text-2xl font-bold text-slate-800">Integração de Canais</h2>
        <p className="text-slate-500">Gerencie as conexões com marketplaces para a empresa <span className="font-bold text-slate-700">{company.name}</span>.</p>
      </header>

      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden min-h-[500px] flex flex-col md:flex-row">
        <div className="w-full md:w-64 bg-slate-50 border-r border-slate-200 p-4 flex flex-col justify-between">
          <div>
            <h3 className="text-xs font-bold text-slate-400 uppercase mb-4 tracking-wider">Canais Disponíveis</h3>
            <nav className="space-y-2">
                {['IFOOD'].map((id) => (
                    <button
                    key={id}
                    onClick={() => setActiveTab(id as IntegrationProvider)}
                    className={`w-full text-left px-4 py-3 rounded-lg flex items-center justify-between transition-colors ${
                        activeTab === id 
                        ? 'bg-white shadow-sm ring-1 ring-slate-200 text-slate-800' 
                        : 'hover:bg-slate-100 text-slate-500'
                    }`}
                    >
                    <span className="font-bold">{id}</span>
                    {company.integrations.find(i => i.provider === id && i.status === 'CONNECTED') && (
                        <div className="w-2 h-2 rounded-full bg-green-500"></div>
                    )}
                    </button>
                ))}
            </nav>
          </div>
        </div>

        <div className="flex-1 p-8">
          <div className="max-w-2xl">
            <StatusHeader config={activeConfig} />

            {activeTab === 'IFOOD' && (
               <div className="space-y-6 animate-fade-in">
                   <div className="bg-white border border-slate-200 rounded-lg p-6 shadow-sm">
                       <h3 className="font-bold text-slate-800 mb-4 flex items-center gap-2">
                          Credenciais iFood
                          <span className="text-xs font-normal text-slate-500 px-2 py-0.5 bg-slate-100 rounded">Portal do Parceiro</span>
                       </h3>
                       
                       <div className="space-y-4">
                           <div>
                               <label className="block text-sm font-medium text-slate-700 mb-1">Merchant ID (UUID)</label>
                               <input
                                   type="text"
                                   value={ifoodMerchantId}
                                   onChange={(e) => setIfoodMerchantId(e.target.value)}
                                   className="w-full p-3 border border-slate-300 rounded-lg focus:ring-red-500 focus:border-red-500 font-mono text-sm"
                                   placeholder="Ex: a1b2c3d4-e5f6-7890-a1b2-c3d4e5f67890"
                               />
                               <p className="text-xs text-slate-500 mt-2 flex items-center gap-1">
                                  <AlertCircle size={12} />
                                  Este ID é encontrado na URL do seu Portal do Parceiro ou nas configurações da loja.
                               </p>
                           </div>

                           <div className="pt-4 border-t border-slate-100 flex justify-end gap-3">
                               {activeConfig.isEnabled && (
                                 <div className="flex flex-col items-end gap-2 w-full md:w-auto">
                                   {!showDisconnectConfirm ? (
                                     <button 
                                        onClick={() => setShowDisconnectConfirm(true)}
                                        className="px-4 py-2 text-red-600 hover:bg-red-50 rounded-lg font-medium transition-colors"
                                     >
                                        Desconectar
                                     </button>
                                   ) : (
                                     <div className="w-full md:w-[320px] bg-red-50 border border-red-200 rounded-lg p-3 shadow-sm animate-fade-in">
                                       <p className="text-sm text-red-700 font-semibold mb-2">Tem certeza que deseja desconectar?</p>
                                       <p className="text-xs text-red-600 mb-3">Os pedidos deixarão de ser sincronizados até reconectar.</p>
                                       <div className="flex justify-end gap-2">
                                         <button
                                           onClick={() => setShowDisconnectConfirm(false)}
                                           className="px-3 py-2 text-xs font-semibold text-red-600 hover:text-red-800"
                                         >
                                           Cancelar
                                         </button>
                                         <button
                                           onClick={() => {
                                             handleSave('IFOOD', { merchantId: '' }, false);
                                             setIfoodMerchantId('');
                                             setShowDisconnectConfirm(false);
                                           }}
                                           className="px-3 py-2 bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded"
                                         >
                                           Confirmar
                                         </button>
                                       </div>
                                     </div>
                                   )}
                                 </div>
                               )}
                               <button 
                                  onClick={() => handleSave('IFOOD', { merchantId: ifoodMerchantId }, true)}
                                  className="px-6 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg font-bold shadow-sm flex items-center gap-2 transition-colors"
                                  disabled={!ifoodMerchantId}
                               >
                                  <Save size={18} />
                                  Salvar e Conectar
                               </button>
                           </div>
                        </div>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-lg p-6 shadow-sm">
                        <div className="flex items-center justify-between">
                            <div>
                                <h3 className="font-bold text-slate-800 flex items-center gap-2">
                                    <Play size={18} /> Homologação (Merchant)
                                </h3>
                                <p className="text-xs text-slate-500">
                                    Ações para cumprir: listar lojas, detalhes, status, interrupções e horários.
                                </p>
                            </div>
                            <button
                                onClick={() => setMerchantToolsOpen((v) => !v)}
                                className="text-sm font-semibold text-slate-600 hover:text-slate-900"
                            >
                                {merchantToolsOpen ? 'Ocultar' : 'Abrir'}
                            </button>
                        </div>

                        {merchantToolsOpen && (
                            <div className="mt-4 space-y-4">
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    <button
                                        disabled={merchantToolsBusy}
                                        onClick={() => runMerchantTool(async () => {
                                            const list = await listIFoodMerchants();
                                            setMerchantList(Array.isArray(list) ? list : []);
                                        })}
                                        className="px-3 py-2 rounded-lg border border-slate-200 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50"
                                    >
                                        Listar lojas (GET /merchants)
                                    </button>
                                    <button
                                        disabled={merchantToolsBusy || !ifoodMerchantId}
                                        onClick={() => runMerchantTool(async () => {
                                            const detail = await getIFoodMerchant(ifoodMerchantId);
                                            setMerchantDetail(detail);
                                        })}
                                        className="px-3 py-2 rounded-lg border border-slate-200 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50"
                                    >
                                        Detalhar loja (GET /merchants/{"{id}"})
                                    </button>
                                    <button
                                        disabled={merchantToolsBusy}
                                        onClick={() => runMerchantTool(async () => {
                                            const status = await fetchCompanyStatus(company.id);
                                            setMerchantStatus(status);
                                        })}
                                        className="px-3 py-2 rounded-lg border border-slate-200 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50"
                                    >
                                        Status (GET /status)
                                    </button>
                                    <button
                                        disabled={merchantToolsBusy}
                                        onClick={() => runMerchantTool(async () => {
                                            const data: any = await fetchOpeningHours(company.id);
                                            const shifts = Array.isArray(data?.shifts) ? data.shifts : [];
                                            setOpeningHoursJson(JSON.stringify({ shifts }, null, 2));
                                        })}
                                        className="px-3 py-2 rounded-lg border border-slate-200 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50"
                                    >
                                        Horários (GET /opening-hours)
                                    </button>
                                </div>

                                <div>
                                    <label className="block text-xs font-bold text-slate-600 mb-1">Horários (JSON)</label>
                                    <textarea
                                        value={openingHoursJson}
                                        onChange={(e) => setOpeningHoursJson(e.target.value)}
                                        rows={6}
                                        className="w-full p-2 border border-slate-300 rounded-lg font-mono text-xs"
                                        placeholder='{"shifts":[...]}'
                                    />
                                    <div className="flex justify-end mt-2">
                                        <button
                                            disabled={merchantToolsBusy || !openingHoursJson}
                                            onClick={() => runMerchantTool(async () => {
                                                let parsed: any = {};
                                                try { parsed = JSON.parse(openingHoursJson); } catch { parsed = {}; }
                                                const shifts = Array.isArray(parsed?.shifts) ? parsed.shifts : [];
                                                await saveOpeningHours(company.id, shifts);
                                            })}
                                            className="px-3 py-2 rounded-lg bg-slate-900 text-white text-sm font-bold hover:bg-black disabled:opacity-50"
                                        >
                                            Salvar horários (PUT /opening-hours)
                                        </button>
                                    </div>
                                </div>

                                <div className="border-t border-slate-100 pt-4 space-y-2">
                                    <div className="flex items-center justify-between">
                                        <p className="text-xs font-bold text-slate-600">Interrupções</p>
                                        <button
                                            disabled={merchantToolsBusy}
                                            onClick={() => runMerchantTool(async () => {
                                                const list = await listInterruptions(company.id);
                                                setInterruptions(Array.isArray(list) ? list : []);
                                            })}
                                            className="px-3 py-2 rounded-lg border border-slate-200 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50"
                                        >
                                            Listar (GET /interruptions)
                                        </button>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                        <input
                                            type="number"
                                            min={1}
                                            value={interruptionMinutes}
                                            onChange={(e) => setInterruptionMinutes(Math.max(1, Number(e.target.value) || 1))}
                                            className="p-2 border border-slate-300 rounded-lg text-sm"
                                            placeholder="Minutos"
                                        />
                                        <input
                                            value={interruptionReason}
                                            onChange={(e) => setInterruptionReason(e.target.value)}
                                            className="p-2 border border-slate-300 rounded-lg text-sm"
                                            placeholder="Motivo"
                                        />
                                        <button
                                            disabled={merchantToolsBusy}
                                            onClick={() => runMerchantTool(async () => {
                                                const start = new Date().toISOString();
                                                const end = new Date(Date.now() + Math.max(1, interruptionMinutes) * 60_000).toISOString();
                                                await createInterruption(company.id, { start, end, reason: interruptionReason || undefined });
                                                const list = await listInterruptions(company.id);
                                                setInterruptions(Array.isArray(list) ? list : []);
                                            })}
                                            className="px-3 py-2 rounded-lg bg-red-600 text-white text-sm font-bold hover:bg-red-700 disabled:opacity-50"
                                        >
                                            Criar (POST /interruptions)
                                        </button>
                                    </div>

                                    {interruptions.length > 0 && (
                                        <div className="space-y-2">
                                            {interruptions.slice(0, 5).map((it, idx) => (
                                                <div key={idx} className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-lg p-2">
                                                    <div className="text-xs text-slate-700">
                                                        <div className="font-semibold">{it?.id || it?.interruptionId || 'Interrupção'}</div>
                                                        <div className="text-slate-500">{it?.reason || it?.description || ''}</div>
                                                    </div>
                                                    <button
                                                        disabled={merchantToolsBusy}
                                                        onClick={() => runMerchantTool(async () => {
                                                            const id = String(it?.id || it?.interruptionId || '').trim();
                                                            if (!id) return;
                                                            await deleteInterruption(company.id, id);
                                                            const list = await listInterruptions(company.id);
                                                            setInterruptions(Array.isArray(list) ? list : []);
                                                        })}
                                                        className="px-3 py-2 rounded-lg border border-slate-200 text-sm font-semibold hover:bg-slate-100 disabled:opacity-50"
                                                    >
                                                        Remover
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>

                                <div className="grid grid-cols-1 gap-2">
                                    {merchantList.length > 0 && (
                                        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                                            <p className="text-xs font-bold text-slate-600 mb-2">Lojas ({merchantList.length})</p>
                                            <pre className="text-xs text-slate-700 overflow-auto max-h-40">{JSON.stringify(merchantList.slice(0, 10), null, 2)}</pre>
                                        </div>
                                    )}
                                    {merchantDetail && (
                                        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                                            <p className="text-xs font-bold text-slate-600 mb-2">Detalhe</p>
                                            <pre className="text-xs text-slate-700 overflow-auto max-h-40">{JSON.stringify(merchantDetail, null, 2)}</pre>
                                        </div>
                                    )}
                                    {merchantStatus && (
                                        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                                            <p className="text-xs font-bold text-slate-600 mb-2">Status</p>
                                            <pre className="text-xs text-slate-700 overflow-auto max-h-40">{JSON.stringify(merchantStatus, null, 2)}</pre>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                </div>
             )}

            {activeTab === 'KEETA' && (
               <div className="p-8 text-center text-slate-500 border-2 border-dashed border-slate-200 rounded-lg">
                   <h3 className="text-lg font-bold text-slate-700 mb-2">Configuração Keeta</h3>
                   <p>Integração em desenvolvimento. Em breve você poderá configurar seu ID de loja e Token.</p>
               </div>
            )}
            
            {activeTab !== 'KEETA' && activeTab !== 'IFOOD' && (
                <div className="p-8 text-center text-slate-500 border-2 border-dashed border-slate-200 rounded-lg">
                    <h3 className="text-lg font-bold text-slate-700 mb-2">Configuração {activeTab}</h3>
                    <p>Integração em desenvolvimento.</p>
                </div>
             )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default IntegrationSettings;
