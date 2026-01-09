import React, { useMemo, useState } from 'react';
import {
  shippingOrderDeliveryAvailabilities,
  shippingRequestDriver,
  shippingCancelRequestDriver,
  shippingTracking,
  shippingMerchantDeliveryAvailabilities,
  shippingCreateOrder,
  shippingCancellationReasons,
  shippingCancelOrder,
  shippingUserConfirmAddress,
  shippingDeliveryAddressChangeRequest,
  shippingAcceptDeliveryAddressChange,
  shippingDenyDeliveryAddressChange,
  shippingSafeDelivery
} from '../services/realtimeService';
import { Truck, CheckCircle, XCircle } from 'lucide-react';

interface ShippingModuleProps {
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', message: string, title?: string) => void;
}

const DEFAULT_ORDER_TEMPLATE = {
  orderType: 'DELIVERY',
  orderTiming: 'IMMEDIATE',
  salesChannel: 'POS',
  displayId: 'A4BC',
  customer: {
    name: 'Cliente POS',
    phone: {
      type: 'CUSTOMER',
      countryCode: '55',
      areaCode: '11',
      number: '999999999'
    }
  },
  delivery: {
    merchantFee: 0,
    preparationTime: 900,
    quoteId: '',
    deliveryAddress: {
      postalCode: '01001000',
      streetNumber: '100',
      streetName: 'Rua Teste',
      complement: 'Apto 10',
      reference: 'Portaria',
      neighborhood: 'Centro',
      city: 'Sao Paulo',
      state: 'SP',
      country: 'BR',
      coordinates: {
        latitude: -23.55052,
        longitude: -46.633308
      }
    }
  },
  items: [
    {
      id: 'item-1',
      name: 'Item POS',
      externalCode: 'SKU-001',
      quantity: 1,
      unitPrice: 25.5,
      price: 25.5,
      optionsPrice: 0,
      totalPrice: 25.5
    }
  ],
  payments: {
    methods: [
      {
        method: 'CASH',
        type: 'OFFLINE',
        value: 25.5,
        cash: { changeFor: 30 }
      }
    ]
  },
  metadata: { source: 'POS' }
};

const DEFAULT_ADDRESS_CHANGE_TEMPLATE = {
  streetName: 'Rua Nova',
  neighborhood: 'Centro',
  city: 'Sao Paulo',
  state: 'SP',
  country: 'BR',
  coordinates: {
    latitude: -23.55052,
    longitude: -46.633308
  }
};

const formatJson = (value: any) => {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value || '');
  }
};

