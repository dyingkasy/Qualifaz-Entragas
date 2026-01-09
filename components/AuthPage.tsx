import React, { useState } from 'react';
import { Mail, Lock, Building2, User, ArrowRight, AlertCircle, ChefHat, TrendingUp, ShieldCheck } from 'lucide-react';

interface AuthPageProps {
  onLogin: (user: { name: string; email: string; companyName?: string; isRegistering: boolean }) => Promise<{ success: boolean; message?: string }>;
}

const AuthPage: React.FC<AuthPageProps> = ({ onLogin }) => {
  const [activeTab, setActiveTab] = useState<'LOGIN' | 'REGISTER'>('LOGIN');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [companyName, setCompanyName] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!email || !password) {
      setError('Preencha todos os campos obrigatórios.');
      return;
    }
    if (activeTab === 'REGISTER' && (!name || !companyName)) {
      setError('Preencha todos os campos para cadastro.');
      return;
    }

    setIsLoading(true);
    try {
      const result = await onLogin({
        name: name || email.split('@')[0],
        email,
        companyName: activeTab === 'REGISTER' ? companyName : undefined,
        isRegistering: activeTab === 'REGISTER'
      });
      if (!result.success) {
        setError(result.message || 'Não foi possível autenticar. Verifique as credenciais.');
      }
    } catch (err) {
      console.error('Auth error', err);
      setError('Erro ao autenticar. Tente novamente.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-white flex w-full overflow-hidden font-sans">
      <div className="hidden lg:flex w-1/2 bg-slate-900 relative flex-col justify-between p-12 overflow-hidden">
        <div className="absolute top-0 right-0 w-[600px] h-[600px] bg-red-600 rounded-full blur-[120px] opacity-10 translate-x-1/2 -translate-y-1/2 pointer-events-none"></div>
        <div className="absolute bottom-0 left-0 w-[500px] h-[500px] bg-blue-600 rounded-full blur-[100px] opacity-10 -translate-x-1/2 translate-y-1/2 pointer-events-none"></div>

        <div className="relative z-10">
          <div className="flex items-center gap-3 mb-8">
            <div className="w-10 h-10 bg-red-600 rounded-xl flex items-center justify-center shadow-lg shadow-red-900/50">
              <span className="font-bold text-xl text-white">D</span>
            </div>
            <span className="text-2xl font-bold text-white tracking-tight">DeliveryHub</span>
          </div>

          <div className="space-y-6 max-w-lg mt-20">
            <h1 className="text-5xl font-bold text-white leading-tight">
              Gestão inteligente para o seu delivery.
            </h1>
            <p className="text-slate-400 text-lg leading-relaxed">
              Centralize iFood, Keeta e cardápio próprio em um único painel.
              Use Inteligência Artificial para otimizar sua cozinha e aumentar seus lucros.
            </p>
          </div>
        </div>

        <div className="relative z-10 grid grid-cols-2 gap-6 mt-12">
          <div className="bg-white/5 backdrop-blur-sm border border-white/10 p-4 rounded-xl">
            <ChefHat className="text-red-500 mb-2" size={24} />
            <h3 className="text-white font-semibold">KDS Integrado</h3>
            <p className="text-slate-400 text-sm">Fila única para cozinha.</p>
          </div>
          <div className="bg-white/5 backdrop-blur-sm border border-white/10 p-4 rounded-xl">
            <TrendingUp className="text-green-500 mb-2" size={24} />
            <h3 className="text-white font-semibold">Análise via IA</h3>
            <p className="text-slate-400 text-sm">Insights financeiros.</p>
          </div>
        </div>

        <div className="relative z-10 text-slate-500 text-sm mt-auto">
          &copy; 2025 DeliveryHub AI Inc.
        </div>
      </div>

      <div className="w-full lg:w-1/2 flex items-center justify-center p-6 bg-slate-50">
        <div className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-slate-100 p-8 md:p-10">
          <div className="lg:hidden flex justify-center mb-8">
            <div className="w-12 h-12 bg-red-600 rounded-xl flex items-center justify-center shadow-lg">
              <span className="font-bold text-2xl text-white">D</span>
            </div>
          </div>

          <div className="text-center mb-8">
            <h2 className="text-2xl font-bold text-slate-900">Bem-vindo ao Hub</h2>
            <p className="text-slate-600 mt-2">Acesse sua central de controle.</p>
          </div>

          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl mb-8">
            <button
              onClick={() => { setActiveTab('LOGIN'); setError(''); }}
              className={`py-2.5 text-sm font-semibold rounded-lg transition-all duration-200 ${
                activeTab === 'LOGIN'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              Entrar
            </button>
            <button
              onClick={() => { setActiveTab('REGISTER'); setError(''); }}
              className={`py-2.5 text-sm font-semibold rounded-lg transition-all duration-200 ${
                activeTab === 'REGISTER'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              Criar Conta
            </button>
          </div>

          {error && (
            <div className="mb-6 p-4 bg-red-50 border-l-4 border-red-500 text-red-700 rounded-r-lg text-sm flex items-start gap-3 animate-fade-in">
              <AlertCircle size={18} className="shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            {activeTab === 'REGISTER' && (
              <div className="space-y-5 animate-fade-in">
                <div>
                  <label className="block text-sm font-bold text-slate-900 mb-1.5">Nome Completo</label>
                  <div className="relative group">
                    <User className="absolute left-3 top-3 text-slate-500 group-focus-within:text-red-600 transition-colors" size={18} />
                    <input
                      type="text"
                      className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:bg-white focus:ring-2 focus:ring-red-100 focus:border-red-500 outline-none transition-all font-medium"
                      placeholder="Seu nome"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-bold text-slate-900 mb-1.5">Nome da Empresa</label>
                  <div className="relative group">
                    <Building2 className="absolute left-3 top-3 text-slate-500 group-focus-within:text-red-600 transition-colors" size={18} />
                    <input
                      type="text"
                      className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:bg-white focus:ring-2 focus:ring-red-100 focus:border-red-500 outline-none transition-all font-medium"
                      placeholder="Ex: Burger King"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                    />
                  </div>
                </div>
              </div>
            )}

            <div>
              <label className="block text-sm font-bold text-slate-900 mb-1.5">E-mail Corporativo</label>
              <div className="relative group">
                <Mail className="absolute left-3 top-3 text-slate-500 group-focus-within:text-red-600 transition-colors" size={18} />
                <input
                  type="email"
                  className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:bg-white focus:ring-2 focus:ring-red-100 focus:border-red-500 outline-none transition-all font-medium"
                  placeholder="seu@email.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            </div>

            <div>
              <div className="flex justify-between items-center mb-1.5">
                <label className="block text-sm font-bold text-slate-900">Senha</label>
                {activeTab === 'LOGIN' && (
                  <a href="#" className="text-xs font-bold text-red-600 hover:text-red-700">Esqueceu?</a>
                )}
              </div>
              <div className="relative group">
                <Lock className="absolute left-3 top-3 text-slate-500 group-focus-within:text-red-600 transition-colors" size={18} />
                <input
                  type="password"
                  className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:bg-white focus:ring-2 focus:ring-red-100 focus:border-red-500 outline-none transition-all font-medium"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full bg-slate-900 hover:bg-black text-white font-bold py-3 rounded-xl shadow-lg shadow-slate-200 transition-all transform active:scale-[0.98] flex items-center justify-center gap-2 mt-4 disabled:opacity-70 disabled:cursor-not-allowed"
            >
              {isLoading ? (
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
              ) : (
                <>
                  {activeTab === 'REGISTER' ? 'Começar Gratuitamente' : 'Acessar Painel'}
                  <ArrowRight size={18} />
                </>
              )}
            </button>
          </form>

          <div className="mt-8 pt-6 border-t border-slate-100 flex items-center justify-center gap-4 text-slate-400 text-xs">
            <span className="flex items-center gap-1"><ShieldCheck size={14}/> Dados Criptografados</span>
            <span>•</span>
            <span>Suporte 24/7</span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AuthPage;
