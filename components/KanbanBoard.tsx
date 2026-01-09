import React, { useMemo, useState } from 'react';
import { AlertOctagon, CheckCircle2, ChefHat, Package, Truck, XCircle } from 'lucide-react';
import { DeliveryChannel, Order, OrderStatus } from '../types';

type ColumnDef = {
  id: string;
  title: string;
  status: OrderStatus;
  icon: React.ReactNode;
  emptyHint: string;
};

const columns: ColumnDef[] = [
  { id: 'NEW', title: 'Novo Pedido', status: OrderStatus.PENDING, icon: <Package size={16} />, emptyHint: 'Arraste pedidos aqui para novo.' },
  { id: 'PROD', title: 'Produção', status: OrderStatus.PREPARING, icon: <ChefHat size={16} />, emptyHint: 'Pedidos em preparo.' },
  { id: 'EXP', title: 'Expedição', status: OrderStatus.READY, icon: <CheckCircle2 size={16} />, emptyHint: 'Pedidos prontos para sair.' },
  { id: 'ROUTE', title: 'Em Rota', status: OrderStatus.DELIVERING, icon: <Truck size={16} />, emptyHint: 'Pedidos com entregador.' },
  { id: 'DONE', title: 'Finalizado', status: OrderStatus.DELIVERED, icon: <CheckCircle2 size={16} />, emptyHint: 'Pedidos concluídos.' },
  { id: 'CANCEL', title: 'Cancelados', status: OrderStatus.CANCELED, icon: <XCircle size={16} />, emptyHint: 'Pedidos cancelados.' }
];

const statusRank = (status: OrderStatus) => {
  switch (status) {
    case OrderStatus.PENDING:
      return 1;
    case OrderStatus.PREPARING:
      return 2;
    case OrderStatus.READY:
      return 3;
    case OrderStatus.DELIVERING:
      return 4;
    case OrderStatus.DELIVERED:
      return 5;
    case OrderStatus.CANCELED:
      return 99;
    default:
      return 0;
  }
};

const statusColor = (status: OrderStatus) => {
  switch (status) {
    case OrderStatus.PENDING:
      return 'border-slate-200';
    case OrderStatus.PREPARING:
      return 'border-amber-200';
    case OrderStatus.READY:
      return 'border-emerald-200';
    case OrderStatus.DELIVERING:
      return 'border-blue-200';
    case OrderStatus.DELIVERED:
      return 'border-slate-200';
    case OrderStatus.CANCELED:
      return 'border-red-200';
    default:
      return 'border-slate-200';
  }
};

const cardAccent = (status: OrderStatus) => {
  switch (status) {
    case OrderStatus.PENDING:
      return 'border-l-indigo-600';
    case OrderStatus.PREPARING:
      return 'border-l-amber-500';
    case OrderStatus.READY:
      return 'border-l-emerald-600';
    case OrderStatus.DELIVERING:
      return 'border-l-sky-600';
    case OrderStatus.DELIVERED:
      return 'border-l-slate-900';
    case OrderStatus.CANCELED:
      return 'border-l-rose-600';
    default:
      return 'border-l-slate-400';
  }
};

export interface KanbanBoardProps {
  orders: Order[];
  onMoveStatus: (orderId: string, newStatus: OrderStatus) => void;
  onRequestCancel: (order: Order) => void;
  onViewOrder: (order: Order) => void;
  onNotify?: (type: 'info' | 'warning' | 'error' | 'success', message: string) => void;
}

