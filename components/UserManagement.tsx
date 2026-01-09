
import React, { useState } from 'react';
import { User, UserRole, ViewName } from '../types';
import { Users, UserPlus, Trash2, Shield, Lock, Mail, User as UserIcon, AlertCircle, LayoutDashboard, ShoppingBag, ChefHat, Bike, DollarSign, AlertCircle as AlertIcon, Building, Settings, CheckCircle, Plug, Columns3, MessageSquare } from 'lucide-react';

interface UserManagementProps {
  users: User[];
  currentUser: User;
  companies: { id: string; name: string }[];
  onAddUser: (user: Omit<User, 'id' | 'createdAt'>) => void;
  onUpdateUser: (user: User) => void;
  onDeleteUser: (userId: string) => void;
}

const MODULES_LIST: { id: ViewName; label: string; icon: React.ReactNode }[] = [
    { id: 'DASHBOARD', label: 'Visão Geral', icon: <LayoutDashboard size={16} /> },
    { id: 'ORDERS', label: 'Pedidos', icon: <ShoppingBag size={16} /> },
    { id: 'KITCHEN', label: 'Cozinha (KDS)', icon: <ChefHat size={16} /> },
    { id: 'EXPEDITION', label: 'Expedição', icon: <Bike size={16} /> },
    { id: 'FINISHED', label: 'Finalizados', icon: <CheckCircle size={16} /> },
    { id: 'KANBAN', label: 'Kanban', icon: <Columns3 size={16} /> },
    { id: 'FINANCE', label: 'Financeiro', icon: <DollarSign size={16} /> },
    { id: 'QUALITY', label: 'Qualidade', icon: <AlertIcon size={16} /> },
    { id: 'NEGOTIATIONS', label: 'Negociacoes', icon: <MessageSquare size={16} /> },
    { id: 'USERS', label: 'Gestão Usuários', icon: <Users size={16} /> },
    { id: 'COMPANIES', label: 'Gestão Empresas', icon: <Building size={16} /> },
    { id: 'SETTINGS', label: 'Configurações', icon: <Settings size={16} /> },
    { id: 'API_EXTERNA', label: 'API-EXTERNA', icon: <Plug size={16} /> },
];

const DEFAULT_PERMISSIONS: ViewName[] = ['DASHBOARD', 'ORDERS', 'KITCHEN', 'EXPEDITION', 'FINISHED'];

