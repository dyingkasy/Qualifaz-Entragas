
import React, { useState } from 'react';
import { QualityIssue, IssueType, DeliveryChannel, Order } from '../types';
import { AlertCircle, Plus, CheckCircle, Trash2, TrendingDown, DollarSign, Filter, PieChart as PieIcon } from 'lucide-react';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip as RechartsTooltip, Legend, BarChart, Bar, XAxis, YAxis, CartesianGrid } from 'recharts';

interface QualityModuleProps {
  issues: QualityIssue[];
  orders: Order[]; // To link issues to existing orders
  onAddIssue: (issue: Omit<QualityIssue, 'id' | 'reportedAt' | 'companyId'>) => void;
  onResolveIssue: (id: string) => void;
  onDeleteIssue: (id: string) => void;
}

const QualityModule: React.FC<QualityModuleProps> = ({ issues, orders, onAddIssue, onResolveIssue, onDeleteIssue }) => {
  const [showForm, setShowForm] = useState(false);
  
  // Form State
  const [formData, setFormData] = useState({
    type: IssueType.WRONG_ITEM,
    channel: DeliveryChannel.IFOOD,
    description: '',
    cost: '',
    orderDisplayId: ''
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onAddIssue({
      type: formData.type,
      channel: formData.channel,
      description: formData.description,
      cost: parseFloat(formData.cost) || 0,
      status: 'OPEN',
      orderDisplayId: formData.orderDisplayId || undefined
    });
    setFormData({
      type: IssueType.WRONG_ITEM,
      channel: DeliveryChannel.IFOOD,
      description: '',
      cost: '',
      orderDisplayId: ''
    });
    setShowForm(false);
  };

  // Metrics
  const totalLoss = issues.reduce((acc, i) => acc + i.cost, 0);
  const openIssues = issues.filter(i => i.status === 'OPEN').length;
  
  // Chart Data: Issues by Type
  const issuesByType = Object.values(IssueType).map(type => ({
    name: type,
    value: issues.filter(i => i.type === type).length
  })).filter(d => d.value > 0);

  // Chart Data: Issues by Channel
  const issuesByChannel = Object.values(DeliveryChannel).map(channel => ({
    name: channel,
    issues: issues.filter(i => i.channel === channel).length
  }));

  const COLORS = ['#ef4444', '#f59e0b', '#3b82f6', '#8b5cf6', '#10b981', '#64748b'];

  return (
    <div className="space-y-6">
      <header className="flex justify-between items-center mb-6">
        <div>
          <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            Gestão de Qualidade
          </h2>
          <p className="text-slate-500 text-sm">Monitore falhas, reembolsos e reclamações operacionais.</p>
        </div>
        <button 
          onClick={() => setShowForm(!showForm)}
          className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-lg flex items-center gap-2 font-medium transition-colors"
        >
          <Plus size={18} />
          Registrar Problema
        </button>
      </header>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-slate-500 text-sm font-medium">Prejuízo Total (Hoje)</p>
            <h3 className="text-3xl font-bold text-red-600">R$ {totalLoss.toFixed(2)}</h3>
          </div>
          <div className="p-3 bg-red-100 text-red-600 rounded-lg">
            <TrendingDown size={24} />
          </div>
        </div>
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-slate-500 text-sm font-medium">Problemas em Aberto</p>
            <h3 className="text-3xl font-bold text-slate-800">{openIssues}</h3>
          </div>
          <div className="p-3 bg-orange-100 text-orange-600 rounded-lg">
            <AlertCircle size={24} />
          </div>
        </div>
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-slate-500 text-sm font-medium">Taxa de Falha (Est.)</p>
            <h3 className="text-3xl font-bold text-slate-800">
               {orders.length > 0 ? ((issues.length / orders.length) * 100).toFixed(1) : '0.0'}%
            </h3>
          </div>
          <div className="p-3 bg-blue-100 text-blue-600 rounded-lg">
            <Filter size={24} />
          </div>
        </div>
      </div>

      {/* Form Area */}
      {showForm && (
        <div className="bg-white p-6 rounded-xl border border-red-200 shadow-sm animate-fade-in mb-6">
          <h3 className="font-bold text-slate-800 mb-4 flex items-center gap-2">
            <AlertCircle size={18} className="text-red-600"/> 
            Novo Registro de Incidente
          </h3>
          <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            
            <div className="col-span-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">Tipo de Problema</label>
              <select 
                className="w-full p-2 border border-slate-300 rounded focus:ring-red-500 focus:border-red-500"
                value={formData.type}
                onChange={e => setFormData({...formData, type: e.target.value as IssueType})}
              >
                {Object.values(IssueType).map(type => (
                  <option key={type} value={type}>{type}</option>
                ))}
              </select>
            </div>

            <div className="col-span-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">Canal</label>
              <select 
                className="w-full p-2 border border-slate-300 rounded focus:ring-red-500 focus:border-red-500"
                value={formData.channel}
                onChange={e => setFormData({...formData, channel: e.target.value as DeliveryChannel})}
              >
                {Object.values(DeliveryChannel).map(ch => (
                  <option key={ch} value={ch}>{ch}</option>
                ))}
              </select>
            </div>

            <div className="col-span-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">Custo/Prejuízo (R$)</label>
              <div className="relative">
                <span className="absolute left-3 top-2 text-slate-500">R$</span>
                <input 
                  type="number" 
                  step="0.01"
                  className="w-full pl-9 p-2 border border-slate-300 rounded focus:ring-red-500 focus:border-red-500"
                  value={formData.cost}
                  onChange={e => setFormData({...formData, cost: e.target.value})}
                  placeholder="0.00"
                />
              </div>
            </div>

            <div className="col-span-1">
               <label className="block text-sm font-medium text-slate-700 mb-1">Pedido Vinculado (Opcional)</label>
               <input 
                  type="text" 
                  className="w-full p-2 border border-slate-300 rounded focus:ring-red-500 focus:border-red-500"
                  value={formData.orderDisplayId}
                  onChange={e => setFormData({...formData, orderDisplayId: e.target.value})}
                  placeholder="#1234"
                />
            </div>

            <div className="md:col-span-2 lg:col-span-4">
              <label className="block text-sm font-medium text-slate-700 mb-1">Descrição / Observação</label>
              <input 
                type="text" 
                className="w-full p-2 border border-slate-300 rounded focus:ring-red-500 focus:border-red-500"
                value={formData.description}
                onChange={e => setFormData({...formData, description: e.target.value})}
                placeholder="Ex: Cliente reclamou que chegou frio; Motoboy derrubou refrigerante..."
                required
              />
            </div>

            <div className="md:col-span-2 lg:col-span-4 flex justify-end gap-2 mt-2">
              <button 
                type="button" 
                onClick={() => setShowForm(false)}
                className="px-4 py-2 text-slate-600 hover:bg-slate-50 rounded"
              >
                Cancelar
              </button>
              <button 
                type="submit" 
                className="px-4 py-2 bg-slate-800 text-white rounded hover:bg-slate-900"
              >
                Salvar Registro
              </button>
            </div>

          </form>
        </div>
      )}

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
         <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm h-80 flex flex-col">
            <h4 className="font-bold text-slate-700 mb-4 flex items-center gap-2 shrink-0">
                <PieIcon size={18} /> Motivos de Falha
            </h4>
            <div className="flex-1 w-full min-h-0">
                {issues.length > 0 ? (
                    <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                        <Pie data={issuesByType} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={80} label isAnimationActive={false}>
                            {issuesByType.map((entry, index) => (
                            <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                            ))}
                        </Pie>
                        <RechartsTooltip />
                        <Legend />
                    </PieChart>
                    </ResponsiveContainer>
                ) : (
                    <div className="h-full flex items-center justify-center text-slate-400">Sem dados registrados</div>
                )}
            </div>
         </div>

         <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm h-80 flex flex-col">
            <h4 className="font-bold text-slate-700 mb-4 shrink-0">Problemas por Canal</h4>
            <div className="flex-1 w-full min-h-0">
                <ResponsiveContainer width="100%" height="100%">
                <BarChart data={issuesByChannel} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} />
                    <YAxis dataKey="name" type="category" width={80} />
                    <RechartsTooltip />
                    <Bar dataKey="issues" fill="#ef4444" radius={[0, 4, 4, 0]} name="Ocorrências" barSize={20} isAnimationActive={false} />
                </BarChart>
                </ResponsiveContainer>
            </div>
         </div>
      </div>

      {/* Issues Table */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
        <table className="w-full text-left">
            <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                    <th className="p-4 text-sm font-semibold text-slate-600">Status</th>
                    <th className="p-4 text-sm font-semibold text-slate-600">Tipo</th>
                    <th className="p-4 text-sm font-semibold text-slate-600">Descrição</th>
                    <th className="p-4 text-sm font-semibold text-slate-600">Canal</th>
                    <th className="p-4 text-sm font-semibold text-slate-600">Custo</th>
                    <th className="p-4 text-sm font-semibold text-slate-600">Pedido</th>
                    <th className="p-4 text-sm font-semibold text-slate-600 text-right">Ações</th>
                </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
                {issues.length === 0 && (
                    <tr>
                        <td colSpan={7} className="p-8 text-center text-slate-400">Nenhum problema registrado hoje. Ótimo trabalho!</td>
                    </tr>
                )}
                {issues.sort((a,b) => b.reportedAt - a.reportedAt).map(issue => (
                    <tr key={issue.id} className="hover:bg-slate-50">
                        <td className="p-4">
                             {issue.status === 'OPEN' ? (
                                <span className="bg-red-100 text-red-700 text-xs font-bold px-2 py-1 rounded-full">ABERTO</span>
                             ) : (
                                <span className="bg-green-100 text-green-700 text-xs font-bold px-2 py-1 rounded-full">RESOLVIDO</span>
                             )}
                        </td>
                        <td className="p-4 font-medium text-slate-800 text-sm">{issue.type}</td>
                        <td className="p-4 text-slate-600 text-sm">{issue.description}</td>
                        <td className="p-4 text-sm">
                            <span className={`px-2 py-1 rounded text-xs font-bold ${
                                issue.channel === DeliveryChannel.IFOOD ? 'bg-red-50 text-red-700' :
                                issue.channel === DeliveryChannel.KEETA ? 'bg-yellow-50 text-yellow-700' :
                                'bg-slate-100 text-slate-700'
                            }`}>{issue.channel}</span>
                        </td>
                        <td className="p-4 text-red-600 font-medium text-sm">
                            {issue.cost > 0 ? `- R$ ${issue.cost.toFixed(2)}` : '-'}
                        </td>
                        <td className="p-4 text-slate-500 text-sm font-mono">
                            {issue.orderDisplayId || '-'}
                        </td>
                        <td className="p-4 text-right flex items-center justify-end gap-2">
                             {issue.status === 'OPEN' && (
                                <button 
                                    onClick={() => onResolveIssue(issue.id)}
                                    title="Marcar como Resolvido"
                                    className="p-1.5 text-green-600 hover:bg-green-50 rounded"
                                >
                                    <CheckCircle size={18} />
                                </button>
                             )}
                             <button 
                                onClick={() => onDeleteIssue(issue.id)}
                                title="Excluir Registro"
                                className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded"
                             >
                                <Trash2 size={18} />
                             </button>
                        </td>
                    </tr>
                ))}
            </tbody>
        </table>
      </div>
    </div>
  );
};

export default QualityModule;
