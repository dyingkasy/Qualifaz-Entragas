import React, { useState } from 'react';
import { Driver } from '../types';
import { User, Phone, Bike, Car, X, Trash2, Plus, Briefcase, Building2, Users } from 'lucide-react';

interface DriverModalProps {
  isOpen: boolean;
  onClose: () => void;
  drivers: Driver[];
  onAddDriver: (driver: Omit<Driver, 'id' | 'status' | 'activeOrders' | 'companyId'>) => void;
  onEditDriver: (driver: Driver) => void;
  onRemoveDriver: (id: string) => void;
}

const DriverModal: React.FC<DriverModalProps> = ({ isOpen, onClose, drivers, onAddDriver, onEditDriver, onRemoveDriver }) => {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [vehicle, setVehicle] = useState<'MOTO' | 'BIKE' | 'CAR'>('MOTO');
  const [driverType, setDriverType] = useState<'FIXO' | 'FREELANCER' | 'PLATAFORMA'>('FREELANCER');
  const [platformName, setPlatformName] = useState('');
  const [editingDriver, setEditingDriver] = useState<Driver | null>(null);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !phone) return;
    if (driverType === 'PLATAFORMA' && !platformName.trim()) return;

    if (editingDriver) {
      onEditDriver({
        ...editingDriver,
        name,
        phone,
        vehicleType: vehicle,
        driverType,
        platformName: driverType === 'PLATAFORMA' ? platformName.trim() : undefined
      });
    } else {
      onAddDriver({
        name,
        phone,
        vehicleType: vehicle,
        driverType,
        platformName: driverType === 'PLATAFORMA' ? platformName.trim() : undefined
      });
    }

    setName('');
    setPhone('');
    setVehicle('MOTO');
    setDriverType('FREELANCER');
    setPlatformName('');
    setEditingDriver(null);
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="p-6 border-b border-slate-200 flex justify-between items-center bg-slate-50">
          <h3 className="text-xl font-bold text-slate-800 flex items-center gap-2">
            <Bike size={24} className="text-slate-600" />
            Gestão de Frota
          </h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600">
            <X size={24} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          <form onSubmit={handleSubmit} className="bg-slate-50 p-4 rounded-lg border border-slate-200 mb-8">
            <div className="flex items-center justify-between mb-4">
              <h4 className="font-bold text-slate-700 text-sm uppercase">{editingDriver ? 'Editar Entregador' : 'Cadastrar Novo Entregador'}</h4>
              {editingDriver && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingDriver(null);
                    setName('');
                    setPhone('');
                    setVehicle('MOTO');
                    setDriverType('FREELANCER');
                    setPlatformName('');
                  }}
                  className="text-xs text-slate-500 hover:text-slate-700"
                >
                  Cancelar edição
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Nome</label>
                <div className="relative">
                  <User size={16} className="absolute left-3 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full pl-9 p-2 border border-slate-300 rounded text-sm focus:ring-red-500 focus:border-red-500"
                    placeholder="João Silva"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Celular</label>
                <div className="relative">
                  <Phone size={16} className="absolute left-3 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full pl-9 p-2 border border-slate-300 rounded text-sm focus:ring-red-500 focus:border-red-500"
                    placeholder="(11) 99999-9999"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Tipo</label>
                <select
                  value={driverType}
                  onChange={(e) => setDriverType(e.target.value as any)}
                  className="w-full p-2 border border-slate-300 rounded text-sm focus:ring-red-500 focus:border-red-500"
                >
                  <option value="FIXO">Fixo</option>
                  <option value="FREELANCER">Freelancer</option>
                  <option value="PLATAFORMA">Plataforma</option>
                </select>
              </div>

              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <label className="block text-xs font-bold text-slate-500 mb-1">Veículo</label>
                  <select
                    value={vehicle}
                    onChange={(e) => setVehicle(e.target.value as any)}
                    className="w-full p-2 border border-slate-300 rounded text-sm focus:ring-red-500 focus:border-red-500"
                  >
                    <option value="MOTO">Moto</option>
                    <option value="BIKE">Bicicleta</option>
                    <option value="CAR">Carro</option>
                  </select>
                </div>
                <button
                  type="submit"
                  className="bg-slate-800 text-white px-3 py-2 rounded hover:bg-slate-900 transition-colors text-sm font-semibold"
                >
                  {editingDriver ? 'Salvar' : <Plus size={18} />}
                </button>
              </div>
            </div>

            {driverType === 'PLATAFORMA' && (
              <div className="mt-4">
                <label className="block text-xs font-bold text-slate-500 mb-1">Nome da plataforma</label>
                <input
                  type="text"
                  value={platformName}
                  onChange={(e) => setPlatformName(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded text-sm focus:ring-red-500 focus:border-red-500"
                  placeholder="Ex.: iFood, Lalamove, 99Entrega..."
                  required
                />
              </div>
            )}
          </form>

          <h4 className="font-bold text-slate-700 mb-4 text-sm uppercase">Entregadores Ativos ({drivers.length})</h4>

          {drivers.length === 0 ? (
            <div className="text-center py-8 text-slate-400 border-2 border-dashed border-slate-200 rounded-lg">
              Nenhum entregador cadastrado para esta unidade.
            </div>
          ) : (
            <div className="space-y-3">
              {drivers.map((driver) => (
                <div key={driver.id} className="flex items-center justify-between p-3 bg-white border border-slate-200 rounded-lg shadow-sm">
                  <div className="flex items-center gap-4">
                    <div
                      className={`p-2 rounded-full ${
                        driver.vehicleType === 'BIKE' ? 'bg-green-100 text-green-600' : 'bg-blue-100 text-blue-600'
                      }`}
                    >
                      {driver.vehicleType === 'CAR' ? <Car size={20} /> : <Bike size={20} />}
                    </div>
                    <div>
                      <p className="font-bold text-slate-800">{driver.name}</p>
                      <p className="text-xs text-slate-500 flex items-center gap-2">
                        <Phone size={10} /> {driver.phone}
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {driver.driverType === 'FIXO' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                            <Briefcase size={12} /> Fixo
                          </span>
                        )}
                        {(!driver.driverType || driver.driverType === 'FREELANCER') && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                            <Users size={12} /> Freelancer
                          </span>
                        )}
                        {driver.driverType === 'PLATAFORMA' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                            <Building2 size={12} /> {driver.platformName || 'Plataforma'}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="text-right">
                      <span
                        className={`text-xs font-bold px-2 py-1 rounded-full ${
                          driver.status === 'AVAILABLE' ? 'bg-green-100 text-green-700' : 'bg-orange-100 text-orange-700'
                        }`}
                      >
                        {driver.status === 'AVAILABLE' ? 'Disponível' : 'Ocupado'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingDriver(driver);
                          setName(driver.name);
                          setPhone(driver.phone || '');
                          setVehicle(driver.vehicleType as any);
                          setDriverType((driver.driverType as any) || 'FREELANCER');
                          setPlatformName(driver.platformName || '');
                        }}
                        className="text-slate-500 hover:text-slate-800 p-2 hover:bg-slate-100 rounded"
                        title="Editar Entregador"
                      >
                        <User size={16} />
                      </button>
                      {driver.status === 'AVAILABLE' && (
                        <button
                          onClick={() => onRemoveDriver(driver.id)}
                          className="text-slate-400 hover:text-red-600 p-2 hover:bg-red-50 rounded"
                          title="Remover Entregador"
                        >
                          <Trash2 size={18} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default DriverModal;

