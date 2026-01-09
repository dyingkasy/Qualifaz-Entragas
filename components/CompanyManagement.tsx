
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Company, DayOfWeek, IFoodCredentials, IntegrationProvider, OpeningShift, StoreInterruption } from '../types';
import { Building2, Plus, MapPin, CheckCircle, ExternalLink, Edit, Trash2, Phone, FileText, ToggleLeft, ToggleRight, X, Clock, Pause, Play, Info, ChevronDown, LocateFixed } from 'lucide-react';
import {
  createInterruption,
  deleteInterruption,
  fetchCompanyStatus,
  fetchOpeningHours,
  saveOpeningHours,
  createMerchantInterruption,
  deleteMerchantInterruption,
  fetchMerchantStatus,
  fetchMerchantOpeningHours,
  saveMerchantOpeningHours,
  listMerchantInterruptions
} from '../services/realtimeService';
import { loadGoogleMaps } from '../services/googleMapsLoader';

interface CompanyManagementProps {
  companies: Company[];
  onAddCompany: (company: Omit<Company, 'id' | 'integrations'>) => void;
  onUpdateCompany: (company: Company) => void;
  onDeleteCompany: (id: string) => void;
  onSelectCompany: (id: string) => void;
  selectedCompanyId: string;
  onConfirm: (title: string, message?: string, confirmText?: string, cancelText?: string) => Promise<boolean>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', message: string, title?: string) => void;
}