const KanbanBoard: React.FC<KanbanBoardProps> = ({ orders, onMoveStatus, onRequestCancel, onViewOrder, onNotify }) => {
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const formatDateTime = (ts?: number) => {
    if (!ts) return null;
    try {
      const d = new Date(ts);
      const dd = String(d.getDate()).padStart(2, '0');
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const hh = String(d.getHours()).padStart(2, '0');
      const mi = String(d.getMinutes()).padStart(2, '0');
      return `${dd}/${mm} ${hh}:${mi}`;
    } catch {
      return null;
    }
  };

  const grouped = useMemo(() => {
    const map = new Map<OrderStatus, Order[]>();
    columns.forEach((c) => map.set(c.status, []));
    orders.forEach((o) => {
      const bucket = map.get(o.status);
      if (bucket) bucket.push(o);
    });
    columns.forEach((c) => {
      const list = map.get(c.status) || [];
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      map.set(c.status, list);
    });
    return map;
  }, [orders]);

  const startDrag = (orderId: string) => setDraggingId(orderId);
  const endDrag = () => setDraggingId(null);

  const dropOn = (status: OrderStatus) => {
    if (!draggingId) return;
    const order = orders.find((o) => o.id === draggingId);
    if (!order) return;
    if (order.status === status) return;

    if (order.status === OrderStatus.DELIVERED || order.status === OrderStatus.CANCELED) {
      onNotify?.('warning', 'Este pedido já está finalizado/cancelado e não pode ser movido.');
      return;
    }

    if (status === OrderStatus.CANCELED) {
      onRequestCancel(order);
      return;
    }

    if (
      order.channel === DeliveryChannel.IFOOD &&
      String(order.deliveredBy || '').toUpperCase() === 'IFOOD' &&
      (status === OrderStatus.DELIVERING || status === OrderStatus.DELIVERED)
    ) {
      onNotify?.(
        'warning',
        'Este pedido usa logística iFood. “Em rota” e “Finalizado” são atualizados automaticamente pelos eventos do iFood.'
      );
      return;
    }

    if (statusRank(status) < statusRank(order.status)) {
      onNotify?.('warning', 'Não é possível voltar o status. Só é permitido avançar.');
      return;
    }

    onMoveStatus(order.id, status);
  };

  const headerStyle = (status: OrderStatus) => {
    switch (status) {
      case OrderStatus.PENDING:
        return { bar: 'bg-indigo-600', bg: 'bg-indigo-50', text: 'text-indigo-900', pill: 'bg-indigo-600 text-white' };
      case OrderStatus.PREPARING:
        return { bar: 'bg-amber-500', bg: 'bg-amber-50', text: 'text-amber-900', pill: 'bg-amber-500 text-white' };
      case OrderStatus.READY:
        return { bar: 'bg-emerald-600', bg: 'bg-emerald-50', text: 'text-emerald-900', pill: 'bg-emerald-600 text-white' };
      case OrderStatus.DELIVERING:
        return { bar: 'bg-sky-600', bg: 'bg-sky-50', text: 'text-sky-900', pill: 'bg-sky-600 text-white' };
      case OrderStatus.DELIVERED:
        return { bar: 'bg-slate-900', bg: 'bg-slate-50', text: 'text-slate-900', pill: 'bg-slate-900 text-white' };
      case OrderStatus.CANCELED:
        return { bar: 'bg-rose-600', bg: 'bg-rose-50', text: 'text-rose-900', pill: 'bg-rose-600 text-white' };
      default:
        return { bar: 'bg-slate-400', bg: 'bg-slate-50', text: 'text-slate-900', pill: 'bg-slate-900 text-white' };
    }
  };

  return (
    <div className="h-full">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-800">Kanban de Pedidos</h2>
          <p className="text-sm text-slate-500">
            Arraste os cards entre colunas para atualizar o status. iFood exige PIN ao finalizar e motivo ao cancelar.
          </p>
        </div>
        {!!draggingId && (
          <span className="text-xs font-bold px-3 py-1 rounded-full bg-slate-900 text-white flex items-center gap-2">
            <AlertOctagon size={14} /> Arrastando…
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-3">
        {columns.map((col) => {
          const list = grouped.get(col.status) || [];
          const hs = headerStyle(col.status);
          return (
            <div
              key={col.id}
              className={`bg-white border ${statusColor(col.status)} rounded-xl overflow-hidden min-h-[260px] shadow-sm`}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                dropOn(col.status);
              }}
            >
              <div className={`px-3 py-2 border-b border-slate-200 flex items-center justify-between ${hs.bg}`}>
                <div className={`flex items-center gap-2 font-bold text-sm ${hs.text}`}>
                  {col.icon} {col.title}
                </div>
                <span className={`text-xs font-bold rounded-full px-2 py-0.5 ${hs.pill}`}>{list.length}</span>
              </div>
              <div className={`h-1 ${hs.bar}`} />

              <div className="p-2 space-y-2">
                {list.length === 0 ? (
                  <div className="text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg p-4 bg-white">
                    {col.emptyHint}
                  </div>
                ) : (
                  list.map((o) => (
                    <div
                      key={o.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', o.id);
                        startDrag(o.id);
                      }}
                      onDragEnd={endDrag}
                      className={`cursor-move select-none bg-white border border-slate-200 rounded-lg p-3 shadow-sm hover:shadow-md transition-shadow border-l-4 ${cardAccent(
                        o.status
                      )} ${draggingId === o.id ? 'opacity-70' : ''}`}
                      title="Arraste para mover"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-bold text-slate-800 text-sm truncate">{o.displayId || o.id}</div>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                          {o.channel}
                        </span>
                      </div>

                      <div className="text-xs text-slate-600 mt-1 truncate">{o.customerName || 'Cliente'}</div>

                      <div className="mt-2 flex flex-wrap gap-1">
                        {o.isPickup && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                            Retirada
                          </span>
                        )}

                        {o.channel === DeliveryChannel.IFOOD && (
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                              String(o.deliveredBy || '').toUpperCase() === 'IFOOD'
                                ? 'bg-sky-50 text-sky-700 border-sky-200'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            }`}
                            title="Entregador / Logística"
                          >
                            {String(o.deliveredBy || '').toUpperCase() === 'IFOOD' ? 'Logística iFood' : 'Entrega própria'}
                          </span>
                        )}

                        {String(o.orderTiming || '').toUpperCase() === 'SCHEDULED' && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                            Agendado {formatDateTime(o.scheduledStartAt) || '—'}
                            {o.scheduledEndAt ? `–${formatDateTime(o.scheduledEndAt)}` : ''}
                          </span>
                        )}

                        {o.pickupCode && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                            Coleta: {o.pickupCode}
                          </span>
                        )}

                        {o.requiresDeliveryCode && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                            PIN entrega{o.deliveryDropCode ? `: ${o.deliveryDropCode}` : ''}
                          </span>
                        )}
                      </div>

                      <div className="text-[11px] text-slate-500 mt-2 flex items-center justify-between">
                        <span>{(o.items || []).length} item(ns)</span>
                        <span className="font-mono">R$ {Number(o.totalAmount || 0).toFixed(2)}</span>
                      </div>

                      <div className="mt-3 flex justify-end">
                        <button
                          type="button"
                          draggable={false}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            onViewOrder(o);
                          }}
                          className="px-3 py-2 rounded-lg text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200"
                          title="Abrir detalhes do pedido"
                        >
                          Visualizar
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default KanbanBoard;
