import React, { useEffect, useState } from 'react';
import { DeliveryChannel, Order } from '../types';
import { CheckCircle, Clock, Printer, Square, CheckSquare } from 'lucide-react';
import { reprintKitchenTicket } from '../services/realtimeService';

interface KitchenCardProps {
  order: Order;
  onAdvanceStatus: (id: string) => void;
  onToggleItem: (orderId: string, itemId: string) => void;
  onNotify?: (type: 'success' | 'error' | 'info' | 'warning', message: string, title?: string) => void;
}

const KitchenCard: React.FC<KitchenCardProps> = ({ order, onAdvanceStatus, onToggleItem, onNotify }) => {
  const [elapsedMinutes, setElapsedMinutes] = useState(0);

  useEffect(() => {
    const updateTime = () => {
      const diff = Date.now() - order.createdAt;
      setElapsedMinutes(Math.floor(diff / 60000));
    };
    updateTime();
    const interval = setInterval(updateTime, 10000);
    return () => clearInterval(interval);
  }, [order.createdAt]);

  let bgColor = 'bg-white';
  let borderColor = 'border-slate-200';
  let timerColor = 'text-emerald-600';

  if (elapsedMinutes >= 15 && elapsedMinutes < 30) {
    timerColor = 'text-amber-600';
    borderColor = 'border-amber-400';
  } else if (elapsedMinutes >= 30) {
    bgColor = 'bg-rose-50';
    borderColor = 'border-rose-500';
    timerColor = 'text-rose-700 font-bold';
  }

  const getChannelBadge = (channel: DeliveryChannel) => {
    switch (channel) {
      case DeliveryChannel.IFOOD:
        return <span className="px-2 py-0.5 rounded text-xs font-bold bg-red-100 text-red-700">iFood</span>;
      case DeliveryChannel.KEETA:
        return <span className="px-2 py-0.5 rounded text-xs font-bold bg-yellow-100 text-yellow-700">Keeta</span>;
      case DeliveryChannel.NINETYNINE:
        return <span className="px-2 py-0.5 rounded text-xs font-bold bg-orange-100 text-orange-700">99Food</span>;
      case DeliveryChannel.ANOTAAI:
        return <span className="px-2 py-0.5 rounded text-xs font-bold bg-blue-100 text-blue-700">Anota AI</span>;
      case DeliveryChannel.OWN_APP:
        return <span className="px-2 py-0.5 rounded text-xs font-bold bg-emerald-100 text-emerald-700">Próprio</span>;
      default:
        return <span className="px-2 py-0.5 rounded text-xs font-bold bg-gray-100 text-gray-700">{channel}</span>;
    }
  };

  const handlePrint = async () => {
    try {
      await reprintKitchenTicket(order.id);
      onNotify?.('success', 'Reimpressão solicitada.', 'Impressão');
    } catch (e: any) {
      onNotify?.('error', `Falha ao solicitar reimpressão: ${e?.message || e}`, 'Impressão');
    }
  };

  const allItemsCompleted = order.items.every((i) => i.completed);

  return (
    <div
      className={`rounded-xl border-l-4 shadow-sm p-4 flex flex-col justify-between h-full transition-all duration-300 ${bgColor} ${borderColor} ${
        allItemsCompleted ? 'opacity-70 bg-slate-50' : ''
      }`}
    >
      <div>
        <div className="flex justify-between items-start mb-2">
          <div className="flex flex-col">
            <span className="font-bold text-lg text-slate-800">{order.displayId}</span>
            <span className="text-sm text-slate-500 truncate max-w-[120px]">{order.customerName}</span>
          </div>
          <div className="flex flex-col items-end gap-1">
            <div className="flex items-center gap-1">
              <button onClick={handlePrint} className="p-1 text-slate-400 hover:text-slate-600" title="Reimprimir pedido">
                <Printer size={14} />
              </button>
              {getChannelBadge(order.channel)}
            </div>
            <div className={`flex items-center gap-1 text-sm ${timerColor}`}>
              <Clock size={14} />
              <span>{elapsedMinutes} min</span>
            </div>
          </div>
        </div>

        <div className="my-3 border-t border-dashed border-slate-300 pt-2">
          <ul className="space-y-3">
            {order.items.map((item) => (
              <li
                key={item.id}
                className={`text-sm flex flex-col cursor-pointer group select-none transition-colors ${
                  item.completed ? 'text-slate-400' : 'text-slate-800'
                }`}
                onClick={() => onToggleItem(order.id, item.id)}
              >
                <div className="flex gap-2 items-start">
                  <div className={`mt-0.5 ${item.completed ? 'text-emerald-600' : 'text-slate-300 group-hover:text-slate-500'}`}>
                    {item.completed ? <CheckSquare size={18} /> : <Square size={18} />}
                  </div>
                  <div className={`${item.completed ? 'line-through decoration-slate-400' : ''}`}>
                    <span className="font-bold mr-1">{item.quantity}x</span>
                    <span>{item.name}</span>
                  </div>
                </div>
                {item.observation && (
                  <p
                    className={`text-xs p-1 rounded mt-1 ml-7 ${
                      item.completed ? 'bg-slate-100 text-slate-400 line-through' : 'bg-orange-50 text-orange-600'
                    }`}
                  >
                    Obs: {item.observation}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <button
        onClick={() => onAdvanceStatus(order.id)}
        className={`mt-4 w-full py-2 rounded-lg flex items-center justify-center gap-2 transition-colors ${
          allItemsCompleted ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-md transform scale-[1.02]' : 'bg-slate-800 hover:bg-slate-700 text-white'
        }`}
      >
        <CheckCircle size={18} />
        <span>{allItemsCompleted ? 'Finalizar Pedido' : 'Pronto'}</span>
      </button>
    </div>
  );
};

export default KitchenCard;

