
import React from 'react';
import { LayoutDashboard, ShoppingBag, ChefHat, Bike, DollarSign, AlertCircle, Menu, Settings, ChevronDown, Building2, Users, Building, CheckCircle, Plug, Columns3, MessageSquare } from 'lucide-react';
import { ViewName, Company, User } from '../types';

interface SidebarProps {
  currentView: ViewName;
  onChangeView: (view: ViewName) => void;
  isMobileOpen: boolean;
  setIsMobileOpen: (open: boolean) => void;
  companies: Company[];
  selectedCompanyId: string;
  onSelectCompany: (id: string) => void;
  currentUser: User | null;
  onLogout: () => void;
}

const Sidebar: React.FC<SidebarProps> = ({ 
  currentView, 
  onChangeView, 
  isMobileOpen, 
  setIsMobileOpen,
  companies,
  selectedCompanyId,
  onSelectCompany,
  currentUser,
  onLogout
}) => {
  const menuItems: { id: ViewName; label: string; icon: React.ReactNode; adminOnly?: boolean }[] = [
    { id: 'DASHBOARD', label: 'Visão Geral', icon: <LayoutDashboard size={20} /> },
    { id: 'ORDERS', label: 'Pedidos (Central)', icon: <ShoppingBag size={20} /> },
    { id: 'KITCHEN', label: 'Cozinha (KDS)', icon: <ChefHat size={20} /> },
    { id: 'EXPEDITION', label: 'Expedição', icon: <Bike size={20} /> },
    { id: 'FINISHED', label: 'Finalizados', icon: <CheckCircle size={20} /> },
    { id: 'KANBAN', label: 'Kanban', icon: <Columns3 size={20} /> },
    { id: 'FINANCE', label: 'Financeiro', icon: <DollarSign size={20} /> },
    { id: 'NEGOTIATIONS', label: 'Negociacoes', icon: <MessageSquare size={20} /> },
    { id: 'QUALITY', label: 'Qualidade', icon: <AlertCircle size={20} /> },
    // Apenas ADMIN vê este item ou quem tem permissão explícita
    { id: 'USERS', label: 'Usuários', icon: <Users size={20} />, adminOnly: true },
    { id: 'COMPANIES', label: 'Minhas Empresas', icon: <Building size={20} />, adminOnly: true },
  ];

  // Helper to check permission
  const hasPermission = (view: ViewName, adminOnly?: boolean) => {
    if (!currentUser) return false;
    // Se o usuário for ADMIN, ele vê tudo (ou podemos forçar checar permissions também, mas usualmente admin é master)
    // No entanto, para seguir o pedido de "checkboxes", vamos respeitar as permissions.
    // Mas itens 'adminOnly' exigem Role ADMIN E Permissão (ou apenas Role ADMIN se a permissão não estiver setada no array).
    
    // Simplificação: Se for ADMIN, tem acesso a tudo.
    if (currentUser.role === 'ADMIN') return true;

    // Se não for admin, mas o item for adminOnly, nega.
    if (adminOnly) return false;

    // Checa a lista de permissões
    return currentUser.permissions?.includes(view);
  };

  return (
    <>
      {/* Mobile Overlay */}
      {isMobileOpen && (
        <div 
          className="fixed inset-0 bg-black bg-opacity-50 z-20 md:hidden"
          onClick={() => setIsMobileOpen(false)}
        />
      )}

      <aside className={`
        fixed inset-y-0 left-0 z-30 w-64 relative text-white transform transition-transform duration-200 ease-in-out flex flex-col
        ${isMobileOpen ? 'translate-x-0' : '-translate-x-full'}
        md:relative md:translate-x-0
      `}>
        <div className="absolute inset-0 bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950" />
        <div className="absolute inset-0 opacity-[0.35] bg-[radial-gradient(circle_at_top,_rgba(255,255,255,0.06),_transparent_45%)]" />

        {/* Brand Area */}
        <div className="relative p-6 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-gradient-to-br from-red-500 to-rose-600 rounded-xl flex items-center justify-center shadow-lg shadow-red-900/40 ring-1 ring-white/10">
              <span className="font-bold text-xl">D</span>
            </div>
            <div className="leading-tight">
              <span className="font-bold text-xl tracking-tight">DeliveryHub</span>
              <div className="text-[11px] uppercase tracking-[0.2em] text-slate-400">Ops Suite</div>
            </div>
          </div>
          <button onClick={() => setIsMobileOpen(false)} className="md:hidden text-slate-300 hover:text-white">
            <Menu size={20} />
          </button>
        </div>

        {/* Company Switcher */}
        <div className="relative px-4 py-4">
            <label className="text-[11px] text-slate-400 uppercase font-bold ml-1 mb-2 block tracking-[0.18em]">Empresa / Unidade</label>
            <div className="relative">
                <select 
                    value={selectedCompanyId}
                    onChange={(e) => onSelectCompany(e.target.value)}
                    className="w-full appearance-none bg-slate-900/60 border border-white/10 text-white py-2.5 pl-9 pr-8 rounded-xl focus:outline-none focus:ring-1 focus:ring-red-500/60 cursor-pointer shadow-inner"
                >
                    {companies.map(c => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                </select>
                <Building2 size={16} className="absolute left-3 top-3.5 text-slate-400" />
                <ChevronDown size={16} className="absolute right-3 top-3.5 text-slate-400 pointer-events-none" />
            </div>
        </div>

        {/* Navigation */}
        <nav className="relative p-4 space-y-2 flex-1 overflow-y-auto">
          <div className="px-2 text-[11px] uppercase tracking-[0.18em] text-slate-500 font-bold">Principal</div>
          {menuItems.map((item) => {
            if (!hasPermission(item.id, item.adminOnly)) return null;
            const isActive = currentView === item.id;

            return (
              <button
                key={item.id}
                onClick={() => {
                  onChangeView(item.id);
                  setIsMobileOpen(false);
                }}
                className={`
                  group relative w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all
                  ${isActive 
                    ? 'bg-white/10 text-white shadow-[0_8px_24px_-12px_rgba(0,0,0,0.8)] border border-white/10' 
                    : 'text-slate-400 hover:bg-white/5 hover:text-white'}
                `}
              >
                <span className={`absolute left-0 top-2 bottom-2 w-[3px] rounded-full ${isActive ? 'bg-red-500' : 'bg-transparent'}`} />
                <span className={`transition-colors ${isActive ? 'text-red-400' : 'text-slate-500 group-hover:text-slate-200'}`}>
                  {item.icon}
                </span>
                <span className="font-semibold tracking-tight">{item.label}</span>
              </button>
            );
          })}
          
          {/* Divider */}
          <div className="h-px bg-white/10 my-4" />

          {hasPermission('SETTINGS') && (
            <>
            <div className="px-2 text-[11px] uppercase tracking-[0.18em] text-slate-500 font-bold">Utilitarios</div>
            <button
              onClick={() => {
                onChangeView('SETTINGS');
                setIsMobileOpen(false);
              }}
              className={`
                group relative w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all
                ${currentView === 'SETTINGS'
                  ? 'bg-white/10 text-white shadow-[0_8px_24px_-12px_rgba(0,0,0,0.8)] border border-white/10' 
                  : 'text-slate-400 hover:bg-white/5 hover:text-white'}
              `}
            >
              <span className={`absolute left-0 top-2 bottom-2 w-[3px] rounded-full ${currentView === 'SETTINGS' ? 'bg-red-500' : 'bg-transparent'}`} />
              <Settings size={20} />
              <span className="font-semibold tracking-tight">Configurações</span>
            </button>
            </>
          )}

          {hasPermission('API_EXTERNA') && (
            <button
              onClick={() => {
                onChangeView('API_EXTERNA');
                setIsMobileOpen(false);
              }}
              className={`
                group relative w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all
                ${currentView === 'API_EXTERNA'
                  ? 'bg-white/10 text-white shadow-[0_8px_24px_-12px_rgba(0,0,0,0.8)] border border-white/10' 
                  : 'text-slate-400 hover:bg-white/5 hover:text-white'}
              `}
            >
              <span className={`absolute left-0 top-2 bottom-2 w-[3px] rounded-full ${currentView === 'API_EXTERNA' ? 'bg-red-500' : 'bg-transparent'}`} />
              <Plug size={20} />
              <span className="font-semibold tracking-tight">API-EXTERNA</span>
            </button>
          )}

        </nav>

        {/* Footer Status */}
        <div className="relative p-4 border-t border-white/10">
          <div className="flex items-center gap-3 px-4 py-2">
            <div className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-xs font-bold text-white border border-white/10">
               {currentUser?.name ? currentUser.name.charAt(0).toUpperCase() : '?'}
            </div>
            <div className="flex flex-col overflow-hidden">
                 <span className="text-sm text-white font-medium truncate">{currentUser?.name}</span>
                 <span className="text-[10px] text-slate-400 truncate">{currentUser?.email}</span>
            </div>
          </div>
          <button
            onClick={() => { onLogout(); setIsMobileOpen(false); }}
            className="mt-3 w-full text-sm font-semibold text-red-200 bg-red-900/30 hover:bg-red-800/50 border border-red-700/60 rounded-lg py-2 transition-colors"
          >
            Sair
          </button>
        </div>
      </aside>
    </>
  );
};

export default Sidebar;