const IntegrationIcon: React.FC<{ provider: IntegrationProvider; active: boolean }> = ({ provider, active }) => {
    const getColor = () => {
        if (!active) return 'bg-slate-200 text-slate-400';
        switch (provider) {
            case 'IFOOD': return 'bg-red-100 text-red-600';
            case 'KEETA': return 'bg-yellow-100 text-yellow-600';
            case '99FOOD': return 'bg-orange-100 text-orange-600';
            case 'ANOTAAI': return 'bg-blue-100 text-blue-600';
            default: return 'bg-green-100 text-green-600';
        }
    };
    
    const getInitial = () => {
        switch (provider) {
            case 'IFOOD': return 'iF';
            case 'KEETA': return 'Ke';
            case '99FOOD': return '99';
            case 'ANOTAAI': return 'Ai';
            default: return 'P';
        }
    };

    return (
        <div className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold border border-white shadow-sm ${getColor()}`} title={provider}>
            {getInitial()}
        </div>
    );
};

const isInterruptionActive = (interruption?: StoreInterruption | null) => {
  if (!interruption?.start) return false;
  const now = Date.now();
  const startMs = Date.parse(interruption.start);
  const endMs = interruption.end ? Date.parse(interruption.end) : NaN;
  if (!Number.isFinite(startMs)) return false;
  if (now < startMs) return false;
  if (Number.isFinite(endMs) && now > endMs) return false;
  return true;
};

const toLocalISOString = (date: Date) => {
  const pad = (v: number) => String(v).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate())
  ].join('-') + 'T' + [
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds())
  ].join(':');
};

const getCompanyStatusLabel = (status: string) => {
  const normalized = String(status || '').toUpperCase();
  switch (normalized) {
    case 'OK':
      return 'Aberto';
    case 'WARNING':
      return 'Restrito';
    case 'CLOSED':
      return 'Fechado';
    case 'ERROR':
      return 'Erro';
    case 'LOCAL':
      return 'Local';
    default:
      return 'Desconhecido';
  }
};

const CompanyManagement: React.FC<CompanyManagementProps> = ({ companies, onAddCompany, onUpdateCompany, onDeleteCompany, onSelectCompany, selectedCompanyId, onConfirm, onNotify }) => {
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingCompany, setEditingCompany] = useState<Company | null>(null);
  const [openingShifts, setOpeningShifts] = useState<(OpeningShift & { end?: string })[]>([]);
  const [statusLabel, setStatusLabel] = useState<string>('Desconhecido');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [isStatusLoading, setIsStatusLoading] = useState(false);
  const [pauseMinutes, setPauseMinutes] = useState(60);
  const [pauseReason, setPauseReason] = useState('Pausa operacional');
  const [currentInterruption, setCurrentInterruption] = useState<StoreInterruption | null>(null);
  const [showSchedule, setShowSchedule] = useState(true);
  const [showIFoodOps, setShowIFoodOps] = useState(true);
  const [isGeoLoading, setIsGeoLoading] = useState(false);
  const [geoError, setGeoError] = useState<string>('');
  
  // Google Places Autocomplete Ref
  const autoCompleteRef = useRef<HTMLInputElement>(null);

  // Form State
  const [formData, setFormData] = useState({
      name: '',
      cnpj: '',
      address: '',
      phone: '',
      isActive: true,
      autoOpen: true,
      autoAcceptIFood: false,
  });

  const ifoodOriginal = useMemo(() => {
    if (!editingCompany) return null;
    return (editingCompany.integrations || []).find((i) => i.provider === 'IFOOD') || null;
  }, [editingCompany]);


  // Effect to initialize Google Autocomplete when form opens
  useEffect(() => {
    let cancelled = false;
    const setup = async () => {
      if (!isFormOpen || !autoCompleteRef.current) return;
      const hasGoogle = await loadGoogleMaps();
      if (cancelled || !hasGoogle || !(window as any).google) return;

      const autocomplete = new (window as any).google.maps.places.Autocomplete(autoCompleteRef.current, {
        types: ['address'],
        componentRestrictions: { country: 'br' },
        fields: ['formatted_address', 'geometry']
      });

      autocomplete.addListener('place_changed', () => {
        const place = autocomplete.getPlace();
        if (place?.formatted_address) {
          setFormData(prev => ({ ...prev, address: place.formatted_address }));
        }
      });
    };
    setup();
    return () => { cancelled = true; };
  }, [isFormOpen]);

  const reverseGeocode = async (lat: number, lng: number): Promise<string | null> => {
    const hasGoogle = await loadGoogleMaps();
    if (hasGoogle && (window as any).google?.maps?.Geocoder) {
      const geocoder = new (window as any).google.maps.Geocoder();
      const results = await new Promise<any[]>((resolve, reject) => {
        geocoder.geocode({ location: { lat, lng } }, (res: any[], status: string) => {
          if (status === 'OK' && Array.isArray(res)) resolve(res);
          else reject(new Error(status));
        });
      });
      return results?.[0]?.formatted_address || null;
    }

    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      String(lat)
    )}&lon=${encodeURIComponent(String(lng))}`;
    const resp = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!resp.ok) return null;
    const data = await resp.json();
    return data?.display_name || null;
  };

  const fillAddressFromGeolocation = async () => {
    setGeoError('');
    if (!navigator.geolocation) {
      setGeoError('Geolocalização não suportada neste navegador.');
      return;
    }

    setIsGeoLoading(true);
    try {
      const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 30000
        });
      });
      const { latitude, longitude } = pos.coords;
      const address = await reverseGeocode(latitude, longitude);
      if (!address) {
        setGeoError('Não foi possível resolver o endereço pela localização.');
        return;
      }
      setFormData(prev => ({ ...prev, address }));
    } catch (e: any) {
      setGeoError(e?.message || 'Falha ao obter localização.');
    } finally {
      setIsGeoLoading(false);
    }
  };

  const dayOptions: { id: DayOfWeek; label: string }[] = [
    { id: 'MONDAY', label: 'Segunda' },
    { id: 'TUESDAY', label: 'Terça' },
    { id: 'WEDNESDAY', label: 'Quarta' },
    { id: 'THURSDAY', label: 'Quinta' },
    { id: 'FRIDAY', label: 'Sexta' },
    { id: 'SATURDAY', label: 'Sábado' },
    { id: 'SUNDAY', label: 'Domingo' },
  ];

  const timeToMinutes = (time: string) => {
    const [h, m] = time.split(':').map((v) => parseInt(v, 10));
    return h * 60 + m;
  };

  const minutesToTime = (minutes: number) => {
    const h = Math.floor(minutes / 60) % 24;
    const m = minutes % 60;
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:00`;
  };

  const addShift = () => {
    setOpeningShifts(prev => [...prev, { dayOfWeek: 'MONDAY', start: '09:00:00', duration: 480, end: '17:00' }]);
  };

  const removeShift = (idx: number) => {
    setOpeningShifts(prev => prev.filter((_, i) => i !== idx));
  };

  const updateShift = (idx: number, patch: Partial<OpeningShift> & { end?: string }) => {
    setOpeningShifts(prev => prev.map((s, i) => {
      if (i !== idx) return s;
      const next = { ...s, ...patch };
      // If end provided, recompute duration
      if (patch.end) {
        const startMinutes = timeToMinutes(next.start);
        const endMinutes = timeToMinutes(patch.end + ':00');
        const duration = Math.max(30, endMinutes - startMinutes);
        next.duration = duration;
        next.end = patch.end;
      } else if (patch.start && next.end) {
        const startMinutes = timeToMinutes(patch.start);
        const endMinutes = timeToMinutes(next.end + ':00');
        const duration = Math.max(30, endMinutes - startMinutes);
        next.duration = duration;
      }
      return next;
    }));
  };

  const loadOpeningHours = async (companyId: string, merchantId?: string) => {
    try {
      const data = merchantId ? await fetchMerchantOpeningHours(merchantId) : await fetchOpeningHours(companyId);
      if (Array.isArray(data.shifts)) {
        const normalized = (data.shifts as OpeningShift[]).map((s) => {
          const endTime = minutesToTime((timeToMinutes(s.start) + (s.duration || 0)) % (24 * 60)).slice(0,5);
          return { ...s, end: endTime };
        });
        setOpeningShifts(normalized);
      }
    } catch (e) {
      console.error('Failed to load opening hours', e);
    }
  };

  const loadStatus = async (companyId: string, merchantId?: string) => {
    setIsStatusLoading(true);
    try {
      const data = merchantId ? await fetchMerchantStatus(merchantId) : await fetchCompanyStatus(companyId);
      const list = Array.isArray(data) ? data : [];
      const preferred = list.find((item) => String(item?.operation || '').toUpperCase() === 'DELIVERY');
      const payload = Array.isArray(data) ? (preferred || list[0]) : data;
      const state = (payload?.state || payload?.status || '').toString().toUpperCase();
      const message = String(payload?.message?.title || '').trim();
      setStatusLabel(getCompanyStatusLabel(state));
      setStatusMessage(message);
    } catch {
      setStatusLabel('Desconhecido');
      setStatusMessage('');
    } finally {
      setIsStatusLoading(false);
    }
  };

  const loadInterruptions = async (merchantId: string) => {
    try {
      const data = await listMerchantInterruptions(merchantId);
      if (Array.isArray(data) && data.length) {
        const active = data.find((i) => isInterruptionActive(i as StoreInterruption));
        setCurrentInterruption((active || data[0]) as StoreInterruption);
      } else {
        setCurrentInterruption(null);
      }
    } catch (e) {
      console.error('Failed to load interruptions', e);
      setCurrentInterruption(null);
    }
  };

  const openAddModal = () => {
      setEditingCompany(null);
      setFormData({
        name: '',
        cnpj: '',
        address: '',
        phone: '',
        isActive: true,
        autoOpen: true,
        autoAcceptIFood: false
      });
      setOpeningShifts([]);
      setCurrentInterruption(null);
      setIsFormOpen(true);
  };

  const openEditModal = (company: Company) => {
      setEditingCompany(company);
      setFormData({
          name: company.name,
          cnpj: company.cnpj || '',
          address: company.address || '',
          phone: company.phone || '',
          isActive: company.isActive ?? true,
          autoOpen: company.autoOpen ?? true,
          autoAcceptIFood: company.autoAcceptIFood ?? false
      });
      setOpeningShifts(company.openingHours || []);
      setCurrentInterruption((company as any).currentInterruption || null);
      if (company.id) {
        const merchantId = (((company.integrations || []).find((i) => i.provider === 'IFOOD')?.credentials as IFoodCredentials | undefined)?.merchantId || '').trim();
        loadOpeningHours(company.id, merchantId || undefined);
        loadStatus(company.id, merchantId || undefined);
        if (merchantId) {
          loadInterruptions(merchantId);
        }
      }
      setIsFormOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (editingCompany) {
        onUpdateCompany({
            ...editingCompany,
            ...formData,
            openingHours: openingShifts
        });
        const merchantId = (((editingCompany.integrations || []).find((i) => i.provider === 'IFOOD')?.credentials as IFoodCredentials | undefined)?.merchantId || '').trim();
        const save = merchantId ? saveMerchantOpeningHours(merchantId, openingShifts) : saveOpeningHours(editingCompany.id, openingShifts);
        save.catch(err => console.error('Failed to save opening hours', err));
    } else {
        onAddCompany({
            name: formData.name,
            cnpj: formData.cnpj,
            address: formData.address,
            phone: formData.phone,
            isActive: formData.isActive
        });
    }
    setIsFormOpen(false);
  };

  const handleDelete = async (id: string) => {
      const ok = await onConfirm('Excluir empresa', 'Tem certeza que deseja excluir esta empresa? Esta ação não pode ser desfeita.', 'Excluir', 'Cancelar');
      if (!ok) return;
      onDeleteCompany(id);
  };

  return (
    <div className="space-y-6">
      <header className="flex justify-between items-center mb-6">
        <div>
          <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            Minhas Empresas
          </h2>
          <p className="text-slate-500 text-sm">Centralize a gestão de suas unidades, filiais e marcas.</p>
        </div>
        <button 
          onClick={openAddModal}
          className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-lg flex items-center gap-2 font-medium transition-colors shadow-sm"
        >
          <Plus size={18} />
          Nova Unidade
        </button>
      </header>

      {/* Modal Form */}
      {isFormOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl overflow-hidden animate-fade-in flex flex-col max-h-[90vh]">
                <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                    <h3 className="font-bold text-slate-800 flex items-center gap-2">
                        {editingCompany ? <Edit size={18} /> : <Building2 size={18} />}
                        {editingCompany ? 'Editar Empresa' : 'Cadastrar Nova Unidade'}
                    </h3>
                    <button onClick={() => setIsFormOpen(false)} className="text-slate-400 hover:text-slate-600">
                        <X size={20} />
                    </button>
                </div>
                
                <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
                    <div>
                        <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Nome Fantasia <span className="text-red-500">*</span></label>
                        <input 
                            type="text" 
                            className="w-full p-2.5 border border-slate-300 rounded-lg focus:ring-red-500 focus:border-red-500"
                            placeholder="Ex: Burger King - Centro"
                            value={formData.name}
                            onChange={e => setFormData({...formData, name: e.target.value})}
                            required
                        />
                    </div>

                <div className="grid grid-cols-2 gap-4">
                    <div>
                        <label className="block text-xs font-bold text-slate-500 uppercase mb-1">CNPJ</label>
                            <input 
                                type="text" 
                                className="w-full p-2.5 border border-slate-300 rounded-lg focus:ring-red-500 focus:border-red-500"
                                placeholder="00.000.000/0000-00"
                                value={formData.cnpj}
                                onChange={e => setFormData({...formData, cnpj: e.target.value})}
                            />
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Telefone</label>
                            <input 
                                type="text" 
                                className="w-full p-2.5 border border-slate-300 rounded-lg focus:ring-red-500 focus:border-red-500"
                                placeholder="(11) 99999-9999"
                                value={formData.phone}
                                onChange={e => setFormData({...formData, phone: e.target.value})}
                            />
                        </div>
                    </div>

                    <div>
                        <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Endereço Completo</label>
                        <div className="relative">
                            <MapPin size={16} className="absolute left-3 top-3 text-slate-400" />
                            <input 
                                ref={autoCompleteRef}
                                type="text" 
                                className="w-full pl-9 p-2.5 border border-slate-300 rounded-lg focus:ring-red-500 focus:border-red-500"
                                placeholder="Digite para buscar no Google Maps..."
                                value={formData.address}
                                onChange={e => setFormData({...formData, address: e.target.value})}
                            />
                        </div>
                        <div className="mt-2 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={fillAddressFromGeolocation}
                            disabled={isGeoLoading}
                            className="px-3 py-2 text-xs font-bold rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-2"
                          >
                            <LocateFixed size={14} />
                            {isGeoLoading ? 'Localizando...' : 'Usar minha localização'}
                          </button>
                          {geoError && <span className="text-xs text-red-600">{geoError}</span>}
                        </div>
                    </div>

                    <div className="pt-2 grid grid-cols-1 gap-3">
                    </div>
                    {editingCompany && (
                      <div className="border-t border-slate-200 pt-4">
                        <button
                          type="button"
                          onClick={() => setShowIFoodOps(!showIFoodOps)}
                          className="w-full flex items-center justify-between bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100"
                        >
                          <span className="flex items-center gap-2">
                            <IntegrationIcon
                              provider="IFOOD"
                              active={!!((((ifoodOriginal?.credentials as IFoodCredentials | undefined)?.merchantId) || '').trim())}
                            />
                            iFood
                          </span>
                          <ChevronDown size={16} className={`transition-transform ${showIFoodOps ? 'rotate-180' : ''}`} />
                        </button>

                        {showIFoodOps && (() => {
                          const merchantId = (((ifoodOriginal?.credentials as IFoodCredentials | undefined)?.merchantId) || '').trim();
                          const enabled = !!ifoodOriginal?.isEnabled;
                          const configured = enabled && !!merchantId;
                          const status = (ifoodOriginal?.status || 'DISCONNECTED') as string;

                          return (
                            <div className="mt-3 space-y-4 bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
                              <div className="flex items-start justify-between gap-3 flex-wrap">
                                <div>
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-sm font-bold text-slate-800">Operação iFood</span>
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                        status === 'CONNECTED' ? 'bg-green-50 text-green-700 border-green-200' :
                                        status === 'ERROR' ? 'bg-red-50 text-red-700 border-red-200' :
                                        status === 'PENDING' ? 'bg-yellow-50 text-yellow-800 border-yellow-200' :
                                        'bg-slate-50 text-slate-600 border-slate-200'
                                      }`}
                                    >
                                      {status}
                                    </span>
                                  </div>
                                  {!configured && (
                                    <p className="text-xs text-slate-500 mt-1">
                                      Configure o Merchant ID em Configurações para liberar os controles iFood.
                                    </p>
                                  )}
                                </div>
                              </div>

                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                <label className={`flex items-center gap-3 cursor-pointer p-3 border border-slate-200 rounded-lg hover:bg-slate-50 ${!configured ? 'opacity-60' : ''}`}>
                                  <div className="relative">
                                    <input
                                      type="checkbox"
                                      className="sr-only"
                                      checked={formData.autoAcceptIFood}
                                      onChange={(e) => setFormData(prev => ({ ...prev, autoAcceptIFood: e.target.checked }))}
                                      disabled={!configured}
                                    />
                                    {formData.autoAcceptIFood ? (
                                      <ToggleRight className="text-green-500" size={32} />
                                    ) : (
                                      <ToggleLeft className="text-slate-400" size={32} />
                                    )}
                                  </div>
                                  <div>
                                    <span className="block font-medium text-slate-800">Auto-aceitar iFood</span>
                                    <span className="text-xs text-slate-500">Ao receber, muda de PENDING para PREPARING.</span>
                                  </div>
                                </label>

                                <label className={`flex items-center gap-3 cursor-pointer p-3 border border-slate-200 rounded-lg hover:bg-slate-50 ${!configured ? 'opacity-60' : ''}`}>
                                  <div className="relative">
                                    <input
                                      type="checkbox"
                                      className="sr-only"
                                      checked={formData.autoOpen}
                                      onChange={(e) => setFormData(prev => ({ ...prev, autoOpen: e.target.checked }))}
                                      disabled={!configured}
                                    />
                                    {formData.autoOpen ? (
                                      <ToggleRight className="text-green-500" size={32} />
                                    ) : (
                                      <ToggleLeft className="text-slate-400" size={32} />
                                    )}
                                  </div>
                                  <div>
                                    <span className="block font-medium text-slate-800">Abrir automaticamente</span>
                                    <span className="text-xs text-slate-500">Usar os horários configurados para abrir/fechar.</span>
                                  </div>
                                </label>
                              </div>

                              <div className="border-t border-slate-200 pt-4">
                                <button
                                  type="button"
                                  onClick={() => setShowSchedule(!showSchedule)}
                                  className="w-full flex items-center justify-between bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100"
                                  disabled={!configured || !formData.autoOpen}
                                >
                                  <span className="flex items-center gap-2">
                                    <Clock size={16} className="text-slate-500" />
                                    Horários de Funcionamento (iFood)
                                  </span>
                                  <ChevronDown size={16} className={`transition-transform ${showSchedule ? 'rotate-180' : ''}`} />
                                </button>

                                {configured && formData.autoOpen && showSchedule && (
                                  <div className="mt-3 space-y-4 bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
                                    <div className="grid grid-cols-1 gap-3 overflow-x-auto">
                                      {openingShifts.map((shift, idx) => (
                                        <div key={idx} className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2 min-w-[480px]">
                                          <div className="flex items-center justify-between gap-2 flex-wrap">
                                            <select
                                              value={shift.dayOfWeek}
                                              onChange={e => updateShift(idx, { dayOfWeek: e.target.value as DayOfWeek })}
                                              className="flex-1 p-2 text-sm border rounded"
                                            >
                                              {dayOptions.map(d => (
                                                <option key={d.id} value={d.id}>{d.label}</option>
                                              ))}
                                            </select>
                                            <button
                                              type="button"
                                              onClick={() => removeShift(idx)}
                                              className="text-red-500 hover:text-red-700 text-xs font-semibold"
                                            >
                                              Remover
                                            </button>
                                          </div>
                                          <div className="grid grid-cols-2 gap-2">
                                            <div className="flex flex-col">
                                              <label className="text-[11px] text-slate-500 font-semibold">Abre</label>
                                              <input
                                                type="time"
                                                value={shift.start.slice(0,5)}
                                                onChange={e => updateShift(idx, { start: `${e.target.value}:00` })}
                                                className="p-2 text-sm border rounded"
                                              />
                                            </div>
                                            <div className="flex flex-col">
                                              <label className="text-[11px] text-slate-500 font-semibold">Fecha</label>
                                              <input
                                                type="time"
                                                value={shift.end || '17:00'}
                                                onChange={e => updateShift(idx, { end: e.target.value })}
                                                className="p-2 text-sm border rounded"
                                              />
                                            </div>
                                          </div>
                                          <p className="text-[11px] text-slate-500">Duração: {shift.duration} min</p>
                                        </div>
                                      ))}
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={addShift}
                                        className="px-3 py-2 text-sm font-semibold text-slate-600 border border-dashed border-slate-300 rounded hover:bg-slate-50 flex items-center gap-2"
                                      >
                                        <Plus size={14} /> Adicionar turno
                                      </button>
                                      <div className="flex items-start gap-2 text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-2">
                                        <Info size={14} className="mt-0.5 text-slate-400" />
                                        <span>Horários enviados definem abertura automática; dias sem turno permanecem fechados.</span>
                                      </div>
                                    </div>
                                  </div>
                                )}
                              </div>

                              <div className="border-t border-slate-200 pt-4 space-y-2">
                                <div className="flex items-center justify-between">
                                  <div className="flex items-center gap-2">
                                    <Pause size={16} className="text-slate-500" />
                                    <span className="text-sm font-semibold text-slate-800">Pausa / Fechar agora (iFood)</span>
                                  </div>
                                  <span className="text-xs text-slate-500">
                                    <span title={statusMessage || undefined}>
                                      Status: {isStatusLoading ? '...' : statusLabel}
                                    </span>
                                  </span>
                                </div>
                                <div className="grid grid-cols-3 gap-2">
                                  <input
                                    type="number"
                                    min={15}
                                    step={15}
                                    value={pauseMinutes}
                                    onChange={(e) => setPauseMinutes(parseInt(e.target.value, 10) || 15)}
                                    className="p-2 text-sm border rounded col-span-1"
                                    placeholder="Minutos"
                                    disabled={!configured}
                                  />
                                  <input
                                    type="text"
                                    value={pauseReason}
                                    onChange={(e) => setPauseReason(e.target.value)}
                                    className="p-2 text-sm border rounded col-span-2"
                                    placeholder="Motivo"
                                    disabled={!configured}
                                  />
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={!configured}
                                    onClick={async () => {
                                      if (!editingCompany) return;
                                      const start = toLocalISOString(new Date());
                                      const end = toLocalISOString(new Date(Date.now() + pauseMinutes * 60000));
                                      try {
                                        const resp = merchantId
                                          ? await createMerchantInterruption(merchantId, { start, end, reason: pauseReason })
                                          : await createInterruption(editingCompany.id, { start, end, reason: pauseReason });
                                        setCurrentInterruption((resp as any).interruption || (resp as any));
                                        await loadStatus(editingCompany.id, merchantId || undefined);
                                      } catch (e) {
                                        onNotify('error', 'Falha ao pausar loja. Verifique a conexão e tente novamente.', 'Erro');
                                      }
                                    }}
                                    className="px-4 py-2 bg-red-600 text-white rounded-lg text-sm font-semibold hover:bg-red-700 flex items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
                                  >
                                    <Pause size={14} /> Pausar agora
                                  </button>
                                  {currentInterruption && (
                                    <button
                                      type="button"
                                      disabled={!configured}
                                      onClick={async () => {
                                        if (!editingCompany || !currentInterruption?.id) return;
                                        try {
                                          if (merchantId) {
                                            await deleteMerchantInterruption(merchantId, currentInterruption.id);
                                          } else {
                                            await deleteInterruption(editingCompany.id, currentInterruption.id);
                                          }
                                          setCurrentInterruption(null);
                                          await loadStatus(editingCompany.id, merchantId || undefined);
                                        } catch (e) {
                                          onNotify('error', 'Falha ao reabrir loja. Verifique a conexão e tente novamente.', 'Erro');
                                        }
                                      }}
                                      className="px-4 py-2 bg-green-600 text-white rounded-lg text-sm font-semibold hover:bg-green-700 flex items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
                                    >
                                      <Play size={14} /> Reabrir agora
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    )}

                    <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
                        <button 
                            type="button" 
                            onClick={() => setIsFormOpen(false)}
                            className="px-4 py-2 text-slate-600 hover:bg-slate-50 rounded-lg font-medium"
                        >
                            Cancelar
                        </button>
                        <button 
                            type="submit" 
                            className="px-6 py-2 bg-slate-800 text-white rounded-lg hover:bg-slate-900 shadow-sm font-medium flex items-center gap-2"
                        >
                            {editingCompany ? <CheckCircle size={18} /> : <Plus size={18} />}
                            {editingCompany ? 'Salvar Alterações' : 'Criar Empresa'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
      )}

      {/* Company Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {companies.map(company => {
            const isSelected = company.id === selectedCompanyId;
            const connectedIntegrations = company.integrations.filter(i => i.status === 'CONNECTED');
            
            return (
                <div 
                    key={company.id} 
                    className={`
                        relative bg-white rounded-xl border transition-all duration-300 group flex flex-col justify-between
                        ${isSelected 
                            ? 'border-red-500 shadow-lg ring-1 ring-red-100' 
                            : 'border-slate-200 hover:border-red-300 hover:shadow-md'}
                        ${!company.isActive ? 'opacity-70 grayscale-[0.5]' : ''}
                    `}
                >
                    <div className="p-6">
                        {/* Header */}
                        <div className="flex justify-between items-start mb-4">
                    <div className="flex items-center gap-3">
                        <div className={`w-12 h-12 rounded-xl flex items-center justify-center text-xl font-bold border ${isSelected ? 'bg-red-50 text-red-600 border-red-100' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
                            {company.name.charAt(0).toUpperCase()}
                        </div>
                        <div>
                            <h3 className="font-bold text-lg text-slate-800 leading-tight line-clamp-1" title={company.name}>
                                {company.name}
                            </h3>
                            <div className="flex items-center gap-2 mt-1">
                                <div className={`w-2 h-2 rounded-full ${company.isActive ? 'bg-green-500' : 'bg-slate-400'}`}></div>
                                <span className="text-xs text-slate-500 font-medium">{company.isActive ? 'Operação Ativa' : 'Desativada'}</span>
                                {isInterruptionActive(company.currentInterruption || undefined) && (
                                  <span className="text-[10px] text-red-600 font-bold bg-red-50 px-2 py-0.5 rounded-full">Pausada</span>
                                )}
                            </div>
                        </div>
                    </div>
                            <div className="flex gap-1">
                                <button 
                                    onClick={() => openEditModal(company)}
                                    className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded transition-colors"
                                    title="Editar Dados"
                                >
                                    <Edit size={16} />
                                </button>
                                {!isSelected && (
                                    <button 
                                        onClick={() => handleDelete(company.id)}
                                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors"
                                        title="Excluir Empresa"
                                    >
                                        <Trash2 size={16} />
                                    </button>
                                )}
                            </div>
                        </div>
                        
                        {/* Details */}
                        <div className="space-y-2 mb-6">
                            {company.address && (
                                <p className="text-xs text-slate-500 flex items-start gap-2">
                                    <MapPin size={14} className="shrink-0 mt-0.5" />
                                    <span className="line-clamp-2">{company.address}</span>
                                </p>
                            )}
                            <div className="flex items-center gap-4">
                                {company.cnpj && (
                                    <p className="text-xs text-slate-500 flex items-center gap-2">
                                        <FileText size={14} />
                                        <span>{company.cnpj}</span>
                                    </p>
                                )}
                                {company.phone && (
                                    <p className="text-xs text-slate-500 flex items-center gap-2">
                                        <Phone size={14} />
                                        <span>{company.phone}</span>
                                    </p>
                                )}
                            </div>
                        </div>

                        {/* Integrations Bar */}
                        <div className="flex items-center gap-2 mb-2 min-h-[32px] flex-wrap">
                            {connectedIntegrations.length > 0 ? (
                                connectedIntegrations.map(int => (
                                    <span 
                                      key={int.provider}
                                      className="px-3 py-1 bg-green-50 text-green-700 text-xs font-semibold rounded-full border border-green-200 shadow-sm flex items-center gap-1"
                                    >
                                      <span className="w-2 h-2 rounded-full bg-green-500"></span>
                                      {int.provider}
                                    </span>
                                ))
                            ) : (
                                <span className="text-xs text-slate-400 italic">Nenhum canal conectado</span>
                            )}
                        </div>
                    </div>

                    {/* Footer Actions */}
                    <div className="p-4 border-t border-slate-100 bg-slate-50/50 rounded-b-xl flex gap-3">
                         {!isSelected ? (
                            <button 
                                onClick={() => onSelectCompany(company.id)}
                                className="flex-1 bg-white border border-slate-300 text-slate-700 py-2 rounded-lg text-sm font-bold hover:bg-slate-800 hover:text-white hover:border-slate-800 transition-all shadow-sm flex items-center justify-center gap-2"
                            >
                                <ExternalLink size={16} />
                                Gerenciar Loja
                            </button>
                         ) : (
                             <button 
                                 className="flex-1 bg-green-50 border border-green-200 text-green-700 py-2 rounded-lg text-sm font-bold cursor-default flex items-center justify-center gap-2 shadow-sm"
                                 disabled
                             >
                                 <CheckCircle size={16} />
                                 Selecionada
                             </button>
                         )}
                    </div>
                </div>
            );
        })}
      </div>
    </div>
  );
};

export default CompanyManagement;