const UserManagement: React.FC<UserManagementProps> = ({ users, currentUser, companies, onAddUser, onUpdateUser, onDeleteUser }) => {
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  
  // Form State
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [role, setRole] = useState<UserRole>('STAFF');
  const [selectedPermissions, setSelectedPermissions] = useState<ViewName[]>(DEFAULT_PERMISSIONS);
  const [selectedCompanies, setSelectedCompanies] = useState<string[]>([]);
  const [error, setError] = useState('');

  const togglePermission = (moduleId: ViewName) => {
    setSelectedPermissions(prev => 
      prev.includes(moduleId) 
        ? prev.filter(id => id !== moduleId)
        : [...prev, moduleId]
    );
  };

  const handleSelectAll = () => {
    if (selectedPermissions.length === MODULES_LIST.length) {
        setSelectedPermissions([]);
    } else {
        setSelectedPermissions(MODULES_LIST.map(m => m.id));
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (selectedCompanies.length === 0) {
      setError('Selecione ao menos uma empresa.');
      return;
    }

    if (!editingUser && password !== confirmPassword) {
      setError('As senhas não coincidem.');
      return;
    }

    if (!editingUser && password.length < 6) {
      setError('A senha deve ter pelo menos 6 caracteres.');
      return;
    }

    // Check if email already exists on creation
    if (!editingUser && users.some(u => u.email.toLowerCase() === email.toLowerCase())) {
        setError('Este e-mail já está cadastrado nesta empresa.');
        return;
    }

    const baseUser = {
      name,
      email,
      role,
      permissions: selectedPermissions,
      allowedCompanies: selectedCompanies,
      companyId: selectedCompanies[0]
    };

    if (editingUser) {
      onUpdateUser({
        ...editingUser,
        ...baseUser
      });
    } else {
      onAddUser({
        ...baseUser,
        password 
      } as any);
    }

    // Reset Form
    setName('');
    setEmail('');
    setPassword('');
    setConfirmPassword('');
    setRole('STAFF');
    setSelectedPermissions(DEFAULT_PERMISSIONS);
    setSelectedCompanies([]);
    setEditingUser(null);
    setIsFormOpen(false);
  };

  return (
    <div className="space-y-6">
      <header className="flex justify-between items-center mb-6">
        <div>
          <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            Gestão de Usuários
          </h2>
          <p className="text-slate-500 text-sm">Gerencie quem tem acesso ao painel da sua empresa.</p>
        </div>
        <button 
          onClick={() => {
            setEditingUser(null);
            setName('');
            setEmail('');
            setPassword('');
            setConfirmPassword('');
            setRole('STAFF');
            setSelectedPermissions(DEFAULT_PERMISSIONS);
            setSelectedCompanies(currentUser.allowedCompanies || [currentUser.companyId]);
            setIsFormOpen(!isFormOpen);
          }}
          className="bg-slate-800 hover:bg-slate-900 text-white px-4 py-2 rounded-lg flex items-center gap-2 font-medium transition-colors shadow-sm"
        >
          <UserPlus size={18} />
          Novo Usuário
        </button>
      </header>

      {/* Form Area */}
      {isFormOpen && (
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm animate-fade-in mb-6">
          <h3 className="font-bold text-slate-800 mb-4 flex items-center gap-2">
            {editingUser ? 'Editar Membro' : 'Cadastrar Novo Membro'}
          </h3>
          
          {error && (
            <div className="mb-4 p-3 bg-red-50 border border-red-200 text-red-700 rounded text-sm flex items-center gap-2">
                <AlertCircle size={16} />
                {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="col-span-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">Nome Completo</label>
              <div className="relative">
                <UserIcon size={16} className="absolute left-3 top-2.5 text-slate-400" />
                <input 
                  type="text" 
                  value={name}
                  onChange={e => setName(e.target.value)}
                  className="w-full pl-9 p-2 border border-slate-300 rounded focus:ring-slate-500 focus:border-slate-500"
                  placeholder="Ex: Maria Souza"
                  required
                />
              </div>
            </div>

            <div className="col-span-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">E-mail de Acesso</label>
              <div className="relative">
                <Mail size={16} className="absolute left-3 top-2.5 text-slate-400" />
                <input 
                  type="email" 
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  className="w-full pl-9 p-2 border border-slate-300 rounded focus:ring-slate-500 focus:border-slate-500"
                  placeholder="usuario@empresa.com"
                  required
                />
              </div>
            </div>

            <div className="col-span-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">Senha</label>
              <div className="relative">
                <Lock size={16} className="absolute left-3 top-2.5 text-slate-400" />
                <input 
                  type="password" 
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  className="w-full pl-9 p-2 border border-slate-300 rounded focus:ring-slate-500 focus:border-slate-500"
                  placeholder="Mínimo 6 caracteres"
                  required={!editingUser}
                />
              </div>
            </div>

            <div className="col-span-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">Confirmar Senha</label>
              <div className="relative">
                <Lock size={16} className="absolute left-3 top-2.5 text-slate-400" />
                <input 
                  type="password" 
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                  className="w-full pl-9 p-2 border border-slate-300 rounded focus:ring-slate-500 focus:border-slate-500"
                  placeholder="Repita a senha"
                  required={!editingUser}
                />
              </div>
            </div>

            <div className="col-span-1 md:col-span-2">
              <label className="block text-sm font-medium text-slate-700 mb-1">Empresas com acesso</label>
              <div className="grid md:grid-cols-3 gap-2 max-h-40 overflow-y-auto p-2 border border-slate-200 rounded-lg bg-slate-50">
                {companies.map((c) => (
                  <label key={c.id} className="flex items-center gap-2 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      checked={selectedCompanies.includes(c.id)}
                      onChange={(e) => {
                        setSelectedCompanies((prev) => {
                          if (e.target.checked) return Array.from(new Set([...prev, c.id]));
                          return prev.filter((id) => id !== c.id);
                        });
                      }}
                    />
                    <span>{c.name}</span>
                  </label>
                ))}
              </div>
              <p className="text-xs text-slate-500 mt-1">A primeira selecionada sera a principal para login.</p>
            </div>

            <div className="col-span-1">
                <label className="block text-sm font-medium text-slate-700 mb-1">Nível de Acesso</label>
                <div className="flex gap-4 mt-2">
                    <label className="flex items-center gap-2 cursor-pointer">
                        <input 
                            type="radio" 
                            name="role" 
                            value="STAFF" 
                            checked={role === 'STAFF'}
                            onChange={() => setRole('STAFF')}
                            className="text-slate-900 focus:ring-slate-500"
                        />
                        <span className="text-sm text-slate-700">Staff (Operacional)</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                        <input 
                            type="radio" 
                            name="role" 
                            value="ADMIN" 
                            checked={role === 'ADMIN'}
                            onChange={() => setRole('ADMIN')}
                            className="text-slate-900 focus:ring-slate-500"
                        />
                        <span className="text-sm text-slate-700 font-bold">Admin (Total)</span>
                    </label>
                </div>
            </div>

            {/* Checkbox de Permissões */}
            <div className="col-span-1 md:col-span-2 mt-2">
                <div className="flex items-center justify-between mb-2">
                    <label className="block text-sm font-medium text-slate-700">Permissões de Módulo</label>
                    <button 
                        type="button" 
                        onClick={handleSelectAll}
                        className="text-xs text-blue-600 hover:text-blue-800 font-medium"
                    >
                        {selectedPermissions.length === MODULES_LIST.length ? 'Desmarcar Todos' : 'Marcar Todos'}
                    </button>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                    {MODULES_LIST.map((module) => (
                        <label 
                            key={module.id} 
                            className={`
                                flex items-center gap-2 p-2 rounded border cursor-pointer transition-all
                                ${selectedPermissions.includes(module.id) 
                                    ? 'bg-blue-50 border-blue-200 text-blue-800' 
                                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'}
                            `}
                        >
                            <input 
                                type="checkbox"
                                checked={selectedPermissions.includes(module.id)}
                                onChange={() => togglePermission(module.id)}
                                className="w-4 h-4 text-blue-600 rounded border-gray-300 focus:ring-blue-500"
                            />
                            <div className="flex items-center gap-2">
                                {module.icon}
                                <span className="text-xs font-medium">{module.label}</span>
                            </div>
                        </label>
                    ))}
                </div>
            </div>

            <div className="md:col-span-2 flex justify-end gap-2 mt-4 pt-4 border-t border-slate-100">
              <button 
                type="button" 
                onClick={() => setIsFormOpen(false)}
                className="px-4 py-2 text-slate-600 hover:bg-slate-50 rounded"
              >
                Cancelar
              </button>
              <button 
                type="submit" 
                className="px-4 py-2 bg-slate-800 text-white rounded hover:bg-slate-900 shadow-sm"
              >
                Criar Usuário
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Users List */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
        <table className="w-full text-left">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="p-4 font-semibold text-slate-600 text-sm">Usuário</th>
              <th className="p-4 font-semibold text-slate-600 text-sm">Email</th>
              <th className="p-4 font-semibold text-slate-600 text-sm">Função</th>
              <th className="p-4 font-semibold text-slate-600 text-sm">Empresas</th>
              <th className="p-4 font-semibold text-slate-600 text-sm">Módulos</th>
              <th className="p-4 font-semibold text-slate-600 text-sm text-right">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {users.map(user => (
              <tr key={user.id} className="hover:bg-slate-50">
                <td className="p-4 flex items-center gap-3">
                   <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 font-bold text-xs border border-slate-200">
                       {user.name.charAt(0).toUpperCase()}
                   </div>
                   <div className="flex flex-col">
                        <span className="font-medium text-slate-800">{user.name}</span>
                        {user.id === currentUser.id && (
                        <span className="text-[10px] text-blue-600 font-bold">Você</span>
                        )}
                   </div>
                </td>
                <td className="p-4 text-slate-600 text-sm">{user.email}</td>
                <td className="p-4">
                  {user.role === 'ADMIN' ? (
                    <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-bold bg-slate-800 text-white">
                        <Shield size={10} /> ADMIN
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-600">
                        STAFF
                    </span>
                  )}
                </td>
                <td className="p-4">
                  <div className="flex flex-wrap gap-1">
                    {(user.allowedCompanies && user.allowedCompanies.length ? user.allowedCompanies : [user.companyId]).map((cid) => {
                      const company = companies.find((c) => c.id === cid);
                      return (
                        <span key={cid} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                          <Building size={12} /> {company?.name || cid}
                        </span>
                      );
                    })}
                  </div>
                </td>
                <td className="p-4">
                    <div className="flex -space-x-1">
                        {user.permissions?.slice(0, 5).map((perm, idx) => (
                             <div key={idx} className="w-6 h-6 rounded-full bg-slate-100 border border-white flex items-center justify-center text-[10px] text-slate-600" title={perm}>
                                {perm.charAt(0)}
                             </div>
                        ))}
                        {user.permissions?.length > 5 && (
                             <div className="w-6 h-6 rounded-full bg-slate-200 border border-white flex items-center justify-center text-[10px] text-slate-600">
                                +{user.permissions.length - 5}
                             </div>
                        )}
                    </div>
                </td>
                <td className="p-4 text-right">
                  <div className="flex items-center gap-3 justify-end">
                    <button
                      onClick={() => {
                        setEditingUser(user);
                        setIsFormOpen(true);
                        setName(user.name);
                        setEmail(user.email);
                        setRole(user.role);
                        setSelectedPermissions(user.permissions || []);
                        setSelectedCompanies(user.allowedCompanies && user.allowedCompanies.length ? user.allowedCompanies : [user.companyId]);
                        setPassword('');
                        setConfirmPassword('');
                      }}
                      className="text-slate-700 hover:text-slate-900 text-sm flex items-center gap-1"
                    >
                      <Settings size={14} />
                      Editar
                    </button>
                    {user.id !== currentUser.id ? (
                      <button 
                        onClick={() => onDeleteUser(user.id)}
                        className="text-red-600 hover:text-red-800 text-sm flex items-center gap-1"
                      >
                        <Trash2 size={14} />
                        Remover
                      </button>
                    ) : (
                      <span className="text-xs text-slate-400 italic">Seu usuário</span>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default UserManagement;