const ShippingModule: React.FC<ShippingModuleProps> = ({ onNotify }) => {
  const [orderId, setOrderId] = useState('');
  const [quoteId, setQuoteId] = useState('');
  const [orderResponse, setOrderResponse] = useState<any>(null);

  const [merchantId, setMerchantId] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [merchantAvailability, setMerchantAvailability] = useState<any>(null);
  const [orderPayload, setOrderPayload] = useState(formatJson(DEFAULT_ORDER_TEMPLATE));
  const [posOrderResponse, setPosOrderResponse] = useState<any>(null);

  const [cancelOrderId, setCancelOrderId] = useState('');
  const [cancelReasons, setCancelReasons] = useState<any[]>([]);
  const [cancelReasonText, setCancelReasonText] = useState('Cliente solicitou cancelamento');
  const [cancelCode, setCancelCode] = useState('');
  const [cancelResponse, setCancelResponse] = useState<any>(null);

  const [addressOrderId, setAddressOrderId] = useState('');
  const [addressPayload, setAddressPayload] = useState(formatJson(DEFAULT_ADDRESS_CHANGE_TEMPLATE));
  const [addressResponse, setAddressResponse] = useState<any>(null);

  const [safeOrderId, setSafeOrderId] = useState('');
  const [safeResponse, setSafeResponse] = useState<any>(null);

  const derivedQuoteId = useMemo(() => merchantAvailability?.id || merchantAvailability?.quoteId || '', [merchantAvailability]);

  const handleOrderAvailability = async () => {
    if (!orderId.trim()) return onNotify('warning', 'Informe o orderId.');
    try {
      const data = await shippingOrderDeliveryAvailabilities(orderId.trim());
      setOrderResponse(data);
      if (data?.id) setQuoteId(String(data.id));
      onNotify('success', 'Disponibilidade consultada.');
    } catch (e: any) {
      onNotify('error', e?.message || 'Falha ao consultar disponibilidade.');
    }
  };

  const handleRequestDriver = async () => {
    if (!orderId.trim() || !quoteId.trim()) return onNotify('warning', 'Informe orderId e quoteId.');
    try {
      const data = await shippingRequestDriver(orderId.trim(), quoteId.trim());
      setOrderResponse(data);
      onNotify('success', 'Solicitacao enviada.');
    } catch (e: any) {
      onNotify('error', e?.message || 'Falha ao solicitar entregador.');
    }
  };

  const handleCancelRequest = async () => {
    if (!orderId.trim()) return onNotify('warning', 'Informe o orderId.');
    try {
      const data = await shippingCancelRequestDriver(orderId.trim());
      setOrderResponse(data);
      onNotify('success', 'Cancelamento solicitado.');
    } catch (e: any) {
      onNotify('error', e?.message || 'Falha ao cancelar solicitacao.');
    }
  };

  const handleTracking = async () => {
    if (!orderId.trim()) return onNotify('warning', 'Informe o orderId.');
    try {
      const data = await shippingTracking(orderId.trim());
      setOrderResponse(data);
    } catch (e: any) {
      onNotify('error', e?.message || 'Falha ao buscar tracking.');
    }
  };

  const handleMerchantAvailability = async () => {
    if (!merchantId.trim() || !latitude.trim() || !longitude.trim()) {
      return onNotify('warning', 'Informe merchantId, latitude e longitude.');
    }
    try {
      const data = await shippingMerchantDeliveryAvailabilities(merchantId.trim(), latitude.trim(), longitude.trim());
      setMerchantAvailability(data);
      onNotify('success', 'Disponibilidade consultada.');
    } catch (e: any) {
      onNotify('error', e?.message || 'Falha ao consultar disponibilidade.');
    }
  };

  const handleCreateOrder = async () => {
    if (!merchantId.trim()) return onNotify('warning', 'Informe o merchantId.');
    let payload: any = null;
    try {
      payload = JSON.parse(orderPayload);
    } catch {
      return onNotify('error', 'Payload do pedido POS invalido.');
    }
    try {
      const data = await shippingCreateOrder(merchantId.trim(), payload);
      setPosOrderResponse(data);
      onNotify('success', 'Pedido POS enviado.');
    } catch (e: any) {
      onNotify('error', e?.message || 'Falha ao criar pedido POS.');
    }
  };

  const handleLoadCancelReasons = async () => {
    if (!cancelOrderId.trim()) return onNotify('warning', 'Informe o orderId.');
    try {
      const data = await shippingCancellationReasons(cancelOrderId.trim());
      const list = Array.isArray(data) ? data : [];
      setCancelReasons(list);
      if (list[0]?.cancelCodeId) setCancelCode(String(list[0].cancelCodeId));
      onNotify('success', 'Motivos carregados.');
    } catch (e: any) {
      onNotify('error', e?.message || 'Falha ao carregar motivos.');
    }
  };

  const handleCancelOrder = async () => {
    if (!cancelOrderId.trim()) return onNotify('warning', 'Informe o orderId.');
    try {
      const data = await shippingCancelOrder(cancelOrderId.trim(), {
        reason: cancelReasonText,
        cancellationCode: cancelCode
      });
      setCancelResponse(data);
      onNotify('success', 'Cancelamento solicitado.');
    } catch (e: any) {
      onNotify('error', e?.message || 'Falha ao cancelar pedido.');
    }
  };

  const handleAddressChangeRequest = async () => {
    if (!addressOrderId.trim()) return onNotify('warning', 'Informe o orderId.');
    let payload: any = null;
    try {
      payload = JSON.parse(addressPayload);
    } catch {
      return onNotify('error', 'Payload de alteracao invalido.');
    }
    try {
      const data = await shippingDeliveryAddressChangeRequest(addressOrderId.trim(), payload);
      setAddressResponse(data);
      onNotify('success', 'Solicitacao enviada.');
    } catch (e: any) {
      onNotify('error', e?.message || 'Falha ao solicitar alteracao.');
    }
  };

  const handleConfirmAddress = async () => {
    if (!addressOrderId.trim()) return onNotify('warning', 'Informe o orderId.');
    try {
      const data = await shippingUserConfirmAddress(addressOrderId.trim());
      setAddressResponse(data);
      onNotify('success', 'Endereco confirmado.');
    } catch (e: any) {
      onNotify('error', e?.message || 'Falha ao confirmar endereco.');
    }
  };

  const handleAcceptAddress = async () => {
    if (!addressOrderId.trim()) return onNotify('warning', 'Informe o orderId.');
    try {
      const data = await shippingAcceptDeliveryAddressChange(addressOrderId.trim());
      setAddressResponse(data);
      onNotify('success', 'Alteracao aceita.');
    } catch (e: any) {
      onNotify('error', e?.message || 'Falha ao aceitar alteracao.');
    }
  };

  const handleDenyAddress = async () => {
    if (!addressOrderId.trim()) return onNotify('warning', 'Informe o orderId.');
    try {
      const data = await shippingDenyDeliveryAddressChange(addressOrderId.trim());
      setAddressResponse(data);
      onNotify('success', 'Alteracao rejeitada.');
    } catch (e: any) {
      onNotify('error', e?.message || 'Falha ao rejeitar alteracao.');
    }
  };

  const handleSafeDelivery = async () => {
    if (!safeOrderId.trim()) return onNotify('warning', 'Informe o orderId.');
    try {
      const data = await shippingSafeDelivery(safeOrderId.trim());
      setSafeResponse(data);
    } catch (e: any) {
      onNotify('error', e?.message || 'Falha ao consultar safe delivery.');
    }
  };

  const handleInjectQuoteId = () => {
    if (!derivedQuoteId) return;
    try {
      const parsed = JSON.parse(orderPayload);
      parsed.delivery = parsed.delivery || {};
      parsed.delivery.quoteId = derivedQuoteId;
      setOrderPayload(formatJson(parsed));
      onNotify('success', 'quoteId aplicado no payload.');
    } catch {
      onNotify('error', 'Payload invalido para inserir quoteId.');
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Truck size={20} className="text-red-600" />
          <h2 className="text-2xl font-bold text-slate-800">Shipping (Homologacao)</h2>
        </div>
        <p className="text-sm text-slate-500">Fluxos oficiais de Shipping iFood para pedidos da plataforma e Sob Demanda (POS).</p>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h3 className="font-bold text-slate-800">Pedidos iFood (orderId)</h3>
          <div className="grid grid-cols-1 gap-3">
            <input
              value={orderId}
              onChange={(e) => setOrderId(e.target.value)}
              className="w-full p-2.5 border border-slate-300 rounded-lg text-sm"
              placeholder="orderId"
            />
            <input
              value={quoteId}
              onChange={(e) => setQuoteId(e.target.value)}
              className="w-full p-2.5 border border-slate-300 rounded-lg text-sm"
              placeholder="quoteId (da disponibilidade)"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={handleOrderAvailability} className="px-3 py-2 bg-slate-900 text-white rounded-lg text-sm font-semibold">Disponibilidade</button>
            <button onClick={handleRequestDriver} className="px-3 py-2 bg-emerald-600 text-white rounded-lg text-sm font-semibold">Solicitar entregador</button>
            <button onClick={handleCancelRequest} className="px-3 py-2 bg-rose-600 text-white rounded-lg text-sm font-semibold">Cancelar solicitacao</button>
            <button onClick={handleTracking} className="px-3 py-2 border border-slate-200 rounded-lg text-sm font-semibold">Tracking</button>
          </div>
          <pre className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-600 overflow-auto max-h-64">{formatJson(orderResponse)}</pre>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h3 className="font-bold text-slate-800">Sob Demanda (POS)</h3>
          <div className="grid grid-cols-1 gap-3">
            <input
              value={merchantId}
              onChange={(e) => setMerchantId(e.target.value)}
              className="w-full p-2.5 border border-slate-300 rounded-lg text-sm"
              placeholder="merchantId"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                value={latitude}
                onChange={(e) => setLatitude(e.target.value)}
                className="w-full p-2.5 border border-slate-300 rounded-lg text-sm"
                placeholder="latitude"
              />
              <input
                value={longitude}
                onChange={(e) => setLongitude(e.target.value)}
                className="w-full p-2.5 border border-slate-300 rounded-lg text-sm"
                placeholder="longitude"
              />
            </div>
            <div className="flex items-center gap-2">
              <button onClick={handleMerchantAvailability} className="px-3 py-2 bg-slate-900 text-white rounded-lg text-sm font-semibold">Disponibilidade</button>
              <button onClick={handleInjectQuoteId} className="px-3 py-2 border border-slate-200 rounded-lg text-sm font-semibold">Aplicar quoteId</button>
              {derivedQuoteId && <span className="text-xs text-slate-500">quoteId: {derivedQuoteId}</span>}
            </div>
          </div>
          <pre className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-600 overflow-auto max-h-48">{formatJson(merchantAvailability)}</pre>
          <div className="space-y-2">
            <label className="text-xs font-bold text-slate-500 uppercase">Payload do pedido POS</label>
            <textarea
              value={orderPayload}
              onChange={(e) => setOrderPayload(e.target.value)}
              className="w-full min-h-[220px] p-3 border border-slate-300 rounded-lg text-xs font-mono"
            />
            <button onClick={handleCreateOrder} className="px-3 py-2 bg-emerald-600 text-white rounded-lg text-sm font-semibold">Criar pedido POS</button>
          </div>
          <pre className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-600 overflow-auto max-h-48">{formatJson(posOrderResponse)}</pre>
        </section>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h3 className="font-bold text-slate-800">Cancelamento POS</h3>
          <input
            value={cancelOrderId}
            onChange={(e) => setCancelOrderId(e.target.value)}
            className="w-full p-2.5 border border-slate-300 rounded-lg text-sm"
            placeholder="orderId"
          />
          <div className="flex flex-wrap gap-2">
            <button onClick={handleLoadCancelReasons} className="px-3 py-2 border border-slate-200 rounded-lg text-sm font-semibold">Listar motivos</button>
            <button onClick={handleCancelOrder} className="px-3 py-2 bg-rose-600 text-white rounded-lg text-sm font-semibold">Cancelar pedido</button>
          </div>
          {cancelReasons.length > 0 && (
            <div className="grid grid-cols-1 gap-2">
              <label className="text-xs font-bold text-slate-500 uppercase">Motivos</label>
              <select
                value={cancelCode}
                onChange={(e) => setCancelCode(e.target.value)}
                className="w-full p-2.5 border border-slate-300 rounded-lg text-sm"
              >
                {cancelReasons.map((reason: any, idx) => (
                  <option key={idx} value={reason.cancelCodeId || reason.code || ''}>
                    {(reason.cancelCodeId || reason.code || '-') + ' - ' + (reason.description || reason.message || 'Motivo')}
                  </option>
                ))}
              </select>
            </div>
          )}
          <input
            value={cancelReasonText}
            onChange={(e) => setCancelReasonText(e.target.value)}
            className="w-full p-2.5 border border-slate-300 rounded-lg text-sm"
            placeholder="Motivo do cancelamento"
          />
          <input
            value={cancelCode}
            onChange={(e) => setCancelCode(e.target.value)}
            className="w-full p-2.5 border border-slate-300 rounded-lg text-sm"
            placeholder="Codigo de cancelamento"
          />
          <pre className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-600 overflow-auto max-h-48">{formatJson(cancelResponse)}</pre>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h3 className="font-bold text-slate-800">Gestao de endereco</h3>
          <input
            value={addressOrderId}
            onChange={(e) => setAddressOrderId(e.target.value)}
            className="w-full p-2.5 border border-slate-300 rounded-lg text-sm"
            placeholder="orderId"
          />
          <div className="flex flex-wrap gap-2">
            <button onClick={handleConfirmAddress} className="px-3 py-2 bg-slate-900 text-white rounded-lg text-sm font-semibold">Confirmar endereco</button>
            <button onClick={handleAcceptAddress} className="px-3 py-2 bg-emerald-600 text-white rounded-lg text-sm font-semibold">Aceitar alteracao</button>
            <button onClick={handleDenyAddress} className="px-3 py-2 bg-rose-600 text-white rounded-lg text-sm font-semibold">Rejeitar alteracao</button>
          </div>
          <label className="text-xs font-bold text-slate-500 uppercase">Solicitar alteracao</label>
          <textarea
            value={addressPayload}
            onChange={(e) => setAddressPayload(e.target.value)}
            className="w-full min-h-[160px] p-3 border border-slate-300 rounded-lg text-xs font-mono"
          />
          <button onClick={handleAddressChangeRequest} className="px-3 py-2 border border-slate-200 rounded-lg text-sm font-semibold">Enviar solicitacao</button>
          <pre className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-600 overflow-auto max-h-48">{formatJson(addressResponse)}</pre>
        </section>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <h3 className="font-bold text-slate-800">Safe Delivery</h3>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            value={safeOrderId}
            onChange={(e) => setSafeOrderId(e.target.value)}
            className="w-full p-2.5 border border-slate-300 rounded-lg text-sm"
            placeholder="orderId"
          />
          <button onClick={handleSafeDelivery} className="px-3 py-2 bg-slate-900 text-white rounded-lg text-sm font-semibold">Consultar score</button>
        </div>
        {safeResponse && safeResponse.score && (
          <div className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-sm">
            {safeResponse.score === 'LOW' ? <XCircle size={16} className="text-rose-600" /> : <CheckCircle size={16} className="text-emerald-600" />}
            <span className="font-semibold">Score: {safeResponse.score}</span>
          </div>
        )}
        <pre className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-600 overflow-auto max-h-48">{formatJson(safeResponse)}</pre>
      </section>
    </div>
  );
};

export default ShippingModule;
