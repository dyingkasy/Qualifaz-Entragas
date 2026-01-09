
import React, { useState, useEffect, useMemo } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, AreaChart, Area } from 'recharts';
import { CheckCircle, Truck, DollarSign, RefreshCw, ChefHat, AlertCircle, Settings2, List, Grid, Calendar, Wallet, TrendingUp, CreditCard, Banknote, Percent, Clock, ArrowUpRight, ArrowDownRight, ShoppingBag, LayoutDashboard, Database, Wifi, Printer } from 'lucide-react';
import { INITIAL_DRIVERS } from './constants';
import { Order, OrderStatus, ViewName, DeliveryChannel, Driver, Company, QualityIssue, User, FinanceConfig, PaymentMethod } from './types';
import Sidebar from './components/Sidebar';
import KitchenCard from './components/KitchenCard';
import IntegrationSettings from './components/IntegrationSettings';
import AuthPage from './components/AuthPage';
import QualityModule from './components/QualityModule';
import DriverModal from './components/DriverModal';
import UserManagement from './components/UserManagement';
import CompanyManagement from './components/CompanyManagement';
import ExternalApiModule from './components/ExternalApiModule';
import KanbanBoard from './components/KanbanBoard';
import ShippingTrackingModal from './components/ShippingTrackingModal';
import { DialogModal, ToastStack, type DialogConfig, type Toast, type ToastType } from './components/UiFeedback';
import IfoodWidgetManager from './components/IfoodWidgetManager';
import { fetchInitialOrders, subscribeToOrders, subscribeToCompanies, addCompanyToFirestore, updateCompanyInFirestore, deleteCompanyFromFirestore, subscribeToUsers, saveUserToFirestore, updateUserInFirestore, deleteUserFromFirestore, findUserByEmail, checkForNewOrders, subscribeToDrivers, saveDriverToFirestore, deleteDriverFromFirestore, subscribeToIssues, addIssueToFirestore, deleteIssueFromFirestore, updateIssueInFirestore, updateOrderStatusInFirestore, deleteOrderFromFirestore, setAuthContext, fetchCompanyStatus, cancelIFoodOrder, listIFoodCancellationReasons, type IFoodCancellationReason, reprintKitchenTicket, getIFoodDeliveryAvailabilities, requestIFoodDriver, cancelIFoodDriverRequest, getIFoodTracking, listOrderDisputes, listOrderEvents, listCompanyDisputes, fetchIFoodEvidence, acceptOrderDispute, rejectOrderDispute, alternativeOrderDispute } from './services/realtimeService';

type DateRange = 'TODAY' | 'YESTERDAY' | 'WEEK' | 'MONTH';

const DAY_MS = 86400000;

const getRangeBounds = (range: DateRange, baseDate = new Date()) => {
  const now = baseDate;
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  switch (range) {
    case 'TODAY': {
      return { start: todayStart, end: now.getTime() };
    }
    case 'YESTERDAY': {
      const start = todayStart - DAY_MS;
      return { start, end: todayStart };
    }
    case 'WEEK': {
      const start = todayStart - (DAY_MS * 6);
      return { start, end: now.getTime() };
    }
    case 'MONTH': {
      const start = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
      return { start, end: now.getTime() };
    }
    default:
      return { start: 0, end: now.getTime() };
  }
};

const filterOrdersByBounds = (ordersToFilter: Order[], bounds: { start: number; end: number }) => {
  const { start, end } = bounds;
  return ordersToFilter.filter((o) => {
    const orderTime = new Date(o.createdAt).getTime();
    return orderTime >= start && orderTime < end;
  });
};

const filterOrdersByRange = (ordersToFilter: Order[], range: DateRange) => {
  return filterOrdersByBounds(ordersToFilter, getRangeBounds(range));
};

type FinanceStatusFilter = 'DELIVERED' | 'DELIVERED_AND_CANCELED' | 'ALL';
type FinancePaymentFilter = 'ALL' | 'ONLINE' | 'OFFLINE' | 'UNKNOWN';
type FinanceChannelFilter = 'ALL' | DeliveryChannel;

const DEFAULT_FINANCE_CONFIG: FinanceConfig = {
  cogsPercentage: 32,
  channelFees: {
    [DeliveryChannel.IFOOD]: 23.0,
    [DeliveryChannel.KEETA]: 18.0,
    [DeliveryChannel.NINETYNINE]: 12.0,
    [DeliveryChannel.ANOTAAI]: 0.0,
    [DeliveryChannel.OWN_APP]: 2.5
  }
};

const parsePaymentValue = (value: any) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const normalized = value.replace(/\./g, '').replace(',', '.').trim();
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
};

const getPaymentInfo = (order: Order) => {
  const payment = order.payment && typeof order.payment === 'object' ? (order.payment as any) : null;
  let prepaid = 0;
  let pending = 0;

  if (payment) {
    prepaid = parsePaymentValue(payment.prepaid ?? payment.paid ?? payment.totalPaid ?? payment.prepaidValue ?? 0);
    pending = parsePaymentValue(payment.pending ?? payment.toPay ?? payment.pendingValue ?? 0);
  }

  const method = String(order.paymentMethod || '').toUpperCase();
  if (!payment) {
    if (method === 'ONLINE') prepaid = order.totalAmount;
    if (method === 'CASH' || method === 'CARD_MACHINE') pending = order.totalAmount;
  }

  return { prepaid, pending, method, payment };
};

const normalizePaymentBucket = (order: Order): FinancePaymentFilter => {
  const info = getPaymentInfo(order);
  if (info.prepaid > 0) return 'ONLINE';
  if (info.pending > 0) return 'OFFLINE';

  const method = info.method;
  if (method === 'ONLINE') return 'ONLINE';
  if (method === 'CASH' || method === 'CARD_MACHINE') return 'OFFLINE';

  const methods = Array.isArray(info.payment?.methods) ? info.payment.methods : [];
  const hasOnline = methods.some((m: any) => {
    const type = String(m?.type || '').toUpperCase();
    const name = String(m?.method || '').toUpperCase();
    return (
      type.includes('ONLINE') ||
      name.includes('ONLINE') ||
      type.includes('PIX') ||
      name.includes('PIX') ||
      type.includes('APP') ||
      name.includes('APP') ||
      type.includes('DIGITAL') ||
      name.includes('DIGITAL') ||
      type.includes('PREPAID') ||
      name.includes('PREPAID') ||
      type.includes('CREDIT') ||
      name.includes('CREDIT') ||
      type.includes('DEBIT') ||
      name.includes('DEBIT')
    );
  });
  const hasOffline = methods.some((m: any) => {
    const type = String(m?.type || '').toUpperCase();
    const name = String(m?.method || '').toUpperCase();
    return (
      type.includes('CASH') ||
      name.includes('CASH') ||
      type.includes('MONEY') ||
      name.includes('MONEY') ||
      type.includes('CARD_MACHINE') ||
      name.includes('CARD_MACHINE') ||
      type.includes('POS') ||
      name.includes('POS') ||
      type.includes('PENDING') ||
      name.includes('PENDING')
    );
  });
  if (hasOnline && !hasOffline) return 'ONLINE';
  if (hasOffline && !hasOnline) return 'OFFLINE';
  if (hasOnline) return 'ONLINE';
  if (hasOffline) return 'OFFLINE';

  return 'UNKNOWN';
};

const getCompanyStatusMeta = (status: string) => {
  const normalized = String(status || '').toUpperCase();
  switch (normalized) {
    case 'OK':
      return { label: 'Aberto', pill: 'bg-emerald-100 text-emerald-700' };
    case 'WARNING':
      return { label: 'Restrito', pill: 'bg-amber-100 text-amber-700' };
    case 'CLOSED':
      return { label: 'Fechado', pill: 'bg-slate-200 text-slate-700' };
    case 'ERROR':
      return { label: 'Erro', pill: 'bg-rose-100 text-rose-700' };
    case 'LOCAL':
      return { label: 'Local', pill: 'bg-slate-100 text-slate-600' };
    default:
      return { label: 'Desconhecido', pill: 'bg-slate-100 text-slate-500' };
  }
};

function App() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [dialogConfig, setDialogConfig] = useState<DialogConfig | null>(null);
  const [dialogInput, setDialogInput] = useState<string>('');
  const dialogResolveRef = React.useRef<((value: any) => void) | null>(null);

  // Global App State (Companies now start empty and fill from DB)
  const [companies, setCompanies] = useState<Company[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>('');
  const [users, setUsers] = useState<User[]>([]);
  
  const [currentView, setCurrentView] = useState<ViewName>(() => {
    const saved = localStorage.getItem('dh_view');
    const allowed: ViewName[] = ['DASHBOARD','ORDERS','KITCHEN','EXPEDITION','FINISHED','KANBAN','FINANCE','QUALITY','NEGOTIATIONS','SETTINGS','API_EXTERNA','USERS','COMPANIES'];
    return saved && allowed.includes(saved as ViewName) ? (saved as ViewName) : 'DASHBOARD';
  });
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isDriverModalOpen, setIsDriverModalOpen] = useState(false);
  const [kitchenViewMode, setKitchenViewMode] = useState<'CARDS' | 'SUMMARY'>('CARDS');
  const [isSimulatingOrder, setIsSimulatingOrder] = useState(false);
  
  const [financeDateRange, setFinanceDateRange] = useState<DateRange>('TODAY');
  const [financeConfig, setFinanceConfig] = useState<FinanceConfig>(DEFAULT_FINANCE_CONFIG);
  const [financeFilters, setFinanceFilters] = useState<{
    status: FinanceStatusFilter;
    channel: FinanceChannelFilter;
    payment: FinancePaymentFilter;
  }>({
    status: 'DELIVERED',
    channel: 'ALL',
    payment: 'ALL'
  });
  const [financeSaving, setFinanceSaving] = useState(false);

  const [orders, setOrders] = useState<Order[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>(INITIAL_DRIVERS);
  const [issues, setIssues] = useState<QualityIssue[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [shippingTrackingOpen, setShippingTrackingOpen] = useState(false);
  const [shippingTrackingLoading, setShippingTrackingLoading] = useState(false);
  const [shippingTrackingError, setShippingTrackingError] = useState<string | null>(null);
  const [shippingTrackingData, setShippingTrackingData] = useState<any | null>(null);
  const [shippingTrackingOrderLabel, setShippingTrackingOrderLabel] = useState<string>('');
  const [shippingTrackingOrderId, setShippingTrackingOrderId] = useState<string>('');
  const [cancelModalOrder, setCancelModalOrder] = useState<Order | null>(null);
  const CANCEL_REASONS = [
    { code: 'CUSTOMER_REQUEST', label: 'Solicitado pelo cliente' },
    { code: 'OUT_OF_STOCK', label: 'Produto sem estoque' },
    { code: 'KITCHEN_ISSUE', label: 'Falha na producao' },
    { code: 'DELIVERY_ISSUE', label: 'Problema na entrega' },
    { code: 'PAYMENT_ISSUE', label: 'Pagamento nao confirmado' },
    { code: 'CANCELED_BY_MERCHANT', label: 'Cancelado pelo estabelecimento' },
  ];
  const [cancelReason, setCancelReason] = useState(CANCEL_REASONS[0].code);
  const [ifoodCancelReasons, setIfoodCancelReasons] = useState<IFoodCancellationReason[]>([]);
  const [ifoodCancelLoading, setIfoodCancelLoading] = useState(false);
  const [orderDisputes, setOrderDisputes] = useState<any[]>([]);
  const [disputeLoading, setDisputeLoading] = useState(false);
  const [disputeError, setDisputeError] = useState<string | null>(null);
  const [orderEvents, setOrderEvents] = useState<any[]>([]);
  const [orderEventsLoading, setOrderEventsLoading] = useState(false);
  const [orderEventsError, setOrderEventsError] = useState<string | null>(null);
  const [disputeForms, setDisputeForms] = useState<Record<string, any>>({});
  const [companyDisputes, setCompanyDisputes] = useState<any[]>([]);
  const [companyDisputeLoading, setCompanyDisputeLoading] = useState(false);
  const [companyDisputeError, setCompanyDisputeError] = useState<string | null>(null);
  const [evidencePreviews, setEvidencePreviews] = useState<Record<string, string>>({});
  const [evidenceLoading, setEvidenceLoading] = useState<Record<string, boolean>>({});
  const [evidenceErrors, setEvidenceErrors] = useState<Record<string, string>>({});
  const evidencePreviewsRef = React.useRef<Record<string, string>>({});
  const [deletePassword, setDeletePassword] = useState<string>(() => localStorage.getItem('dh_delete_password') || '');
  const [showDeletePrompt, setShowDeletePrompt] = useState<{ orderId: string } | null>(null);
  const [assignDriverOrder, setAssignDriverOrder] = useState<Order | null>(null);
  const [assignDriverId, setAssignDriverId] = useState<string>('');
  const apiToken = import.meta.env.VITE_API_TOKEN || 'changeme';
  const [companyStatus, setCompanyStatus] = useState<string>('Desconhecido');
  const [companyStatusMessage, setCompanyStatusMessage] = useState<string>('');

  const dismissToast = (id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  };

  const pushToast = (type: ToastType, message: string, title?: string) => {
    const id = `toast_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    setToasts(prev => [...prev, { id, type, title, message }]);
    window.setTimeout(() => dismissToast(id), 5000);
  };

  const openShippingTracking = async (order: Order) => {
    setShippingTrackingOpen(true);
    setShippingTrackingLoading(true);
    setShippingTrackingError(null);
    setShippingTrackingOrderLabel(`${order.displayId || order.id} • ${order.customerName || 'Cliente'}`);
    setShippingTrackingOrderId(order.id);
    try {
      const track: any = await getIFoodTracking(order.id);
      setShippingTrackingData(track || {});
    } catch (e: any) {
      setShippingTrackingError(e?.message || 'Falha ao buscar tracking.');
      setShippingTrackingData(null);
    } finally {
      setShippingTrackingLoading(false);
    }
  };

  const refreshShippingTracking = async () => {
    const orderId = String(shippingTrackingOrderId || '').trim();
    if (!orderId) return;
    setShippingTrackingLoading(true);
    setShippingTrackingError(null);
    try {
      const track: any = await getIFoodTracking(orderId);
      setShippingTrackingData(track || {});
    } catch (e: any) {
      setShippingTrackingError(e?.message || 'Falha ao buscar tracking.');
      setShippingTrackingData(null);
    } finally {
      setShippingTrackingLoading(false);
    }
  };

  const closeDialog = (resolvedValue: any) => {
    const resolve = dialogResolveRef.current;
    dialogResolveRef.current = null;
    setDialogConfig(null);
    setDialogInput('');
    if (resolve) resolve(resolvedValue);
  };

  const uiAlert = async (title: string, message?: string) => {
    return new Promise<void>((resolve) => {
      dialogResolveRef.current = resolve;
      setDialogConfig({ kind: 'alert', title, message, confirmText: 'OK' });
    });
  };

  const uiConfirm = async (title: string, message?: string, confirmText = 'Confirmar', cancelText = 'Cancelar') => {
    return new Promise<boolean>((resolve) => {
      dialogResolveRef.current = resolve;
      setDialogConfig({ kind: 'confirm', title, message, confirmText, cancelText });
    });
  };

  const uiPrompt = async (title: string, message: string, options?: { placeholder?: string; label?: string; inputType?: string; confirmText?: string }) => {
    return new Promise<string | null>((resolve) => {
      dialogResolveRef.current = resolve;
      setDialogInput('');
      setDialogConfig({
        kind: 'prompt',
        title,
        message,
        inputLabel: options?.label,
        inputPlaceholder: options?.placeholder,
        inputType: options?.inputType || 'text',
        confirmText: options?.confirmText || 'Confirmar',
        cancelText: 'Cancelar'
      });
    });
  };

  useEffect(() => {
    localStorage.setItem('dh_view', currentView);
  }, [currentView]);

  useEffect(() => {
    return () => {
      Object.values(evidencePreviewsRef.current).forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  // --- Persisted auth bootstrap ---
  useEffect(() => {
    const saved = localStorage.getItem('dh_auth');
    if (!saved) return;
    try {
      const parsed = JSON.parse(saved);
      if (parsed.user) {
        setCurrentUser(parsed.user);
        setSelectedCompanyId(parsed.companyId || '');
        setIsAuthenticated(true);
      }
    } catch (err) {
      console.error('Failed to parse saved auth', err);
    }
  }, []);
  
  const playNotificationSound = () => {
    try {
      const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContext) return;
      const audioCtx = new AudioContext();
      const oscillator = audioCtx.createOscillator();
      const gainNode = audioCtx.createGain();
      oscillator.connect(gainNode);
      gainNode.connect(audioCtx.destination);
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(500, audioCtx.currentTime); 
      gainNode.gain.setValueAtTime(0.1, audioCtx.currentTime);
      oscillator.start();
      gainNode.gain.exponentialRampToValueAtTime(0.00001, audioCtx.currentTime + 0.5);
      oscillator.stop(audioCtx.currentTime + 0.5);
    } catch (e) {
      console.warn("Audio Context blocked", e);
    }
  };

  // --- Initialize Data Sync (Runs only AFTER User Logs In) ---
  useEffect(() => {
    if (!isAuthenticated) return;
    if (!selectedCompanyId) return;

    let unsubscribeCompanies: (() => void) | undefined;
    
    const startDataSync = async () => {
        setIsLoading(true);
        
        // Subscribe to companies
        unsubscribeCompanies = subscribeToCompanies(selectedCompanyId, (newCompanies) => {
            setCompanies(newCompanies);
            // Select first company if none selected and not just starting
            if (newCompanies.length > 0) {
                // If user is logged in, try to select their assigned company
                if (currentUser && currentUser.companyId !== 'default' && newCompanies.some(c => c.id === currentUser.companyId)) {
                    setSelectedCompanyId(currentUser.companyId);
                } else {
                    setSelectedCompanyId(prev => {
                       if (!prev) return newCompanies[0].id;
                       const stillExists = newCompanies.find(c => c.id === prev);
                       return stillExists ? prev : newCompanies[0].id;
                    });
                }
            }
            setIsLoading(false);
        });
    };

    startDataSync();

    return () => {
        if (unsubscribeCompanies) unsubscribeCompanies();
    };
  }, [isAuthenticated, currentUser, selectedCompanyId]); // Added selectedCompanyId dependency

  useEffect(() => {
    if (isAuthenticated && selectedCompanyId) {
      setAuthContext(apiToken, selectedCompanyId);
    }
  }, [isAuthenticated, selectedCompanyId]);

  useEffect(() => {
    if (!isAuthenticated || !selectedCompanyId) return;
    let stopped = false;
    const loadStatus = async () => {
      try {
        const data = await fetchCompanyStatus(selectedCompanyId);
        const payload = Array.isArray(data) ? data[0] : data;
        const nextStatus = (payload?.state || payload?.status || '').toString().toUpperCase();
        const nextMessage = String(payload?.message?.title || '').trim();
        setCompanyStatus(nextStatus || 'Desconhecido');
        setCompanyStatusMessage(nextMessage);
      } catch (e) {
        setCompanyStatus('Desconhecido');
        setCompanyStatusMessage('');
      }
    };
    loadStatus();
    const interval = setInterval(() => { if (!stopped) loadStatus(); }, 30000);
    return () => { stopped = true; clearInterval(interval); };
  }, [isAuthenticated, selectedCompanyId]);

  // --- 3. Sync Users ---
  useEffect(() => {
      if (!selectedCompanyId || !isAuthenticated) return;
      
      const unsubscribeUsers = subscribeToUsers(selectedCompanyId, (fetchedUsers) => {
          setUsers(fetchedUsers);
      });

      return () => unsubscribeUsers();
  }, [selectedCompanyId, isAuthenticated]);

  // Fallback polling to evitar precisar recarregar página (re-sync a cada 10s)
  useEffect(() => {
    if (!selectedCompanyId || !isAuthenticated) return;
    const interval = setInterval(async () => {
      try {
        const fresh = await fetchInitialOrders(selectedCompanyId);
        setOrders(fresh);
      } catch (e) {
        console.error('Periodic refresh failed', e);
      }
    }, 10000);
    return () => clearInterval(interval);
  }, [selectedCompanyId, isAuthenticated]);

  // --- Drivers ---
  useEffect(() => {
    if (!selectedCompanyId || !isAuthenticated) return;
    const unsubscribeDrivers = subscribeToDrivers(selectedCompanyId, (fetchedDrivers) => {
      setDrivers(fetchedDrivers);
    });
    return () => unsubscribeDrivers();
  }, [selectedCompanyId, isAuthenticated]);

  // --- Issues ---
  useEffect(() => {
    if (!selectedCompanyId || !isAuthenticated) return;
    const unsubscribeIssues = subscribeToIssues(selectedCompanyId, (fetchedIssues) => {
      setIssues(fetchedIssues);
    });
    return () => unsubscribeIssues();
  }, [selectedCompanyId, isAuthenticated]);

  // --- 4. Realtime Orders Connection (Dependent on Company) ---
  useEffect(() => {
    if (!isAuthenticated || !selectedCompanyId) {
        // Only set loading false if we are not waiting for initial auth
        if (!isAuthenticated) setIsLoading(false); 
        return;
    }

    let unsubscribeOrders: () => void;

    const initConnection = async () => {
      setIsLoading(true);
      setOrders([]); 
      setIssues([]); 
      
      try {
        const initialData = await fetchInitialOrders(selectedCompanyId);
        setOrders(initialData);

        unsubscribeOrders = subscribeToOrders(selectedCompanyId, (newOrder) => {
          playNotificationSound();
          setOrders(prev => {
             const exists = prev.find(o => o.id === newOrder.id);
             if (exists) {
                return prev.map(o => o.id === newOrder.id ? newOrder : o);
             }
             return [newOrder, ...prev];
          });
        });
      } catch (error) {
        console.error("Connection failed", error);
      } finally {
        setIsLoading(false);
      }
    };

    initConnection();

    return () => {
      if (unsubscribeOrders) unsubscribeOrders();
    };
  }, [selectedCompanyId, isAuthenticated]);

  const currentCompany = companies.find(c => c.id === selectedCompanyId) || companies[0];

  useEffect(() => {
    if (!currentCompany) return;
    setFinanceConfig(currentCompany.financeConfig || DEFAULT_FINANCE_CONFIG);
  }, [currentCompany?.id]);

  const companyOrders = orders; 
  const companyIssues = issues.filter(i => i.companyId === selectedCompanyId);
  const companyDrivers = drivers.filter(d => d.companyId === selectedCompanyId);
  const companyUsers = users.filter(u => u.companyId === selectedCompanyId);
  const finishedOrders = companyOrders.filter(o => o.status === OrderStatus.DELIVERED || o.status === OrderStatus.CANCELED);

  const pendingOrders = companyOrders.filter(o => o.status === OrderStatus.PENDING);
  const kitchenOrders = companyOrders.filter(o => o.status === OrderStatus.PREPARING);
  const readyOrders = companyOrders.filter(o => o.status === OrderStatus.READY);
  const activeOrders = companyOrders.filter(o => o.status !== OrderStatus.DELIVERED && o.status !== OrderStatus.CANCELED);

  const latestOrderUpdate = useMemo(() => {
    return companyOrders.reduce((acc, order) => {
      const ts = Number(order.updatedAt ?? order.createdAt ?? 0);
      return ts > acc ? ts : acc;
    }, 0);
  }, [companyOrders]);

  const financeRangeBounds = useMemo(() => {
    return getRangeBounds(financeDateRange, new Date());
  }, [financeDateRange, latestOrderUpdate]);

  const applyFinanceFilters = (ordersToFilter: Order[]) => {
    let list = ordersToFilter;
    if (financeFilters.status === 'DELIVERED') {
      list = list.filter((o) => o.status === OrderStatus.DELIVERED);
    } else if (financeFilters.status === 'DELIVERED_AND_CANCELED') {
      list = list.filter((o) => o.status === OrderStatus.DELIVERED || o.status === OrderStatus.CANCELED);
    }
    if (financeFilters.channel !== 'ALL') {
      list = list.filter((o) => o.channel === financeFilters.channel);
    }
    if (financeFilters.payment !== 'ALL') {
      list = list.filter((o) => normalizePaymentBucket(o) === financeFilters.payment);
    }
    return list;
  };

  const financeBaseOrders = useMemo(() => {
    return filterOrdersByBounds(companyOrders, financeRangeBounds);
  }, [companyOrders, financeRangeBounds]);

  const financeFilteredOrders = useMemo(() => {
    return applyFinanceFilters(financeBaseOrders);
  }, [financeBaseOrders, financeFilters]);

  const financePreviousBounds = useMemo(() => {
    const span = financeRangeBounds.end - financeRangeBounds.start;
    return { start: financeRangeBounds.start - span, end: financeRangeBounds.start };
  }, [financeRangeBounds]);

  const financePreviousOrders = useMemo(() => {
    return applyFinanceFilters(filterOrdersByBounds(companyOrders, financePreviousBounds));
  }, [companyOrders, financePreviousBounds, financeFilters]);

  const financeTrendData = useMemo(() => {
    const buckets: { key: string; name: string; value: number }[] = [];
    const startDay = new Date(financeRangeBounds.start);
    const endDay = new Date(financeRangeBounds.end);
    const days = Math.max(1, Math.ceil((endDay.getTime() - startDay.getTime()) / DAY_MS));

    for (let i = 0; i < days; i += 1) {
      const d = new Date(startDay.getFullYear(), startDay.getMonth(), startDay.getDate() + i);
      const key = d.toISOString().slice(0, 10);
      const name = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
      buckets.push({ key, name, value: 0 });
    }

    const totals = new Map(buckets.map((b) => [b.key, b]));
    financeFilteredOrders.forEach((order) => {
      const d = new Date(order.createdAt);
      const key = d.toISOString().slice(0, 10);
      const bucket = totals.get(key);
      if (bucket) bucket.value += order.totalAmount;
    });

    return buckets;
  }, [financeFilteredOrders, financeRangeBounds]);

  const handleLogin = async (data: { name: string; email: string; companyName?: string; isRegistering: boolean }): Promise<{ success: boolean; message?: string }> => {
    setIsLoading(true);

    if (data.isRegistering) {
        const newCompanyId = `company_${Date.now()}`;
        const newCompany: Company = {
            id: newCompanyId,
            name: data.companyName || 'Minha Empresa',
            isActive: true,
            integrations: []
        };
        setAuthContext(apiToken, newCompanyId);
        await addCompanyToFirestore(newCompany);

        const newUserId = `user_${Date.now()}`;
        const newUser: User = {
            id: newUserId,
            name: data.name,
            email: data.email,
            role: 'ADMIN',
            companyId: newCompanyId,
            permissions: ['DASHBOARD', 'ORDERS', 'KITCHEN', 'EXPEDITION', 'FINISHED', 'KANBAN', 'FINANCE', 'QUALITY', 'NEGOTIATIONS', 'SETTINGS', 'USERS', 'COMPANIES'],
            createdAt: Date.now()
        };
        await saveUserToFirestore(newUser);

        setCompanies(prev => [...prev, newCompany]);
        setSelectedCompanyId(newCompanyId);
        setCurrentUser(newUser);
        setIsAuthenticated(true);
        setIsLoading(false);
        localStorage.setItem('dh_auth', JSON.stringify({ user: newUser, companyId: newCompanyId }));
        return { success: true };

    } else {
        const existingUser = await findUserByEmail(data.email);

        if (existingUser) {
            setAuthContext(apiToken, existingUser.companyId);
            setCurrentUser(existingUser);
            setSelectedCompanyId(existingUser.companyId);
            setIsAuthenticated(true);
            setIsLoading(false);
            localStorage.setItem('dh_auth', JSON.stringify({ user: existingUser, companyId: existingUser.companyId }));
            return { success: true };
        } else {
            setIsLoading(false);
            return { success: false, message: 'E-mail ou senha inválidos. Confira os dados e tente novamente.' };
        }
    }
  };

  const handleAddUser = async (newUser: Omit<User, 'id' | 'createdAt'>) => {
      if (!currentUser) return;
      const primaryCompany = newUser.companyId || newUser.allowedCompanies?.[0] || currentUser.companyId;
      const user: User = {
          ...newUser,
          id: `user_${Date.now()}`,
          companyId: primaryCompany,
          createdAt: Date.now()
      };
      await saveUserToFirestore(user);
  };

  const handleUpdateUser = async (user: User) => {
      await updateUserInFirestore(user);
  };

  const handleDeleteUser = async (userId: string) => {
      await deleteUserFromFirestore(userId);
  };

  const handleLogout = () => {
    localStorage.removeItem('dh_auth');
    setIsAuthenticated(false);
    setCurrentUser(null);
    setCompanies([]);
    setUsers([]);
    setOrders([]);
    setIssues([]);
    setDrivers([]);
    setSelectedCompanyId('');
    setCurrentView('DASHBOARD');
    setAuthContext('', '');
  };

  const handleAddCompany = async (newCompanyData: Omit<Company, 'id' | 'integrations'>) => {
    const id = `company_${Date.now()}`;
    const newCompany: Company = {
        ...newCompanyData,
        id,
        integrations: []
    };
    await addCompanyToFirestore(newCompany);
  };

  const handleUpdateCompany = async (updatedCompany: Company) => {
    await updateCompanyInFirestore(updatedCompany);
  };

  const isFinanceConfigDirty = () => {
    const base = currentCompany?.financeConfig || DEFAULT_FINANCE_CONFIG;
    const channels = Object.values(DeliveryChannel);
    if (Number(base.cogsPercentage) !== Number(financeConfig.cogsPercentage)) return true;
    for (const channel of channels) {
      const a = Number(base.channelFees?.[channel] ?? 0);
      const b = Number(financeConfig.channelFees?.[channel] ?? 0);
      if (a !== b) return true;
    }
    return false;
  };

  const handleSaveFinanceConfig = async () => {
    if (!currentCompany) return;
    setFinanceSaving(true);
    try {
      await updateCompanyInFirestore({
        ...currentCompany,
        financeConfig: {
          cogsPercentage: Number(financeConfig.cogsPercentage) || 0,
          channelFees: { ...financeConfig.channelFees }
        }
      });
      pushToast('success', 'Parâmetros financeiros atualizados.');
    } catch (e: any) {
      pushToast('error', e?.message || 'Falha ao salvar parâmetros financeiros.');
    } finally {
      setFinanceSaving(false);
    }
  };
  
  const handleDeleteCompany = async (companyId: string) => {
     await deleteCompanyFromFirestore(companyId);
  };

  const isIFoodLogistics = (order?: Order | null) => {
    if (!order) return false;
    if (order.channel !== DeliveryChannel.IFOOD) return false;
    const deliveredBy = String(order.deliveredBy || '').toUpperCase();
    return deliveredBy === 'IFOOD' && order.isPickup !== true;
  };

  const updateStatus = async (orderId: string, newStatus: OrderStatus) => {
    const target = orders.find(o => o.id === orderId);
    let deliveryCode: string | undefined;
    if (newStatus === OrderStatus.DELIVERED && target?.channel === DeliveryChannel.IFOOD) {
      if (isIFoodLogistics(target)) {
        pushToast('warning', 'Para pedidos com logística iFood, o status de entrega é atualizado automaticamente pelo iFood.');
        return;
      }
      const deliveredBy = String(target?.deliveredBy || '').toUpperCase();
      const canFinalize = target?.isPickup === true || deliveredBy === 'MERCHANT';
      if (!canFinalize) {
        pushToast('warning', 'Este pedido não utiliza entrega própria. Aguarde a atualização automática do iFood.');
        return;
      }
      if (target?.requiresDeliveryCode === true) {
        const hint = target?.deliveryDropCode ? `PIN: ${target.deliveryDropCode}` : 'Informe o PIN do cliente.';
        const pin = await uiPrompt(
          'Finalizar entrega',
          `Informe o PIN do cliente para finalizar a entrega. ${hint}`,
          { label: 'PIN', placeholder: 'Digite o PIN', inputType: 'password', confirmText: 'Finalizar' }
        );
        deliveryCode = String(pin || '').trim();
        if (!deliveryCode) {
          pushToast('warning', 'Informe o PIN para finalizar a entrega.');
          return;
        }
      }
    }
    const prevStatus = target?.status;
    setOrders(prevOrders => prevOrders.map(order => order.id === orderId ? { ...order, status: newStatus } : order));
    const items = target ? target.items : undefined;
    try {
      await updateOrderStatusInFirestore(orderId, newStatus, items, target?.driverId, deliveryCode);
      if (newStatus === OrderStatus.DELIVERED) {
        releaseDriver(target?.driverId);
      }
    } catch (err: any) {
      console.error('Failed to persist status', err);
      pushToast('error', err?.message || 'Falha ao atualizar o status.');
      if (prevStatus) {
        setOrders(prevOrders => prevOrders.map(order => order.id === orderId ? { ...order, status: prevStatus } : order));
      }
    }
  };

  const loadOrderDisputes = async (orderId: string) => {
    setDisputeLoading(true);
    setDisputeError(null);
    try {
      const list = await listOrderDisputes(orderId);
      const normalized = Array.isArray(list) ? list : [];
      setOrderDisputes(normalized);
      seedDisputeForms(normalized);
    } catch (e: any) {
      setDisputeError(e?.message || 'Falha ao carregar negociacoes.');
      setOrderDisputes([]);
    } finally {
      setDisputeLoading(false);
    }
  };

  const loadOrderEvents = async (orderId: string) => {
    setOrderEventsLoading(true);
    setOrderEventsError(null);
    try {
      const list = await listOrderEvents(orderId, 200);
      const normalized = Array.isArray(list) ? list : [];
      const sorted = [...normalized].sort((a: any, b: any) => {
        const aTime = Number(a?.createdAt || 0);
        const bTime = Number(b?.createdAt || 0);
        return bTime - aTime;
      });
      setOrderEvents(sorted);
    } catch (e: any) {
      setOrderEventsError(e?.message || 'Falha ao carregar eventos.');
      setOrderEvents([]);
    } finally {
      setOrderEventsLoading(false);
    }
  };

  const loadCompanyDisputes = async () => {
    if (!selectedCompanyId || selectedCompanyId === 'all') {
      setCompanyDisputeLoading(false);
      setCompanyDisputeError('Selecione uma empresa para carregar as negociacoes.');
      setCompanyDisputes([]);
      return;
    }
    setCompanyDisputeLoading(true);
    setCompanyDisputeError(null);
    try {
      const list = await listCompanyDisputes();
      const normalized = Array.isArray(list) ? list : [];
      setCompanyDisputes(normalized);
      seedDisputeForms(normalized);
    } catch (e: any) {
      setCompanyDisputeError(e?.message || 'Falha ao carregar negociacoes.');
      setCompanyDisputes([]);
    } finally {
      setCompanyDisputeLoading(false);
    }
  };

  const seedDisputeForms = (list: any[]) => {
    setDisputeForms((prev) => {
      const next = { ...prev };
      list.forEach((d: any) => {
        if (!d?.id || next[d.id]) return;
        next[d.id] = {
          acceptReason: '',
          acceptDetailReason: '',
          rejectReason: '',
          alternativeId: '',
          alternativeType: '',
          alternativeAmount: '',
          alternativeTime: '',
          alternativeTimeReason: ''
        };
      });
      return next;
    });
  };

  const normalizeAlternativeType = (value: string) => {
    const raw = String(value || '').trim().toUpperCase();
    if (raw === 'ADDTIONAL_TIME') return 'ADDITIONAL_TIME';
    return raw;
  };

  const getDisputeAlternatives = (dispute: any) => {
    const meta = dispute?.dispute || {};
    if (Array.isArray(meta?.alternatives)) return meta.alternatives;
    if (Array.isArray(meta?.disputeAlternatives)) return meta.disputeAlternatives;
    return [];
  };

  const getDisputeAcceptReasons = (dispute: any) => {
    const meta = dispute?.dispute || {};
    const inner = meta?.metadata || {};
    const list = Array.isArray(inner?.acceptCancellationReasons)
      ? inner.acceptCancellationReasons
      : (Array.isArray(meta?.acceptCancellationReasons) ? meta.acceptCancellationReasons : []);
    return list || [];
  };

  const getDisputeHandshakeType = (dispute: any) => {
    const meta = dispute?.dispute || {};
    return String(dispute?.handshakeType || meta?.handshakeType || '').trim().toUpperCase();
  };

  const refreshDisputesAfterAction = () => {
    if (selectedOrder) loadOrderDisputes(selectedOrder.id);
    if (currentView === 'NEGOTIATIONS') loadCompanyDisputes();
  };

  const updateDisputeForm = (disputeId: string, patch: Record<string, any>) => {
    setDisputeForms((prev) => ({
      ...prev,
      [disputeId]: { ...(prev[disputeId] || {}), ...patch }
    }));
  };

  const loadEvidencePreview = async (url: string) => {
    const targetUrl = String(url || '').trim();
    if (!targetUrl) return;
    if (evidenceLoading[targetUrl]) return;
    setEvidenceLoading((prev) => ({ ...prev, [targetUrl]: true }));
    setEvidenceErrors((prev) => ({ ...prev, [targetUrl]: '' }));
    try {
      const blob = await fetchIFoodEvidence(targetUrl);
      const objectUrl = URL.createObjectURL(blob);
      setEvidencePreviews((prev) => {
        const next = { ...prev, [targetUrl]: objectUrl };
        const prevUrl = evidencePreviewsRef.current[targetUrl];
        if (prevUrl && prevUrl !== objectUrl) {
          URL.revokeObjectURL(prevUrl);
        }
        evidencePreviewsRef.current = next;
        return next;
      });
    } catch (e: any) {
      setEvidenceErrors((prev) => ({ ...prev, [targetUrl]: e?.message || 'Falha ao carregar evidencia.' }));
    } finally {
      setEvidenceLoading((prev) => ({ ...prev, [targetUrl]: false }));
    }
  };

  const handleAcceptDispute = async (dispute: any) => {
    if (!dispute?.id) return;
    const form = disputeForms[dispute.id] || {};
    const acceptReasons = getDisputeAcceptReasons(dispute);
    if (Array.isArray(acceptReasons) && acceptReasons.length > 0 && !form.acceptReason) {
      pushToast('warning', 'Selecione o motivo de aceite.');
      return;
    }
    const detailReason = String(form.acceptDetailReason || '').trim();
    if (detailReason.length > 250) {
      pushToast('warning', 'Detalhe do aceite deve ter ate 250 caracteres.');
      return;
    }
    try {
      await acceptOrderDispute(dispute.id, {
        reason: form.acceptReason || undefined,
        detailReason: detailReason || undefined
      });
      pushToast('success', 'Negociacao aceita.');
      refreshDisputesAfterAction();
    } catch (e: any) {
      pushToast('error', e?.message || 'Falha ao aceitar negociacao.');
    }
  };

  const handleRejectDispute = async (dispute: any) => {
    if (!dispute?.id) return;
    const form = disputeForms[dispute.id] || {};
    const handshakeType = getDisputeHandshakeType(dispute);
    if (handshakeType === 'DELAY') {
      pushToast('warning', 'Negociacoes DELAY nao permitem rejeicao.');
      return;
    }
    if (!form.rejectReason) {
      pushToast('warning', 'Informe o motivo da rejeicao.');
      return;
    }
    const rejectReason = String(form.rejectReason || '').trim();
    if (rejectReason.length > 250) {
      pushToast('warning', 'Motivo da rejeicao deve ter ate 250 caracteres.');
      return;
    }
    try {
      await rejectOrderDispute(dispute.id, { reason: rejectReason });
      pushToast('success', 'Negociacao rejeitada.');
      refreshDisputesAfterAction();
    } catch (e: any) {
      pushToast('error', e?.message || 'Falha ao rejeitar negociacao.');
    }
  };

  const handleAlternativeDispute = async (dispute: any) => {
    if (!dispute?.id) return;
    const form = disputeForms[dispute.id] || {};
    const alternatives = getDisputeAlternatives(dispute);
    if (!form.alternativeId) {
      pushToast('warning', 'Selecione uma alternativa.');
      return;
    }
    const selectedAlt = alternatives.find((alt: any) => String(alt?.id || '') === String(form.alternativeId));
    if (!selectedAlt) {
      pushToast('warning', 'Alternativa invalida.');
      return;
    }
    const altType = normalizeAlternativeType(selectedAlt?.type || form.alternativeType);
    if (!altType) {
      pushToast('warning', 'Informe o tipo da alternativa.');
      return;
    }
    let payload: any = { type: altType };
    if (altType === 'REFUND' || altType === 'BENEFIT') {
      const amountValue = Number(form.alternativeAmount);
      if (!Number.isFinite(amountValue) || amountValue <= 0) {
        pushToast('warning', 'Informe o valor da proposta.');
        return;
      }
      const maxValue = Number(selectedAlt?.metadata?.maxAmount?.value);
      if (Number.isFinite(maxValue) && amountValue > maxValue) {
        pushToast('warning', 'Valor acima do maximo permitido.');
        return;
      }
      payload = {
        type: altType,
        metadata: {
          amount: {
            value: String(amountValue),
            currency: 'BRL'
          }
        }
      };
    } else if (altType === 'ADDITIONAL_TIME') {
      const minutesValue = Number(form.alternativeTime);
      const reasonValue = String(form.alternativeTimeReason || '').trim();
      const allowedMinutes = Array.isArray(selectedAlt?.metadata?.allowedsAdditionalTimeInMinutes)
        ? selectedAlt.metadata.allowedsAdditionalTimeInMinutes.map((m: any) => Number(m))
        : [];
      const allowedReasons = Array.isArray(selectedAlt?.metadata?.allowedsAdditionalTimeReasons)
        ? selectedAlt.metadata.allowedsAdditionalTimeReasons.map((r: any) => String(r))
        : [];
      if (!Number.isFinite(minutesValue) || minutesValue <= 0 || !reasonValue) {
        pushToast('warning', 'Informe tempo e motivo da proposta.');
        return;
      }
      if (allowedMinutes.length > 0 && !allowedMinutes.includes(minutesValue)) {
        pushToast('warning', 'Tempo nao permitido para esta negociacao.');
        return;
      }
      if (allowedReasons.length > 0 && !allowedReasons.includes(reasonValue)) {
        pushToast('warning', 'Motivo nao permitido para esta negociacao.');
        return;
      }
      payload = {
        type: altType,
        metadata: {
          additionalTimeInMinutes: minutesValue,
          additionalTimeReason: reasonValue
        }
      };
    }
    try {
      await alternativeOrderDispute(dispute.id, form.alternativeId, payload);
      pushToast('success', 'Contraproposta enviada.');
      refreshDisputesAfterAction();
    } catch (e: any) {
      pushToast('error', e?.message || 'Falha ao enviar contraproposta.');
    }
  };

  const renderDisputeCard = (d: any, options?: { showOrderLink?: boolean }) => {
    const meta = d?.dispute || {};
    const metaInner = meta?.metadata || {};
    const alternatives = getDisputeAlternatives(d);
    const evidences = Array.isArray(metaInner?.evidences) ? metaInner.evidences : [];
    const items = Array.isArray(metaInner?.items) ? metaInner.items : [];
    const garnishItems = Array.isArray(metaInner?.garnishItems) ? metaInner.garnishItems : [];
    const acceptReasons = getDisputeAcceptReasons(d);
    const form = disputeForms[d.id] || {};
    const settled = String(d?.status || '').toUpperCase() !== 'OPEN';
    const handshakeType = getDisputeHandshakeType(d);
    const canReject = handshakeType !== 'DELAY';
    const selectedAlt = alternatives.find((alt: any) => String(alt?.id || '') === String(form.alternativeId));
    const altMeta = selectedAlt?.metadata || {};
    const activeAltType = normalizeAlternativeType(form.alternativeType || selectedAlt?.type);
    const allowedMinutes = Array.isArray(altMeta?.allowedsAdditionalTimeInMinutes)
      ? altMeta.allowedsAdditionalTimeInMinutes.map((m: any) => Number(m)).filter((m: any) => Number.isFinite(m))
      : [];
    const allowedReasons = Array.isArray(altMeta?.allowedsAdditionalTimeReasons)
      ? altMeta.allowedsAdditionalTimeReasons.map((r: any) => String(r))
      : [];
    const maxAmount = Number(altMeta?.maxAmount?.value);
    const showOrder = options?.showOrderLink === true;
    const order = showOrder ? orders.find((o) => o.id === d.orderId) : null;
    const settlement = d?.settlement || {};
    const settlementAlt = settlement?.selectedDisputeAlternative || {};
    const settlementAltType = normalizeAlternativeType(settlementAlt?.type);
    const settlementAmount = settlementAlt?.metadata?.amount || {};
    const settlementTime = settlementAlt?.metadata?.additionalTimeInMinutes;
    const settlementReason = settlementAlt?.metadata?.additionalTimeReason;

    return (
      <div key={d.id} className="bg-white border border-slate-200 rounded-lg p-3">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-bold text-slate-800">Dispute {String(d.id).slice(0, 8)}</p>
            <p className="text-xs text-slate-500 mt-1">
              {d?.action || meta?.action || 'acao'} | {d?.handshakeType || meta?.handshakeType || 'tipo'} | {d?.timeoutAction || meta?.timeoutAction || 'timeout'}
            </p>
            {meta?.message && <p className="text-xs text-slate-600 mt-1">Mensagem: {meta.message}</p>}
            {d?.expiresAt && <p className="text-xs text-slate-500 mt-1">Expira em: {new Date(d.expiresAt).toLocaleString('pt-BR')}</p>}
            {showOrder && (
              <div className="mt-2 text-xs text-slate-600 flex items-center gap-2">
                <span>Pedido: {order?.displayId || String(d.orderId || '').slice(0, 8)}</span>
                {order && (
                  <button
                    onClick={() => {
                      setSelectedOrder(order);
                      setCurrentView('ORDERS');
                    }}
                    className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-semibold"
                  >
                    Abrir pedido
                  </button>
                )}
              </div>
            )}
          </div>
          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${settled ? 'bg-slate-100 text-slate-600 border-slate-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>
            {settled ? (d?.status || 'SETTLED') : 'OPEN'}
          </span>
        </div>

        {!canReject && (
          <p className="mt-2 text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1">
            Negociacoes DELAY aceitam apenas "Aceitar" ou "Contraproposta".
          </p>
        )}

        {evidences.length > 0 && (
          <div className="mt-2 text-xs text-slate-600">
            Evidencias:
            <ul className="list-disc ml-4 mt-1">
              {evidences.map((ev: any, idx: number) => {
                const url = String(ev?.url || '').trim();
                const preview = url ? evidencePreviews[url] : '';
                const loading = url ? evidenceLoading[url] : false;
                const err = url ? evidenceErrors[url] : '';
                return (
                  <li key={idx} className="mt-1">
                    <div className="flex flex-col gap-1">
                      {url ? (
                        <span className="break-all">{url}</span>
                      ) : (
                        <span>{ev?.contentType || 'midia'}</span>
                      )}
                      {url && !preview && (
                        <button
                          type="button"
                          className="w-fit px-2 py-1 rounded bg-slate-100 text-slate-700 text-[11px] font-semibold"
                          onClick={() => loadEvidencePreview(url)}
                          disabled={loading}
                        >
                          {loading ? 'Carregando...' : 'Ver evidencia'}
                        </button>
                      )}
                      {err && <span className="text-[11px] text-rose-600">{err}</span>}
                      {preview && (
                        <img src={preview} alt="Evidencia" className="max-w-full rounded border border-slate-200" />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {items.length > 0 && (
          <div className="mt-2 text-xs text-slate-600">
            Itens:
            <ul className="list-disc ml-4 mt-1">
              {items.map((it: any, idx: number) => (
                <li key={idx}>{it?.name || it?.externalCode || it?.id} x{it?.quantity || 1}</li>
              ))}
            </ul>
          </div>
        )}

        {garnishItems.length > 0 && (
          <div className="mt-2 text-xs text-slate-600">
            Subitens:
            <ul className="list-disc ml-4 mt-1">
              {garnishItems.map((it: any, idx: number) => (
                <li key={idx}>{it?.externalCode || it?.id} x{it?.quantity || 1}</li>
              ))}
            </ul>
          </div>
        )}

        {settlement && Object.keys(settlement).length > 0 && (
          <div className="mt-2 text-xs text-slate-600">
            Settlement:
            <ul className="list-disc ml-4 mt-1">
              {(settlement.status || d?.status) && <li>Status: {settlement.status || d?.status}</li>}
              {settlement.reason && <li>Motivo: {settlement.reason}</li>}
              {settlementAltType && (
                <li>
                  Contraproposta: {settlementAltType}
                  {settlementAltType === 'ADDITIONAL_TIME' && settlementTime && settlementReason && (
                    <span> ({settlementTime} min, {settlementReason})</span>
                  )}
                  {(settlementAltType === 'REFUND' || settlementAltType === 'BENEFIT') && settlementAmount?.value && (
                    <span> (valor: {settlementAmount.value} {settlementAmount.currency || 'BRL'})</span>
                  )}
                </li>
              )}
            </ul>
          </div>
        )}

        {acceptReasons.length > 0 && (
          <div className="mt-3">
            <label className="block text-xs font-semibold text-slate-600 mb-1">Motivo de aceite</label>
            <select
              value={form.acceptReason || ''}
              onChange={(e) => updateDisputeForm(d.id, { acceptReason: e.target.value })}
              className="w-full p-2 border border-slate-300 rounded-lg text-xs"
              disabled={settled}
            >
              <option value="">Selecione</option>
              {acceptReasons.map((r: string) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
            <input
              value={form.acceptDetailReason || ''}
              onChange={(e) => updateDisputeForm(d.id, { acceptDetailReason: e.target.value })}
              placeholder="Detalhe (opcional)"
              className="w-full mt-2 p-2 border border-slate-300 rounded-lg text-xs"
              maxLength={250}
              disabled={settled}
            />
          </div>
        )}

        <div className="mt-3">
          <label className="block text-xs font-semibold text-slate-600 mb-1">Motivo de rejeicao</label>
          <input
            value={form.rejectReason || ''}
            onChange={(e) => updateDisputeForm(d.id, { rejectReason: e.target.value })}
            placeholder="Digite o motivo"
            className="w-full p-2 border border-slate-300 rounded-lg text-xs"
            maxLength={250}
            disabled={settled || !canReject}
          />
        </div>

        {alternatives.length > 0 && (
          <div className="mt-3">
            <label className="block text-xs font-semibold text-slate-600 mb-1">Contraproposta</label>
            <select
              value={form.alternativeId || ''}
              onChange={(e) => {
                const alt = alternatives.find((a: any) => String(a?.id) === e.target.value);
                updateDisputeForm(d.id, {
                  alternativeId: e.target.value,
                  alternativeType: normalizeAlternativeType(alt?.type || ''),
                  alternativeAmount: '',
                  alternativeTime: '',
                  alternativeTimeReason: ''
                });
              }}
              className="w-full p-2 border border-slate-300 rounded-lg text-xs"
              disabled={settled}
            >
              <option value="">Selecione alternativa</option>
              {alternatives.map((a: any) => (
                <option key={a?.id} value={a?.id}>{a?.type || a?.id}</option>
              ))}
            </select>

            {(activeAltType === 'REFUND' || activeAltType === 'BENEFIT') && (
              <>
                <input
                  value={form.alternativeAmount || ''}
                  onChange={(e) => updateDisputeForm(d.id, { alternativeAmount: e.target.value })}
                  placeholder="Valor em centavos (ex: 1500)"
                  className="w-full mt-2 p-2 border border-slate-300 rounded-lg text-xs"
                  disabled={settled}
                />
                {Number.isFinite(maxAmount) && maxAmount > 0 && (
                  <p className="text-[11px] text-slate-500 mt-1">Max: {maxAmount} centavos</p>
                )}
              </>
            )}

            {activeAltType === 'ADDITIONAL_TIME' && (
              <div className="mt-2 space-y-2">
                {allowedMinutes.length > 0 ? (
                  <select
                    value={form.alternativeTime || ''}
                    onChange={(e) => updateDisputeForm(d.id, { alternativeTime: e.target.value })}
                    className="w-full p-2 border border-slate-300 rounded-lg text-xs"
                    disabled={settled}
                  >
                    <option value="">Selecione o tempo (min)</option>
                    {allowedMinutes.map((m: number) => (
                      <option key={m} value={m}>{m} min</option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={form.alternativeTime || ''}
                    onChange={(e) => updateDisputeForm(d.id, { alternativeTime: e.target.value })}
                    placeholder="Tempo extra (min)"
                    className="w-full p-2 border border-slate-300 rounded-lg text-xs"
                    disabled={settled}
                  />
                )}
                {allowedReasons.length > 0 ? (
                  <select
                    value={form.alternativeTimeReason || ''}
                    onChange={(e) => updateDisputeForm(d.id, { alternativeTimeReason: e.target.value })}
                    className="w-full p-2 border border-slate-300 rounded-lg text-xs"
                    disabled={settled}
                  >
                    <option value="">Selecione o motivo</option>
                    {allowedReasons.map((r: string) => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={form.alternativeTimeReason || ''}
                    onChange={(e) => updateDisputeForm(d.id, { alternativeTimeReason: e.target.value })}
                    placeholder="Motivo"
                    className="w-full p-2 border border-slate-300 rounded-lg text-xs"
                    disabled={settled}
                  />
                )}
              </div>
            )}
          </div>
        )}

        <div className="mt-3 flex flex-wrap gap-2">
          <button
            onClick={() => handleAcceptDispute(d)}
            disabled={settled}
            className="px-3 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold disabled:opacity-50"
          >
            Aceitar
          </button>
          <button
            onClick={() => handleRejectDispute(d)}
            disabled={settled || !canReject}
            className="px-3 py-2 rounded-lg bg-rose-600 text-white text-xs font-bold disabled:opacity-50"
          >
            Rejeitar
          </button>
          <button
            onClick={() => handleAlternativeDispute(d)}
            disabled={settled || alternatives.length === 0}
            className="px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold disabled:opacity-50"
          >
            Contraproposta
          </button>
        </div>
      </div>
    );
  };

  const toggleItemStatus = (orderId: string, itemId: string) => {
    setOrders(prevOrders => prevOrders.map(order => {
      if (order.id !== orderId) return order;
      const updatedItems = order.items.map(item => item.id === itemId ? { ...item, completed: !item.completed } : item);
      return { ...order, items: updatedItems };
    }));
    const target = orders.find(o => o.id === orderId);
    const updatedItems = target ? target.items.map(item => item.id === itemId ? { ...item, completed: !item.completed } : item) : undefined;
    updateOrderStatusInFirestore(orderId, target?.status || OrderStatus.PENDING, updatedItems, target?.driverId).catch(err => console.error('Failed to persist items', err));
  };

  const assignDriver = async (orderId: string, driverId: string) => {
    setOrders(prev => prev.map(o => o.id === orderId ? { ...o, driverId, status: OrderStatus.DELIVERING } : o));
    const target = drivers.find(d => d.id === driverId);
    if (target) {
      const updatedDriver = { ...target, status: 'BUSY', activeOrders: target.activeOrders + 1 };
      setDrivers(prev => prev.map(d => d.id === driverId ? updatedDriver : d));
      await saveDriverToFirestore(updatedDriver);
    }
    const order = orders.find(o => o.id === orderId);
    if (order) {
      updateOrderStatusInFirestore(orderId, OrderStatus.DELIVERING, order.items, driverId).catch(err => console.error('Failed to persist driver', err));
    }
  };

  const handleAddDriver = async (newDriver: Omit<Driver, 'id' | 'status' | 'activeOrders' | 'companyId'>) => {
    const driver: Driver = {
      ...newDriver,
      id: `driver_${Date.now()}`,
      driverType: newDriver.driverType || 'FREELANCER',
      platformName: newDriver.driverType === 'PLATAFORMA' ? newDriver.platformName : undefined,
      status: 'AVAILABLE',
      activeOrders: 0,
      companyId: selectedCompanyId
    };
    setDrivers(prev => [...prev, driver]);
    await saveDriverToFirestore(driver);
  };

  useEffect(() => {
    if (!assignDriverOrder) return;
    const available = companyDrivers.filter(d => d.status === 'AVAILABLE');
    setAssignDriverId(available[0]?.id || '');
  }, [assignDriverOrder?.id]);

  const handleEditDriver = async (driver: Driver) => {
    setDrivers(prev => prev.map(d => d.id === driver.id ? { ...d, ...driver } : d));
    await saveDriverToFirestore(driver);
  };

  const handleRemoveDriver = async (id: string) => {
    setDrivers(prev => prev.filter(d => d.id !== id));
    await deleteDriverFromFirestore(id);
  };

  const handleAddIssue = async (newIssue: Omit<QualityIssue, 'id' | 'reportedAt' | 'companyId'>) => {
    const issue: QualityIssue = {
        ...newIssue,
        id: `issue_${Date.now()}`,
        reportedAt: Date.now(),
        companyId: selectedCompanyId
    };
    setIssues(prev => [issue, ...prev]);
    await addIssueToFirestore(issue);
  };

  const handleResolveIssue = async (id: string) => {
    const existing = issues.find(i => i.id === id);
    if (!existing) return;
    const updated = { ...existing, status: 'RESOLVED' as const };
    setIssues(prev => prev.map(i => i.id === id ? updated : i));
    await updateIssueInFirestore(updated);
  };

  const handleDeleteIssue = async (id: string) => {
    setIssues(prev => prev.filter(i => i.id !== id));
    await deleteIssueFromFirestore(id);
  };

  const handleCancelOrder = async (orderId: string) => {
    try {
      const target = orders.find(o => o.id === orderId);
      if (target?.channel === DeliveryChannel.IFOOD) {
        if (!cancelReason) {
          pushToast('warning', 'Selecione um motivo valido de cancelamento.');
          return;
        }
        await cancelIFoodOrder(orderId, { reason: 'CANCELED_BY_MERCHANT', cancellationCode: cancelReason || undefined });
      }
      setOrders(prev => prev.map(o => o.id === orderId ? { ...o, status: OrderStatus.CANCELED } : o));
      updateOrderStatusInFirestore(orderId, OrderStatus.CANCELED, target?.items, target?.driverId).catch(err => console.error('Failed to persist cancel', err));

      // Free driver if assigned
      if (target?.driverId) {
        const driver = drivers.find(d => d.id === target.driverId);
        if (driver) {
          const updatedDriver = { ...driver, status: 'AVAILABLE', activeOrders: Math.max(0, driver.activeOrders - 1) };
          setDrivers(prev => prev.map(d => d.id === driver.id ? updatedDriver : d));
          await saveDriverToFirestore(updatedDriver);
        }
      }
    } catch (err) {
      console.error('Failed to cancel order', err);
      pushToast('error', 'Não foi possível cancelar o pedido. Tente novamente.', 'Falha ao cancelar');
    } finally {
      setCancelModalOrder(null);
    }
  };

  useEffect(() => {
    if (!cancelModalOrder) return;
    const isIfood = cancelModalOrder.channel === DeliveryChannel.IFOOD;
    if (!isIfood) return;

    let mounted = true;
    setIfoodCancelLoading(true);
    listIFoodCancellationReasons(cancelModalOrder.id)
      .then((list) => {
        if (!mounted) return;
        const arr = Array.isArray(list) ? list : [];
        setIfoodCancelReasons(arr);
        if (arr.length) {
          const firstCode = arr.map((r: any) => getCancelReasonCode(r)).find((c) => c);
          if (firstCode) setCancelReason(firstCode);
          else setCancelReason('');
        }
      })
      .catch(() => {
        if (!mounted) return;
        setIfoodCancelReasons([]);
      })
      .finally(() => {
        if (!mounted) return;
        setIfoodCancelLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [cancelModalOrder?.id]);

  useEffect(() => {
    if (!selectedOrder || selectedOrder.channel !== DeliveryChannel.IFOOD) {
      setOrderDisputes([]);
      setOrderEvents([]);
      return;
    }
    loadOrderDisputes(selectedOrder.id);
    loadOrderEvents(selectedOrder.id);
  }, [selectedOrder?.id]);

  useEffect(() => {
    if (currentView !== 'NEGOTIATIONS') return;
    if (!selectedCompanyId || selectedCompanyId === 'all') return;
    loadCompanyDisputes();
  }, [currentView, selectedCompanyId]);

  const renderAssignDriverModal = () => {
    if (!assignDriverOrder) return null;
    const available = companyDrivers.filter(d => d.status === 'AVAILABLE');
    const busy = companyDrivers.filter(d => d.status === 'BUSY');

    return (
      <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
        <div className="bg-white rounded-xl shadow-2xl w-full max-w-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
            <h3 className="font-bold text-slate-800">Enviar para rota</h3>
            <button onClick={() => { setAssignDriverOrder(null); setAssignDriverId(''); }} className="text-slate-400 hover:text-slate-600 text-sm font-semibold">Fechar</button>
          </div>
          <div className="p-6 space-y-4">
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div className="text-sm font-bold text-slate-800">Pedido {assignDriverOrder.displayId}</div>
              <div className="text-xs text-slate-600">{assignDriverOrder.customerName}</div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Selecione o entregador</label>
              <select
                className="w-full p-3 border border-slate-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 text-sm"
                value={assignDriverId}
                onChange={(e) => setAssignDriverId(e.target.value)}
              >
                {!available.length && <option value="">Nenhum entregador disponível</option>}
                {available.length > 0 && <option value="" disabled>Selecionar entregador</option>}
                {available.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.vehicleType})
                  </option>
                ))}
                {busy.length > 0 && (
                  <optgroup label="Ocupados">
                    {busy.map((d) => (
                      <option key={d.id} value={d.id} disabled>
                        {d.name} (Ocupado)
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              {!available.length && (
                <p className="text-xs text-amber-700 mt-2">
                  Nenhum entregador disponível no momento. Cadastre ou libere um entregador em Expedição.
                </p>
              )}
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                onClick={() => { setAssignDriverOrder(null); setAssignDriverId(''); }}
                className="px-4 py-2 text-sm font-semibold text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Voltar
              </button>
              <button
                disabled={!assignDriverId || !available.length}
                onClick={async () => {
                  if (!assignDriverId) {
                    pushToast('warning', 'Selecione um entregador para enviar o pedido para rota.');
                    return;
                  }
                  try {
                    await assignDriver(assignDriverOrder.id, assignDriverId);
                    pushToast('success', 'Pedido enviado para rota com entregador atribuído.', 'Em rota');
                    setAssignDriverOrder(null);
                    setAssignDriverId('');
                  } catch (e: any) {
                    pushToast('error', e?.message || 'Falha ao atribuir entregador.', 'Erro');
                  }
                }}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold rounded-lg disabled:opacity-60 disabled:cursor-not-allowed"
              >
                Confirmar
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const releaseDriver = async (driverId?: string) => {
    if (!driverId) return;
    const driver = drivers.find(d => d.id === driverId);
    if (!driver) return;
    const updatedDriver = { ...driver, status: 'AVAILABLE', activeOrders: Math.max(0, driver.activeOrders - 1) };
    setDrivers(prev => prev.map(d => d.id === driver.id ? updatedDriver : d));
    await saveDriverToFirestore(updatedDriver);
  };

  // Auto-release motoboy when pedidos chegam como entregues/cancelados via SSE
  useEffect(() => {
    const deliveredWithDriver = orders.filter(
      (o) => (o.status === OrderStatus.DELIVERED || o.status === OrderStatus.CANCELED) && o.driverId
    );
    deliveredWithDriver.forEach((o) => {
      const driver = drivers.find((d) => d.id === o.driverId);
      if (driver && driver.status !== 'AVAILABLE') {
        releaseDriver(driver.id);
      }
    });
  }, [orders, drivers]);

  const handleCheckOrders = async () => {
    if (!currentCompany) return;
    setIsSimulatingOrder(true);
    await checkForNewOrders(currentCompany.id, 'MANUAL');
    setIsSimulatingOrder(false);
  };

  const renderEmptyState = (title: string, message: string, actionLabel: string, actionTarget: ViewName) => (
      <div className="flex flex-col items-center justify-center p-12 bg-white rounded-xl border-2 border-dashed border-slate-200 text-center h-[400px]">
          <div className="bg-slate-50 p-4 rounded-full mb-4">
              <Database size={32} className="text-slate-400" />
          </div>
          <h3 className="text-lg font-bold text-slate-800 mb-2">{title}</h3>
          <p className="text-slate-500 max-w-md mb-6">{message}</p>
          <button 
              onClick={() => setCurrentView(actionTarget)}
              className="bg-red-600 hover:bg-red-700 text-white px-6 py-2 rounded-lg font-medium transition-colors"
          >
              {actionLabel}
          </button>
      </div>
  );

  const renderDashboard = () => {
    const todayOrders = filterOrdersByRange(companyOrders, 'TODAY');
    const totalOrdersCount = todayOrders.length;
    
    // Check if connected
    const hasActiveIntegration = currentCompany?.integrations?.some(i => i.status === 'CONNECTED' && i.isEnabled);

    if (companyOrders.length === 0) {
        return (
            <div className="space-y-6 animate-fade-in">
                <header className="flex justify-between items-center mb-6">
                    <div>
                        <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">Visão Geral</h2>
                        <p className="text-slate-500 text-sm">Operação de: <strong>{currentCompany?.name}</strong></p>
                    </div>
                </header>

                {hasActiveIntegration ? (
                    // CONNECTED BUT NO ORDERS (LISTENING STATE)
                    <div className="flex flex-col items-center justify-center p-12 bg-white rounded-xl border border-slate-200 text-center h-[400px] shadow-sm relative overflow-hidden">
                        <div className="absolute top-0 w-full h-1 bg-gradient-to-r from-green-400 via-blue-500 to-red-500 animate-pulse"></div>
                        
                        <div className="relative mb-6">
                             <div className="absolute inset-0 bg-green-500 rounded-full animate-ping opacity-20"></div>
                             <div className="bg-green-100 p-6 rounded-full relative z-10">
                                <Wifi size={40} className="text-green-600" />
                             </div>
                        </div>

                        <h3 className="text-xl font-bold text-slate-800 mb-2">Sistema Online</h3>
                        <p className="text-slate-500 max-w-md mb-8">
                            Suas integrações estão ativas. Estamos monitorando seus canais por novos pedidos. Assim que o cliente finalizar a compra, ela aparecerá aqui.
                        </p>
                    </div>
                ) : (
                    // NOT CONNECTED
                    renderEmptyState(
                        "Aguardando Dados Reais", 
                        "Sua dashboard está pronta. Conecte seus canais de venda para começar a receber pedidos e visualizar métricas em tempo real.",
                        "Configurar Integrações",
                        "SETTINGS"
                    )
                )}
            </div>
        );
    }
    
    const channelData = [
      { name: 'iFood', orders: todayOrders.filter(o => o.channel === DeliveryChannel.IFOOD).length, revenue: todayOrders.filter(o => o.channel === DeliveryChannel.IFOOD).reduce((acc, o) => acc + o.totalAmount, 0) },
      { name: 'Keeta', orders: todayOrders.filter(o => o.channel === DeliveryChannel.KEETA).length, revenue: todayOrders.filter(o => o.channel === DeliveryChannel.KEETA).reduce((acc, o) => acc + o.totalAmount, 0) },
      { name: 'Próprio', orders: todayOrders.filter(o => o.channel === DeliveryChannel.OWN_APP).length, revenue: todayOrders.filter(o => o.channel === DeliveryChannel.OWN_APP).reduce((acc, o) => acc + o.totalAmount, 0) },
      { name: '99Food', orders: todayOrders.filter(o => o.channel === DeliveryChannel.NINETYNINE).length, revenue: todayOrders.filter(o => o.channel === DeliveryChannel.NINETYNINE).reduce((acc, o) => acc + o.totalAmount, 0) },
      { name: 'Anota AI', orders: todayOrders.filter(o => o.channel === DeliveryChannel.ANOTAAI).length, revenue: todayOrders.filter(o => o.channel === DeliveryChannel.ANOTAAI).reduce((acc, o) => acc + o.totalAmount, 0) },
    ];

    const hours = Array.from({ length: 24 }, (_, i) => ({ 
        hour: i.toString().padStart(2, '0') + 'h', 
        orders: 0 
    }));
    
    todayOrders.forEach(o => {
        const h = new Date(o.createdAt).getHours();
        if (hours[h]) hours[h].orders += 1;
    });

    const itemMap: Record<string, number> = {};
    todayOrders.forEach(o => {
        o.items.forEach(i => {
            itemMap[i.name] = (itemMap[i.name] || 0) + i.quantity;
        });
    });
    const topItems = Object.entries(itemMap)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([name, count]) => ({ name, count }));

    const avgTicket = totalOrdersCount > 0 ? (todayOrders.reduce((acc, o) => acc + o.totalAmount, 0) / totalOrdersCount) : 0;
    const shareOwn = Math.round((todayOrders.filter(o => o.channel === DeliveryChannel.OWN_APP).length / (totalOrdersCount || 1)) * 100);

    return (
      <div className="space-y-6 animate-fade-in">
        <header className="flex justify-between items-center mb-6">
          <div>
             <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
                Visão Geral
                <span className="flex h-3 w-3 relative">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-3 w-3 bg-green-500"></span>
                </span>
             </h2>
             <p className="text-slate-500 text-sm">Operação em tempo real de: <strong>{currentCompany?.name}</strong></p>
          </div>
          <div className="text-right">
              <span className="text-xs text-slate-400 font-medium bg-slate-100 px-2 py-1 rounded">
                Atualizado: {new Date().toLocaleTimeString()}
              </span>
          </div>
        </header>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200">
            <div className="flex justify-between items-start mb-2">
              <div className="p-2 bg-blue-100 rounded-lg text-blue-600">
                <Truck size={20} />
              </div>
            </div>
            <div>
               <h3 className="text-2xl font-bold text-slate-800">{totalOrdersCount}</h3>
               <p className="text-slate-500 text-sm">Pedidos Hoje</p>
            </div>
          </div>
          
          <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200">
            <div className="flex justify-between items-start mb-2">
              <div className="p-2 bg-green-100 rounded-lg text-green-600">
                <DollarSign size={20} />
              </div>
            </div>
             <div>
               <h3 className="text-2xl font-bold text-green-600">R$ {avgTicket.toFixed(2)}</h3>
               <p className="text-slate-500 text-sm">Ticket Médio</p>
            </div>
          </div>

          <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200">
            <div className="flex justify-between items-start mb-2">
              <div className="p-2 bg-purple-100 rounded-lg text-purple-600">
                <CheckCircle size={20} />
              </div>
            </div>
             <div>
               <h3 className="text-2xl font-bold text-purple-600">{shareOwn}%</h3>
               <p className="text-slate-500 text-sm">Canal Próprio</p>
            </div>
          </div>

           <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200">
            <div className="flex justify-between items-start mb-2">
              <div className="p-2 bg-red-100 rounded-lg text-red-600">
                <AlertCircle size={20} />
              </div>
            </div>
             <div>
               <h3 className="text-2xl font-bold text-red-600">
                  {companyIssues.filter(i => i.status === 'OPEN').length}
               </h3>
               <p className="text-slate-500 text-sm">Problemas Abertos</p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
             <div className="lg:col-span-2 bg-white p-6 rounded-xl shadow-sm border border-slate-200 h-80 flex flex-col">
                <h3 className="font-bold text-slate-700 mb-4 flex items-center gap-2">
                   <Clock size={18} /> Ritmo de Pedidos (Hora a Hora)
                </h3>
                <div className="flex-1 w-full min-h-0">
                    <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={hours}>
                            <defs>
                                <linearGradient id="colorOrders" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="5%" stopColor="#ef4444" stopOpacity={0.8}/>
                                    <stop offset="95%" stopColor="#ef4444" stopOpacity={0}/>
                                </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} />
                            <XAxis dataKey="hour" tick={{fontSize: 12}} interval={2} />
                            <YAxis allowDecimals={false} />
                            <Tooltip />
                            <Area type="monotone" dataKey="orders" stroke="#ef4444" fillOpacity={1} fill="url(#colorOrders)" isAnimationActive={false} />
                        </AreaChart>
                    </ResponsiveContainer>
                </div>
            </div>

            <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 h-80 flex flex-col">
                <h3 className="font-bold text-slate-700 mb-4 flex items-center gap-2">
                   <ShoppingBag size={18} /> Top 5 Mais Vendidos
                </h3>
                <div className="flex-1 overflow-y-auto pr-2">
                    {topItems.length === 0 ? (
                        <div className="h-full flex items-center justify-center text-slate-400 text-sm">Aguardando vendas...</div>
                    ) : (
                        <div className="space-y-3">
                            {topItems.map((item, idx) => (
                                <div key={idx} className="flex items-center justify-between p-2 bg-slate-50 rounded-lg">
                                    <div className="flex items-center gap-3">
                                        <div className="w-6 h-6 bg-slate-200 rounded-full flex items-center justify-center text-xs font-bold text-slate-600">
                                            {idx + 1}
                                        </div>
                                        <span className="text-sm font-medium text-slate-800 truncate max-w-[120px]" title={item.name}>{item.name}</span>
                                    </div>
                                    <span className="text-xs font-bold text-slate-600 bg-white px-2 py-1 rounded border border-slate-200">{item.count} un.</span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 h-80 flex flex-col">
            <h3 className="font-bold text-slate-700 mb-4 shrink-0">Vendas por Canal (R$)</h3>
            <div className="flex-1 w-full min-h-0">
                {totalOrdersCount > 0 ? (
                    <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={channelData}>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} />
                            <XAxis dataKey="name" />
                            <YAxis />
                            <Tooltip formatter={(value: number) => `R$ ${value.toFixed(2)}`} />
                            <Bar dataKey="revenue" fill="#4f46e5" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                        </BarChart>
                    </ResponsiveContainer>
                ) : (
                    <div className="flex items-center justify-center h-full text-slate-400">Sem dados de vendas hoje</div>
                )}
            </div>
          </div>
          
          <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 h-80 flex flex-col">
              <h3 className="font-bold text-slate-700 mb-4 flex items-center justify-between">
                  <span>Últimos Pedidos</span>
                  <button onClick={() => setCurrentView('ORDERS')} className="text-xs text-blue-600 hover:text-blue-800">Ver todos</button>
              </h3>
              <div className="flex-1 overflow-y-auto">
                 {todayOrders.length === 0 ? (
                    <div className="h-full flex items-center justify-center text-slate-400 text-sm">Nenhum pedido hoje.</div>
                 ) : (
                    <table className="w-full text-left">
                        <tbody className="divide-y divide-slate-100">
                            {todayOrders.slice(0, 5).map(order => (
                                <tr key={order.id} className="hover:bg-slate-50 transition-colors">
                                    <td className="py-3 px-2">
                                        <div className="flex flex-col">
                                            <span className="font-bold text-slate-800 text-sm">{order.displayId}</span>
                                            <span className="text-xs text-slate-500">{new Date(order.createdAt).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}</span>
                                        </div>
                                    </td>
                                    <td className="py-3 px-2">
                                        <span className="text-sm text-slate-700 truncate block max-w-[100px]">{order.customerName}</span>
                                    </td>
                                    <td className="py-3 px-2">
                                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                            order.channel === DeliveryChannel.IFOOD ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-700'
                                        }`}>{order.channel}</span>
                                    </td>
                                    <td className="py-3 px-2 text-right">
                                         <span className={`text-xs font-bold ${
                                            order.status === 'READY' ? 'text-green-600' : 
                                            order.status === 'DELIVERING' ? 'text-blue-600' : 'text-slate-500'
                                         }`}>
                                            {order.status === 'PENDING' ? 'Novo' : order.status}
                                         </span>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                 )}
              </div>
          </div>
        </div>
      </div>
    );
  };

  const renderKitchenSummary = () => {
    const summaryItems: Record<string, { name: string; count: number; observations: string[] }> = {};
    
    kitchenOrders.forEach(order => {
      order.items.forEach(item => {
        if (item.completed) return;
        const key = item.name;
        if (!summaryItems[key]) {
          summaryItems[key] = { name: item.name, count: 0, observations: [] };
        }
        summaryItems[key].count += item.quantity;
        if (item.observation) {
          summaryItems[key].observations.push(item.observation);
        }
      });
    });

    const sortedItems = Object.values(summaryItems).sort((a, b) => b.count - a.count);

    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 animate-fade-in">
        {sortedItems.length === 0 ? (
          <div className="col-span-full flex flex-col items-center justify-center p-12 text-slate-400 bg-white rounded-xl border-2 border-dashed border-slate-200">
            <ChefHat size={48} className="mb-4 opacity-50" />
            <p>Tudo pronto por aqui!</p>
          </div>
        ) : (
          sortedItems.map((item, idx) => (
            <div key={idx} className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex items-start gap-4">
              <div className="w-12 h-12 bg-slate-900 text-white rounded-lg flex items-center justify-center font-bold text-xl shrink-0">
                {item.count}
              </div>
              <div className="flex-1">
                <h3 className="font-bold text-lg text-slate-800">{item.name}</h3>
                {item.observations.length > 0 && (
                  <div className="mt-2 space-y-1">
                    {item.observations.map((obs, i) => (
                      <p key={i} className="text-xs bg-orange-50 text-orange-700 px-2 py-1 rounded inline-block mr-1">
                        {obs}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    );
  };

  const renderKitchen = () => {
    const sortedKitchenOrders = [...kitchenOrders].sort((a,b) => a.createdAt - b.createdAt);
    return (
        <div className="h-full flex flex-col">
        <header className="flex justify-between items-center mb-6">
            <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            <ChefHat className="text-slate-600" />
            Fila de Produção (KDS)
            </h2>
            <div className="flex items-center gap-6">
                <div className="bg-white border border-slate-300 rounded-lg p-1 flex">
                    <button 
                    onClick={() => setKitchenViewMode('CARDS')}
                    className={`px-3 py-1.5 rounded-md flex items-center gap-2 text-sm font-medium transition-colors ${kitchenViewMode === 'CARDS' ? 'bg-slate-800 text-white shadow-sm' : 'text-slate-500 hover:bg-slate-50'}`}
                    >
                        <Grid size={16} /> Pedidos
                    </button>
                    <button 
                    onClick={() => setKitchenViewMode('SUMMARY')}
                    className={`px-3 py-1.5 rounded-md flex items-center gap-2 text-sm font-medium transition-colors ${kitchenViewMode === 'SUMMARY' ? 'bg-slate-800 text-white shadow-sm' : 'text-slate-500 hover:bg-slate-50'}`}
                    >
                        <List size={16} /> Resumo
                    </button>
                </div>

                <div className="hidden md:flex gap-4 text-sm font-medium">
                    <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-green-500"></span>No prazo</div>
                    <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-yellow-500"></span>Atenção</div>
                    <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-red-500"></span>Atrasado</div>
                </div>
            </div>
        </header>
        
        {kitchenOrders.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-slate-400">
            <ChefHat size={64} className="mb-4 opacity-50" />
            <p>Cozinha livre! Aguardando novos pedidos...</p>
            </div>
        ) : (
            <>
                {kitchenViewMode === 'CARDS' ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 auto-rows-fr pb-4">
                    {sortedKitchenOrders.map(order => (
                        <KitchenCard 
                            key={order.id} 
                            order={order} 
                            onAdvanceStatus={(id) => updateStatus(id, OrderStatus.READY)} 
                            onToggleItem={toggleItemStatus}
                            onNotify={(type, message, title) => pushToast(type as any, message, title)}
                        />
                    ))}
                    </div>
                ) : (
                    renderKitchenSummary()
                )}
            </>
        )}
        </div>
    );
  };

    const renderOrders = () => (
    <div className="space-y-6">
      <header className="flex justify-between items-center mb-2">
        <div>
          <p className="text-sm text-slate-500">Central</p>
          <h2 className="text-2xl font-bold text-slate-800">Pedidos ativos</h2>
        </div>
        <div className="flex items-center gap-3">
          {currentCompany && (
            <label className="flex items-center gap-2 bg-slate-50 border border-slate-200 px-3 py-2 rounded-lg text-sm font-semibold cursor-pointer">
              <span>Auto-aceitar iFood</span>
              <div className="relative">
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={currentCompany.autoAcceptIFood ?? false}
                  onChange={() => {
                    const updated = { ...currentCompany, autoAcceptIFood: !(currentCompany.autoAcceptIFood ?? false) };
                    handleUpdateCompany(updated);
                  }}
                />
                <div className={`w-10 h-5 rounded-full transition-colors ${currentCompany.autoAcceptIFood ? 'bg-green-500' : 'bg-slate-300'}`}>
                  <div className={`w-4 h-4 bg-white rounded-full shadow transform transition-transform ${currentCompany.autoAcceptIFood ? 'translate-x-5' : 'translate-x-1'}`}></div>
                </div>
              </div>
            </label>
          )}
          <span className="px-3 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-700">
            {activeOrders.length} ativos
          </span>
        </div>
      </header>

      {activeOrders.length === 0 ? (
        <div className="bg-white border border-dashed border-slate-200 rounded-2xl p-12 text-center text-slate-400">
          {isLoading ? 'Conectando ao servidor...' : 'Aguardando novos pedidos...'}
        </div>
      ) : (
        <div className="grid gap-4 grid-cols-1 md:grid-cols-2 xl:grid-cols-3">
          {activeOrders.map(order => (
            <div
              key={order.id}
              className="bg-white rounded-2xl border border-slate-200 shadow-sm hover:shadow-md transition-all p-5 flex flex-col gap-3 animate-fade-in"
            >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                    <span className="text-lg font-bold text-slate-900">{order.displayId}</span>
                    {order.isPickup && (
                      <span className="px-2 py-0.5 rounded text-xs font-bold bg-emerald-100 text-emerald-700">
                        Retirada
                      </span>
                    )}
                    <span
                      className={`px-2 py-0.5 rounded text-xs font-bold ${
                        order.channel === DeliveryChannel.IFOOD
                          ? 'bg-red-100 text-red-700'
                          : order.channel === DeliveryChannel.KEETA
                          ? 'bg-yellow-100 text-yellow-700'
                          : order.channel === DeliveryChannel.NINETYNINE
                          ? 'bg-orange-100 text-orange-700'
                          : order.channel === DeliveryChannel.ANOTAAI
                          ? 'bg-blue-100 text-blue-700'
                          : 'bg-green-100 text-green-700'
                      }`}
                    >
                      {order.channel}
                    </span>
                  </div>
                  <p className="text-sm text-slate-500">{order.customerName}</p>
                  {order.deliveryAddress && (
                    <p className="text-xs text-slate-500 mt-1">
                      {order.deliveryAddress}
                    </p>
                  )}
                </div>
                <span
                  className={`px-3 py-1 rounded-full text-xs font-semibold ${
                    order.status === OrderStatus.READY
                      ? 'bg-green-100 text-green-800'
                      : order.status === OrderStatus.DELIVERING
                      ? 'bg-blue-100 text-blue-800'
                      : order.status === OrderStatus.PREPARING
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-slate-100 text-slate-800'
                  }`}
                >
                  {order.status === OrderStatus.PENDING
                    ? 'Pendente'
                    : order.status === OrderStatus.PREPARING
                    ? 'Preparando'
                    : order.status === OrderStatus.READY
                    ? 'Pronto'
                    : order.status === OrderStatus.DELIVERING
                    ? 'Em rota'
                    : order.status}
                </span>
              </div>

              <div className="bg-slate-50 rounded-xl p-3 space-y-2 text-sm text-slate-700">
                {order.items.map((i) => (
                  <div key={i.id} className="flex justify-between gap-2">
                    <span className="truncate">{i.quantity}x {i.name}</span>
                    <span className="font-semibold">R$ {(i.price * i.quantity).toFixed(2)}</span>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between text-sm text-slate-500">
                <div className="flex items-center gap-2">
                  <span>{Math.floor((Date.now() - order.createdAt) / 60000)} min</span>
                  {order.isPickup && <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-xs font-semibold">Retirar no balcão</span>}
                </div>
                <span className="font-semibold text-slate-900">Total R$ {order.totalAmount.toFixed(2)}</span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="flex gap-2">
                  <button
                    onClick={() => setSelectedOrder(order)}
                    className="px-3 py-2 rounded-lg text-sm font-semibold text-indigo-600 hover:bg-indigo-50"
                  >
                    Visualizar
                  </button>
                  <button
                    onClick={async () => {
                      try {
                        await reprintKitchenTicket(order.id);
                        pushToast('success', 'Reimpressão solicitada.', 'Impressão');
                      } catch (e: any) {
                        pushToast('error', `Falha ao solicitar reimpressão: ${e?.message || e}`, 'Impressão');
                      }
                    }}
                    className="px-3 py-2 rounded-lg text-sm font-semibold text-slate-700 hover:bg-slate-100 flex items-center gap-2"
                    title="Reimprimir pedido"
                  >
                    <Printer size={16} />
                    Imprimir
                  </button>
                  {order.status !== OrderStatus.DELIVERED && order.status !== OrderStatus.CANCELED && (
                    <button
                      onClick={() => setCancelModalOrder(order)}
                      className="px-3 py-2 rounded-lg text-sm font-semibold text-red-600 hover:bg-red-50"
                    >
                      Cancelar
                    </button>
                  )}
                </div>
                <div className="text-xs text-slate-400 text-right leading-tight">
                  <div>{order.customerPhone || '-'}</div>
                  {order.paymentMethod && <div>{order.paymentMethod}</div>}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );


const formatEta = (value?: number) => {
  if (!value || !Number.isFinite(value)) return '-';
  const diffMin = Math.max(0, Math.round((value - Date.now()) / 60000));
  const time = new Date(value).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return `${time} (${diffMin} min)`;
};

const renderExpedition = () => (
    <div className="space-y-6">
       <header className="flex justify-between items-center mb-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-800">Expedição & Motoboys</h2>
          <p className="text-sm text-slate-500">Auto-expedicao ativa: ate 3 pedidos/motoboy, raio 5 km, janela 10 min.</p>
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-4">
          <h3 className="font-semibold text-slate-700 flex items-center gap-2">
            <CheckCircle size={18} className="text-green-600"/>
            Prontos para Entrega ({readyOrders.length})
          </h3>
          {readyOrders.length === 0 && <p className="text-slate-400 text-sm italic">Nenhum pedido aguardando.</p>}
          {readyOrders.map(order => (
            <div key={order.id} className="bg-white p-4 rounded-xl border border-green-200 shadow-sm flex flex-col md:flex-row justify-between items-center gap-4">
              <div className="flex-1">
                <div className="flex items-center gap-3 mb-1">
                  <span className="font-bold text-lg">{order.displayId}</span>
                  <span className="text-sm text-slate-500">{order.customerName}</span>
                  <span className="px-2 py-0.5 bg-slate-100 rounded text-xs text-slate-600 font-medium">{order.channel}</span>
                </div>
                <p className="text-sm text-slate-600">
                  {order.items.length} itens • R$ {order.totalAmount.toFixed(2)}
                </p>
                <p className="text-xs text-slate-500 mt-1">ETA estimado: {formatEta(order.estimatedDeliveryTime)}</p>
              </div>
              
              <div className="flex items-center gap-2 w-full md:w-auto">
                {order.isPickup ? (
                  <span className="text-sm text-emerald-700 font-semibold px-3 py-2 bg-emerald-50 rounded-lg">Retirada no balcão</span>
                ) : isIFoodLogistics(order) ? (
                  <span className="text-sm text-indigo-700 font-semibold px-3 py-2 bg-indigo-50 rounded-lg">Logística iFood</span>
                ) : (
                  <select 
                    className="bg-slate-50 border border-slate-300 text-slate-700 text-sm rounded-lg focus:ring-blue-500 focus:border-blue-500 block p-2.5 w-full md:w-48"
                    onChange={(e) => {
                      if (e.target.value) assignDriver(order.id, e.target.value);
                    }}
                    defaultValue=""
                  >
                    <option value="" disabled>Selecionar Motoboy</option>
                    {companyDrivers.filter(d => d.status === 'AVAILABLE').map(d => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.vehicleType})
                      </option>
                    ))}
                    {companyDrivers.filter(d => d.status === 'BUSY').map(d => (
                      <option key={d.id} value={d.id} disabled>
                        {d.name} (Ocupado)
                      </option>
                    ))}
                  </select>
                )}
                {order.status !== OrderStatus.DELIVERED && order.status !== OrderStatus.CANCELED && (
                  <button
                    onClick={() => handleCancelOrder(order.id)}
                    className="px-3 py-2 text-sm font-semibold text-red-600 border border-red-200 rounded-lg hover:bg-red-50"
                  >
                    Cancelar
                  </button>
                )}
              </div>
            </div>
          ))}

          <h3 className="font-semibold text-slate-700 flex items-center gap-2 mt-8">
            <Truck size={18} className="text-blue-600"/>
            Em Rota ({companyOrders.filter(o => o.status === OrderStatus.DELIVERING).length})
          </h3>
           {companyOrders.filter(o => o.status === OrderStatus.DELIVERING).map(order => {
             const driver = drivers.find(d => d.id === order.driverId);
            const isIfoodLogistics = isIFoodLogistics(order);
             return (
               <div key={order.id} className="bg-white p-4 rounded-xl border-l-4 border-blue-500 shadow-sm flex justify-between items-center">
                 <div>
                    <span className="font-bold text-slate-800 mr-2">{order.displayId}</span>
                   <span className="text-slate-600 text-sm">com {isIfoodLogistics ? 'iFood' : (driver?.name || '-')}</span>
                   <div className="text-xs text-slate-500">ETA estimado: {formatEta(order.estimatedDeliveryTime)}</div>
                 </div>
                {!isIfoodLogistics && (
                  <button 
                    onClick={() => updateStatus(order.id, OrderStatus.DELIVERED)}
                    className="px-3 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-sm font-medium"
                  >
                    Marcar Entregue
                  </button>
                )}
               </div>
             );
           })}
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 h-fit">
          <h3 className="font-bold text-slate-800 mb-4 flex justify-between items-center">
            Status dos Entregadores
            <span className="text-xs bg-slate-100 text-slate-500 px-2 py-1 rounded-full">{companyDrivers.length}</span>
          </h3>
          <div className="space-y-3 max-h-[400px] overflow-y-auto">
            {companyDrivers.length === 0 && (
                <p className="text-center text-sm text-slate-400 py-4">Nenhum motoboy cadastrado.</p>
            )}
            {companyDrivers.map(driver => (
              <div key={driver.id} className="flex items-center justify-between p-3 bg-slate-50 rounded-lg">
                <div className="flex items-center gap-3">
                  <div className={`w-2 h-2 rounded-full ${driver.status === 'AVAILABLE' ? 'bg-green-500' : 'bg-orange-500'}`} />
                  <div>
                    <p className="font-medium text-slate-800 text-sm">{driver.name}</p>
                    <p className="text-xs text-slate-500">
                      {driver.status === 'AVAILABLE' ? 'Disponível na base' : `Em entrega (${driver.activeOrders})`}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <button 
            onClick={() => setIsDriverModalOpen(true)}
            className="w-full mt-4 py-2 border border-dashed border-slate-300 text-slate-500 rounded-lg text-sm hover:bg-slate-50 hover:text-slate-700 transition-colors flex items-center justify-center gap-2"
          >
            <Settings2 size={16} />
            Gerenciar Frota
          </button>
        </div>
      </div>
    </div>
  );

  const renderFinished = () => {
    const sorted = [...finishedOrders].sort((a,b) => b.createdAt - a.createdAt);
    return (
      <div className="space-y-6">
        <header className="flex justify-between items-center mb-4">
          <div>
            <h2 className="text-2xl font-bold text-slate-800">Finalizados</h2>
            <p className="text-slate-500 text-sm">Pedidos entregues ou cancelados.</p>
          </div>
        </header>

        {sorted.length === 0 ? (
          renderEmptyState(
            "Nada finalizado ainda",
            "Quando um pedido for entregue ou cancelado, ele aparecerá aqui.",
            "Ver Pedidos",
            "ORDERS"
          )
        ) : (
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
            <table className="w-full text-left">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="p-4 text-slate-500 text-sm font-semibold">Pedido</th>
                  <th className="p-4 text-slate-500 text-sm font-semibold">Cliente</th>
                  <th className="p-4 text-slate-500 text-sm font-semibold">Canal</th>
                  <th className="p-4 text-slate-500 text-sm font-semibold">Status</th>
                  <th className="p-4 text-slate-500 text-sm font-semibold">Total</th>
                  <th className="p-4 text-slate-500 text-sm font-semibold">Criado</th>
                  <th className="p-4 text-slate-500 text-sm font-semibold text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sorted.map(order => (
                  <tr key={order.id} className="hover:bg-slate-50">
                    <td className="p-4 font-bold text-slate-800">{order.displayId}</td>
                    <td className="p-4 text-slate-600">{order.customerName}</td>
                    <td className="p-4">
                      <span className="px-2 py-1 rounded text-xs font-bold bg-slate-100 text-slate-700">{order.channel}</span>
                    </td>
                    <td className="p-4">
                      <span className={`px-3 py-1 rounded-full text-xs font-semibold ${
                        order.status === OrderStatus.DELIVERED ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                      }`}>
                        {order.status === OrderStatus.DELIVERED ? 'Entregue' : 'Cancelado'}
                      </span>
                    </td>
                    <td className="p-4 font-medium text-slate-800">R$ {order.totalAmount.toFixed(2)}</td>
                    <td className="p-4 text-slate-500 text-sm">
                      {new Date(order.createdAt).toLocaleString('pt-BR', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })}
                    </td>
                    <td className="p-4 text-right">
                      <button
                        onClick={() => setShowDeletePrompt({ orderId: order.id })}
                        className="text-red-600 hover:text-red-800 text-sm font-semibold"
                      >
                        Excluir
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  };

  const renderNegotiations = () => {
    const list = companyDisputes;
    const openCount = list.filter((d) => String(d?.status || '').toUpperCase() === 'OPEN' || !d?.status).length;
    const respondedCount = list.length - openCount;
    return (
      <div className="space-y-6">
        <header className="flex items-center justify-between">
          <div>
            <h2 className="text-2xl font-bold text-slate-800">Negociacoes iFood</h2>
            <p className="text-slate-500 text-sm">Central de disputes e contrapartidas.</p>
          </div>
          <button
            onClick={() => loadCompanyDisputes()}
            className="px-3 py-2 rounded-lg border border-slate-200 text-sm font-semibold hover:bg-slate-100"
          >
            Atualizar
          </button>
        </header>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500 uppercase font-bold">Abertas</p>
            <p className="text-2xl font-bold text-slate-800 mt-1">{openCount}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500 uppercase font-bold">Respondidas</p>
            <p className="text-2xl font-bold text-slate-800 mt-1">{respondedCount}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500 uppercase font-bold">Total</p>
            <p className="text-2xl font-bold text-slate-800 mt-1">{list.length}</p>
          </div>
        </div>

        {companyDisputeError && <p className="text-sm text-rose-600">{companyDisputeError}</p>}
        {companyDisputeLoading && <p className="text-sm text-slate-500">Carregando negociacoes...</p>}
        {!companyDisputeLoading && list.length === 0 && (
          <p className="text-sm text-slate-500">Nenhuma negociacao encontrada.</p>
        )}

        <div className="space-y-4">
          {list.map((d: any) => renderDisputeCard(d, { showOrderLink: true }))}
        </div>
      </div>
    );
  };

  const getEventGroupLabel = (group: string) => {
    const key = String(group || '').toUpperCase();
    if (key === 'ORDER_STATUS') return 'ORDER_STATUS';
    if (key === 'CANCELLATION_REQUEST') return 'CANCELLATION_REQUEST';
    if (key === 'DELIVERY') return 'DELIVERY';
    if (key === 'DELIVERY_ADDRESS') return 'DELIVERY_ADDRESS';
    if (key === 'DELIVERY_GROUP') return 'DELIVERY_GROUP';
    if (key === 'DELIVERY_ONDEMAND') return 'DELIVERY_ONDEMAND';
    if (key === 'DELIVERY_COMPLEMENT') return 'DELIVERY_COMPLEMENT';
    if (key === 'ORDER_HANDSHAKE') return 'ORDER_HANDSHAKE';
    return 'OUTROS';
  };

  const getEventDescription = (code: string, fullCode: string) => {
    const key = String(fullCode || code || '').toUpperCase();
    const map: Record<string, string> = {
      PLACED: 'Novo pedido',
      PLC: 'Novo pedido',
      CONFIRMED: 'Pedido confirmado',
      CFM: 'Pedido confirmado',
      SEPARATION_START: 'Separacao iniciada',
      SPS: 'Separacao iniciada',
      SEPARATION_END: 'Separacao finalizada',
      SPE: 'Separacao finalizada',
      READY_TO_PICKUP: 'Pronto para retirada',
      RTP: 'Pronto para retirada',
      DISPATCHED: 'Saiu para entrega',
      DSP: 'Saiu para entrega',
      CONCLUDED: 'Pedido concluido',
      CON: 'Pedido concluido',
      CANCELLED: 'Pedido cancelado',
      CAN: 'Pedido cancelado',
      CANCELLATION_REQUESTED: 'Solicitacao de cancelamento',
      CAR: 'Solicitacao de cancelamento',
      CANCELLATION_REQUEST_FAILED: 'Cancelamento negado',
      CARF: 'Cancelamento negado',
      CONSUMER_CANCELLATION_REQUESTED: 'Cancelamento solicitado pelo cliente',
      CCR: 'Cancelamento solicitado pelo cliente',
      CONSUMER_CANCELLATION_ACCEPTED: 'Cancelamento aceito',
      CCA: 'Cancelamento aceito',
      CONSUMER_CANCELLATION_DENIED: 'Cancelamento recusado',
      CCD: 'Cancelamento recusado',
      ASSIGN_DRIVER: 'Entregador alocado',
      ADR: 'Entregador alocado',
      GOING_TO_ORIGIN: 'Entregador a caminho da coleta',
      GTO: 'Entregador a caminho da coleta',
      ARRIVED_AT_ORIGIN: 'Entregador chegou na coleta',
      AAO: 'Entregador chegou na coleta',
      DELIVERY_DRIVER_DEALLOCATED: 'Entregador desalocado',
      DDD: 'Entregador desalocado',
      COLLECTED: 'Pedido coletado',
      CLT: 'Pedido coletado',
      ARRIVED_AT_DESTINATION: 'Entregador chegou no destino',
      AAD: 'Entregador chegou no destino',
      DELIVERY_RETURNING_TO_ORIGIN: 'Entregador retornando',
      DRGO: 'Entregador retornando',
      DELIVERY_RETURNED_TO_ORIGIN: 'Entregador retornou',
      DRDO: 'Entregador retornou',
      DELIVERY_CANCELLATION_REQUESTED: 'Cancelamento do entregador solicitado',
      DCR: 'Cancelamento do entregador solicitado',
      DELIVERY_DROP_CODE_REQUESTED: 'PIN de entrega solicitado',
      DDCR: 'PIN de entrega solicitado',
      DELIVERY_DROP_CODE_VALIDATION_SUCCESS: 'PIN de entrega validado',
      DDCS: 'PIN de entrega validado',
      DELIVERY_RETURN_CODE_REQUESTED: 'Codigo de devolucao solicitado',
      DRCR: 'Codigo de devolucao solicitado',
      DELIVERY_PICKUP_CODE_REQUESTED: 'Codigo de coleta solicitado',
      DPCR: 'Codigo de coleta solicitado',
      DELIVERY_PICKUP_CODE_VALIDATION_SUCCESS: 'Codigo de coleta validado',
      DPCS: 'Codigo de coleta validado',
      DELIVERY_ADDRESS_CHANGE_REQUESTED: 'Mudanca de endereco solicitada',
      DAR: 'Mudanca de endereco solicitada',
      DELIVERY_ADDRESS_CHANGE_USER_CONFIRMED: 'Endereco confirmado pelo cliente',
      DAU: 'Endereco confirmado pelo cliente',
      DELIVERY_ADDRESS_CHANGE_ACCEPTED: 'Mudanca de endereco aceita',
      DAA: 'Mudanca de endereco aceita',
      DELIVERY_ADDRESS_CHANGE_DENIED: 'Mudanca de endereco negada',
      DAD: 'Mudanca de endereco negada',
      DELIVERY_GROUP_ASSIGNED: 'Pedido em rota agrupada',
      DGA: 'Pedido em rota agrupada',
      DELIVERY_GROUP_DISMISSED: 'Rota agrupada encerrada',
      DGD: 'Rota agrupada encerrada',
      DELIVERY_GROUP_ASSOCIATED: 'Pedido associado ao grupo',
      DGAC: 'Pedido associado ao grupo',
      DELIVERY_GROUP_DISSOCIATED: 'Pedido desassociado do grupo',
      DGDC: 'Pedido desassociado do grupo',
      DELIVERY_GROUP_UPDATED: 'Grupo de entrega atualizado',
      DGU: 'Grupo de entrega atualizado',
      REQUEST_DRIVER: 'Requisicao de entregador',
      RDR: 'Requisicao de entregador',
      REQUEST_DRIVER_SUCCESS: 'Entregador aprovado',
      RDS: 'Entregador aprovado',
      REQUEST_DRIVER_FAILED: 'Entregador recusado',
      RDF: 'Entregador recusado',
      DELIVERY_CANCELLATION_REQUEST_ACCEPTED: 'Cancelamento do entregador aceito',
      DCRA: 'Cancelamento do entregador aceito',
      DELIVERY_CANCELLATION_REQUEST_REJECTED: 'Cancelamento do entregador recusado',
      DCRR: 'Cancelamento do entregador recusado',
      RETURN_TO_STORE: 'Retorno para loja',
      RTS: 'Retorno para loja',
      ORDER_PATCHED: 'Pedido alterado',
      OPA: 'Pedido alterado',
      RECOMMENDED_PREPARATION_START: 'Inicio de preparo recomendado',
      RPS: 'Inicio de preparo recomendado',
      PREPARATION_STARTED: 'Preparo iniciado',
      PRS: 'Preparo iniciado',
      CONSUMER_PREPARATION_TIME_REQUESTED: 'Cliente pediu tempo de preparo',
      CPR: 'Cliente pediu tempo de preparo',
      CHANGE_PREPARATION_TIME: 'Tempo de preparo alterado',
      CPT: 'Tempo de preparo alterado',
      BOX_ASSIGNED: 'Box iFood atribuido',
      BOA: 'Box iFood atribuido',
      READY_FOR_INVOICE: 'Pronto para nota fiscal',
      RFI: 'Pronto para nota fiscal',
      HANDSHAKE_DISPUTE: 'Negociacao iniciada',
      HSD: 'Negociacao iniciada',
      HANDSHAKE_SETTLEMENT: 'Negociacao encerrada',
      HSS: 'Negociacao encerrada'
    };
    return map[key] || '';
  };

  const summarizeEventMetadata = (ev: any) => {
    const group = getEventGroupLabel(ev?.group);
    const code = String(ev?.code || '').toUpperCase();
    const fullCode = String(ev?.fullCode || '').toUpperCase();
    const meta = ev?.metadata || {};
    const lines: string[] = [];
    const pick = (...keys: string[]) => {
      for (const key of keys) {
        const val = meta?.[key];
        if (val !== undefined && val !== null && val !== '') return val;
      }
      return undefined;
    };

    if (group === 'CANCELLATION_REQUEST' || code === 'CAN' || fullCode === 'CANCELLED') {
      const cancelCode = pick('CANCEL_CODE', 'reason_code', 'cancel_code');
      const cancelReason = pick('CANCEL_REASON', 'details', 'detail', 'CANCELLATION_REQUEST_FAILED_REASON');
      const origin = pick('CANCEL_ORIGIN', 'ORIGIN');
      if (cancelCode) lines.push(`cancelCode: ${cancelCode}`);
      if (cancelReason) lines.push(`motivo: ${cancelReason}`);
      if (origin) lines.push(`origem: ${origin}`);
    }

    if (group === 'DELIVERY') {
      const deliveryId = pick('deliveryId', 'delivery_id');
      const deliveryType = pick('deliveryType', 'delivery_type');
      const complement = pick('deliveryComplementType', 'delivery_complement_type');
      const worker = pick('workerName', 'worker_name');
      const vehicle = pick('workerVehicleType', 'worker_vehicle_type');
      const deallocReason = pick('reasonDeliveryDriverDeallocated');
      const codeValue = pick('CODE', 'code', 'HANDSHAKE_CODE');
      if (deliveryId) lines.push(`deliveryId: ${deliveryId}`);
      if (deliveryType) lines.push(`deliveryType: ${deliveryType}`);
      if (complement) lines.push(`deliveryComplement: ${complement}`);
      if (worker) lines.push(`entregador: ${worker}`);
      if (vehicle) lines.push(`veiculo: ${vehicle}`);
      if (deallocReason) lines.push(`desalocado: ${deallocReason}`);
      if (codeValue) lines.push(`codigo: ${codeValue}`);
    }

    if (group === 'DELIVERY_ADDRESS') {
      const addr = meta?.address || meta?.deliveryAddress;
      if (addr) {
        const formatted = addr.formattedAddress || [addr.streetName, addr.streetNumber].filter(Boolean).join(', ');
        if (formatted) lines.push(`endereco: ${formatted}`);
        if (addr.city || addr.state) lines.push(`cidade: ${[addr.city, addr.state].filter(Boolean).join(' - ')}`);
      }
      const action = pick('action');
      if (action) lines.push(`acao: ${action}`);
    }

    if (group === 'DELIVERY_GROUP') {
      const groupId = pick('deliveryGroupId', 'delivery_group_id');
      const orderIds = Array.isArray(meta?.orderIds) ? meta.orderIds : [];
      if (groupId) lines.push(`grupo: ${groupId}`);
      if (orderIds.length) lines.push(`pedidos: ${orderIds.length}`);
    }

    if (group === 'DELIVERY_ONDEMAND') {
      const rejectReason = pick('rejectReason');
      const available = pick('available');
      const nextRetry = pick('nextRetry');
      if (available !== undefined) lines.push(`disponivel: ${available}`);
      if (rejectReason) lines.push(`motivo: ${rejectReason}`);
      if (nextRetry) lines.push(`retry: ${nextRetry}`);
    }

    if (group === 'OUTROS') {
      if (code === 'OPA' || fullCode === 'ORDER_PATCHED') {
        const changes = Array.isArray(meta?.changes) ? meta.changes : [];
        const types = changes.map((c: any) => c?.changeType).filter(Boolean);
        if (types.length) lines.push(`mudancas: ${types.join(', ')}`);
      }
      if (code === 'RPS' || fullCode === 'RECOMMENDED_PREPARATION_START') {
        const start = pick('expectedPreparationStartTimestamp');
        const end = pick('expectedPreparationEndTimestamp');
        if (start) lines.push(`inicio: ${start}`);
        if (end) lines.push(`fim: ${end}`);
      }
      if (code === 'CPT' || fullCode === 'CHANGE_PREPARATION_TIME') {
        const secs = pick('changePreparationTimeInSeconds');
        const reason = pick('reason');
        if (secs) lines.push(`tempo: ${secs}s`);
        if (reason) lines.push(`motivo: ${reason}`);
      }
      if (code === 'BOA' || fullCode === 'BOX_ASSIGNED') {
        const box = pick('boxLocaleDescription');
        const eventType = pick('eventType');
        if (box) lines.push(`box: ${box}`);
        if (eventType) lines.push(`evento: ${eventType}`);
      }
    }

    if (!lines.length && meta && Object.keys(meta).length) {
      lines.push(`metadata: ${Object.keys(meta).join(', ')}`);
    }

    return lines;
  };

  const renderOrderModal = () => {
    if (!selectedOrder) return null;
    const canAccept = selectedOrder.status === OrderStatus.PENDING;
    const isIFood = selectedOrder.channel === DeliveryChannel.IFOOD;
    const ifoodPayment: any = isIFood && selectedOrder.payment && typeof selectedOrder.payment === 'object'
      ? selectedOrder.payment
      : null;
    const ifoodPaymentMethods: any[] = ifoodPayment && Array.isArray(ifoodPayment.methods) ? ifoodPayment.methods : [];
    const ifoodBenefits: any[] = isIFood && Array.isArray(selectedOrder.benefits) ? selectedOrder.benefits : [];
    const money = (v: any) => {
      const n = Number(v);
      return Number.isFinite(n) ? `R$ ${n.toFixed(2)}` : '—';
    };
    const canRequestShipping = isIFood && String(selectedOrder.deliveredBy || '').toUpperCase() === 'MERCHANT' && selectedOrder.isPickup !== true;
    const eventCounts = orderEvents.reduce((acc: Record<string, number>, ev: any) => {
      const group = getEventGroupLabel(ev?.group);
      acc[group] = (acc[group] || 0) + 1;
      return acc;
    }, {});
    const latestEvent = orderEvents[0] || null;
    return (
      <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-xl shadow-2xl w-full max-w-3xl overflow-hidden">
          <div className="flex justify-between items-center px-6 py-4 border-b border-slate-100">
            <div>
              <h3 className="text-xl font-bold text-slate-800 flex items-center gap-3">
                Pedido {selectedOrder.displayId}
                <span className="text-xs font-semibold px-2 py-1 bg-slate-100 text-slate-600 rounded">{selectedOrder.channel}</span>
              </h3>
              <p className="text-sm text-slate-500">{selectedOrder.customerName}</p>
            </div>
            <button onClick={() => setSelectedOrder(null)} className="text-slate-400 hover:text-slate-600 text-sm font-semibold">Fechar</button>
          </div>

          <div className="p-6 space-y-4 max-h-[70vh] overflow-auto">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-xs text-slate-500 uppercase font-bold mb-1">Status</p>
                <span className={`px-3 py-1 rounded-full text-xs font-semibold ${
                  selectedOrder.status === OrderStatus.CANCELED ? 'bg-red-100 text-red-700' :
                  selectedOrder.status === OrderStatus.DELIVERED ? 'bg-green-100 text-green-700' :
                  'bg-yellow-100 text-yellow-700'
                }`}>
                  {selectedOrder.status}
                </span>
              </div>
              <div>
                <p className="text-xs text-slate-500 uppercase font-bold mb-1">Criado</p>
                <p className="text-sm text-slate-700">
                  {new Date(selectedOrder.createdAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-xs text-slate-500 uppercase font-bold mb-1">Cliente</p>
                <p className="text-sm text-slate-700 font-semibold">{selectedOrder.customerName}</p>
                {selectedOrder.customerPhone && <p className="text-xs text-slate-500">{selectedOrder.customerPhone}</p>}
                {selectedOrder.customerDocument && <p className="text-xs text-slate-500">Doc: {selectedOrder.customerDocument}</p>}
              </div>
              <div>
                <p className="text-xs text-slate-500 uppercase font-bold mb-1">Endereço</p>
                <p className="text-sm text-slate-700">{selectedOrder.deliveryAddress || 'Endereço não informado'}</p>
              </div>
            </div>

            {selectedOrder.channel === DeliveryChannel.IFOOD && (
              <>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs text-slate-500 uppercase font-bold mb-1">Tipo / Momento</p>
                    <p className="text-sm text-slate-700">
                      {selectedOrder.orderType || '—'} / {selectedOrder.orderTiming || '—'}
                    </p>
                    {selectedOrder.orderTiming === 'SCHEDULED' && (
                      <p className="text-xs text-slate-500 mt-1">
                        Preparo recomendado: {selectedOrder.preparationStartAt ? new Date(selectedOrder.preparationStartAt).toLocaleString('pt-BR') : '—'}
                      </p>
                    )}
                    {selectedOrder.orderTiming === 'SCHEDULED' && (selectedOrder.scheduledStartAt || selectedOrder.scheduledEndAt) && (
                      <p className="text-xs text-slate-500">
                        Janela: {selectedOrder.scheduledStartAt ? new Date(selectedOrder.scheduledStartAt).toLocaleString('pt-BR') : '—'} - {selectedOrder.scheduledEndAt ? new Date(selectedOrder.scheduledEndAt).toLocaleString('pt-BR') : '—'}
                      </p>
                    )}
                  </div>
                  <div>
                    <p className="text-xs text-slate-500 uppercase font-bold mb-1">Entrega iFood</p>
                    <p className="text-sm text-slate-700">deliveredBy: {selectedOrder.deliveredBy || '—'}</p>
                    {selectedOrder.pickupCode && <p className="text-xs text-slate-500">Código coleta: {selectedOrder.pickupCode}</p>}
                    {selectedOrder.deliveryDropCode && <p className="text-xs text-slate-500">PIN entrega: {selectedOrder.deliveryDropCode}</p>}
                    {selectedOrder.customerLocalizer && <p className="text-xs text-slate-500">Localizador: {selectedOrder.customerLocalizer}</p>}
                  </div>
                </div>

                {selectedOrder.deliveryObservations && (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                    <p className="text-xs text-slate-500 uppercase font-bold mb-1">Observações de entrega</p>
                    <p className="text-sm text-slate-700">{selectedOrder.deliveryObservations}</p>
                  </div>
                )}
              </>
            )}

            {isIFood && ifoodPayment && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                <p className="text-xs text-slate-500 uppercase font-bold mb-2">Pagamento iFood</p>
                <div className="grid grid-cols-2 gap-3 text-sm text-slate-700">
                  <div>
                    <p className="text-xs text-slate-500">Pago online</p>
                    <p className="font-semibold">{ifoodPayment.prepaid != null ? money(ifoodPayment.prepaid) : '—'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Pendente</p>
                    <p className="font-semibold">{ifoodPayment.pending != null ? money(ifoodPayment.pending) : '—'}</p>
                  </div>
                </div>
                {ifoodPaymentMethods.length > 0 && (
                  <div className="mt-3 space-y-1 text-xs text-slate-600">
                    {ifoodPaymentMethods.map((m, idx) => {
                      const type = String(m?.type || '').toUpperCase();
                      const method = String(m?.method || '').toUpperCase();
                      const brand = m?.card?.brand ? String(m.card.brand) : '';
                      const changeFor = m?.cash?.changeFor != null ? money(m.cash.changeFor) : '';
                      const parts = [type, method, brand].filter(Boolean).join(' ');
                      return (
                        <div key={idx}>
                          - {parts} {m?.value != null ? `(${money(m.value)})` : ''}{changeFor ? ` troco p/ ${changeFor}` : ''}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {isIFood && ifoodBenefits.length > 0 && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                <p className="text-xs text-slate-500 uppercase font-bold mb-2">Cupons / Benefícios</p>
                <div className="space-y-1 text-xs text-slate-700">
                  {ifoodBenefits.map((b, idx) => {
                    const value = b?.value != null ? money(b.value) : '—';
                    const target = String(b?.target || '').trim();
                    const sponsorship = Array.isArray(b?.sponsorshipValues) ? b.sponsorshipValues : [];
                    const sponsors = sponsorship
                      .map((s: any) => {
                        const name = String(s?.name || '').trim();
                        const val = s?.value != null ? money(s.value) : '';
                        return name && val ? `${name} ${val}` : null;
                      })
                      .filter(Boolean)
                      .join(' | ');
                    return (
                      <div key={idx}>
                        - {value}{target ? ` (${target})` : ''}{sponsors ? ` — ${sponsors}` : ''}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {isIFood && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs text-slate-500 uppercase font-bold">Negociacao (Handshake)</p>
                  {disputeLoading && <span className="text-xs text-slate-500">Carregando...</span>}
                </div>
                {disputeError && <p className="text-xs text-rose-600 mt-2">{disputeError}</p>}
                {!disputeLoading && orderDisputes.length === 0 && (
                  <p className="text-xs text-slate-500 mt-2">Nenhuma negociacao ativa.</p>
                )}

                <div className="mt-3 space-y-4">
                  {orderDisputes.map((d: any) => renderDisputeCard(d))}
                </div>
              </div>
            )}

            {isIFood && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs text-slate-500 uppercase font-bold">Eventos iFood</p>
                  <button
                    onClick={() => loadOrderEvents(selectedOrder.id)}
                    className="px-2 py-1 rounded border border-slate-200 text-[11px] font-semibold hover:bg-slate-100"
                    disabled={orderEventsLoading}
                  >
                    Atualizar
                  </button>
                </div>
                {orderEventsError && <p className="text-xs text-rose-600 mt-2">{orderEventsError}</p>}
                {orderEventsLoading && <p className="text-xs text-slate-500 mt-2">Carregando eventos...</p>}
                {!orderEventsLoading && orderEvents.length === 0 && (
                  <p className="text-xs text-slate-500 mt-2">Nenhum evento encontrado.</p>
                )}

                {!orderEventsLoading && orderEvents.length > 0 && (
                  <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-600">
                    <div className="bg-white border border-slate-200 rounded p-2">
                      <p className="text-slate-400">Ultimo evento</p>
                      <p className="font-semibold text-slate-700">
                        {latestEvent?.fullCode || latestEvent?.code || '—'}
                      </p>
                    </div>
                    <div className="bg-white border border-slate-200 rounded p-2">
                      <p className="text-slate-400">Total</p>
                      <p className="font-semibold text-slate-700">{orderEvents.length}</p>
                    </div>
                    {Object.keys(eventCounts).map((key) => (
                      <div key={key} className="bg-white border border-slate-200 rounded p-2">
                        <p className="text-slate-400">{key}</p>
                        <p className="font-semibold text-slate-700">{eventCounts[key] || 0}</p>
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-3 space-y-2">
                  {orderEvents.map((ev: any) => {
                    const code = String(ev?.code || '').toUpperCase();
                    const fullCode = String(ev?.fullCode || '').toUpperCase();
                    const group = getEventGroupLabel(ev?.group);
                    const desc = getEventDescription(code, fullCode);
                    const lines = summarizeEventMetadata(ev);
                    const createdAt = ev?.createdAt ? new Date(ev.createdAt).toLocaleString('pt-BR') : '—';
                    return (
                      <div key={ev.id} className="bg-white border border-slate-200 rounded p-2">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-xs font-bold text-slate-800">
                              {fullCode || code || 'EVENT'}
                            </p>
                            {desc && <p className="text-[11px] text-slate-600 mt-0.5">{desc}</p>}
                            <p className="text-[11px] text-slate-400 mt-0.5">{createdAt}</p>
                          </div>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                            {group}
                          </span>
                        </div>
                        {lines.length > 0 && (
                          <ul className="mt-2 text-[11px] text-slate-600 list-disc ml-4">
                            {lines.map((line, idx) => (
                              <li key={idx}>{line}</li>
                            ))}
                          </ul>
                        )}
                        {ev?.metadata && Object.keys(ev.metadata).length > 0 && (
                          <details className="mt-2 text-[11px] text-slate-500">
                            <summary className="cursor-pointer">Detalhes</summary>
                            <pre className="whitespace-pre-wrap mt-1">{JSON.stringify(ev.metadata, null, 2)}</pre>
                          </details>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {canRequestShipping && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                <p className="text-xs text-slate-500 uppercase font-bold mb-2">Shipping (Entregador iFood)</p>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={async () => {
                      try {
                        const avail: any = await getIFoodDeliveryAvailabilities(selectedOrder.id);
                        const quoteId = String(avail?.id || '').trim();
                        if (!quoteId) {
                          pushToast('warning', 'Nenhuma disponibilidade retornada pelo iFood.');
                          return;
                        }
                        const net = avail?.quote?.netValue != null ? money(avail.quote.netValue) : '—';
                        const etaMin = avail?.deliveryTime?.min != null ? Math.round(Number(avail.deliveryTime.min) / 60) : null;
                        const etaMax = avail?.deliveryTime?.max != null ? Math.round(Number(avail.deliveryTime.max) / 60) : null;
                        const ok = await uiConfirm(
                          'Solicitar entregador iFood',
                          `Custo: ${net}. ETA: ${etaMin ?? '—'}-${etaMax ?? '—'} min. Confirmar?`
                        );
                        if (!ok) return;
                        await requestIFoodDriver(selectedOrder.id, quoteId);
                        pushToast('success', 'Solicitação enviada ao iFood. Aguarde os eventos.', 'Shipping');
                      } catch (e: any) {
                        pushToast('error', e?.message || 'Falha ao solicitar entregador iFood.', 'Shipping');
                      }
                    }}
                    className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold"
                  >
                    Solicitar entregador
                  </button>
                  <button
                    onClick={async () => {
                      try {
                        await cancelIFoodDriverRequest(selectedOrder.id);
                        pushToast('success', 'Cancelamento solicitado.', 'Shipping');
                      } catch (e: any) {
                        pushToast('error', e?.message || 'Falha ao cancelar solicitação.', 'Shipping');
                      }
                    }}
                    className="px-3 py-2 rounded-lg border border-slate-200 text-sm font-semibold hover:bg-slate-100"
                  >
                    Cancelar solicitação
                  </button>
                  <button
                    onClick={async () => {
                      await openShippingTracking(selectedOrder);
                    }}
                    className="px-3 py-2 rounded-lg border border-slate-200 text-sm font-semibold hover:bg-slate-100"
                  >
                    Tracking
                  </button>
                </div>
                <p className="text-xs text-slate-500 mt-2">Use somente quando o pedido for elegível para Entrega Fácil.</p>
              </div>
            )}

            <div>
              <p className="text-xs text-slate-500 uppercase font-bold mb-2">Itens</p>
              <div className="bg-slate-50 border border-slate-200 rounded-lg divide-y divide-slate-200">
                {selectedOrder.items.map(item => (
                  <div key={item.id} className="p-3 flex justify-between text-sm">
                    <div>
                      <p className="font-semibold text-slate-800">{item.quantity}x {item.name}</p>
                      {item.observation && <p className="text-xs text-slate-500">Obs: {item.observation}</p>}
                    </div>
                    <p className="font-medium text-slate-700">R$ {(item.price * item.quantity).toFixed(2)}</p>
                  </div>
                ))}
                <div className="p-3 flex justify-between text-sm bg-slate-100 font-bold">
                  <span>Total</span>
                  <span>R$ {selectedOrder.totalAmount.toFixed(2)}</span>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              {selectedOrder.status !== OrderStatus.DELIVERED && selectedOrder.status !== OrderStatus.CANCELED && (
                <button
                  onClick={() => setCancelModalOrder(selectedOrder)}
                  className="px-4 py-2 text-sm font-semibold text-red-600 border border-red-200 rounded-lg hover:bg-red-50"
                >
                  Cancelar
                </button>
              )}
              {canAccept && (
                <button
                  onClick={() => { updateStatus(selectedOrder.id, OrderStatus.PREPARING); setSelectedOrder(null); }}
                  className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-bold rounded-lg"
                >
                  Aceitar e Enviar para Cozinha
                </button>
              )}
              <button
                onClick={() => setSelectedOrder(null)}
                className="px-4 py-2 text-sm font-semibold text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const getCancelReasonCode = (reason: any) => {
    const raw =
      reason?.code ??
      reason?.cancelCodeId ??
      reason?.cancelCode ??
      reason?.cancellationCode ??
      reason?.reasonCode ??
      reason?.id ??
      '';
    return String(raw || '').trim();
  };

  const getCancelReasonLabel = (reason: any) => {
    const label =
      reason?.description ??
      reason?.title ??
      reason?.details ??
      reason?.message ??
      '';
    const clean = String(label || '').trim();
    return clean || getCancelReasonCode(reason) || 'Motivo';
  };

  const renderCancelModal = () => {
    if (!cancelModalOrder) return null;
    const isIfood = cancelModalOrder.channel === DeliveryChannel.IFOOD;
    const reasons = (isIfood && ifoodCancelReasons.length)
      ? ifoodCancelReasons
      : CANCEL_REASONS.map((r) => ({ code: r.code, title: r.label }));
    const hasValidCodes = reasons.some((r: any) => Boolean(getCancelReasonCode(r)));
    const cancelDisabled = (isIfood && ifoodCancelLoading) || (isIfood && !cancelReason);
    return (
      <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-xl shadow-2xl w-full max-w-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
            <h3 className="font-bold text-slate-800">Cancelar Pedido {cancelModalOrder.displayId}</h3>
            <button onClick={() => setCancelModalOrder(null)} className="text-slate-400 hover:text-slate-600 text-sm font-semibold">Fechar</button>
          </div>
          <div className="p-6 space-y-4">
            <label className="block text-sm font-semibold text-slate-700">Motivo do cancelamento</label>
            <select
              className="w-full p-3 border border-slate-300 rounded-lg focus:ring-red-500 focus:border-red-500 text-sm"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              disabled={isIfood && ifoodCancelLoading}
            >
              {reasons.map((r: any) => {
                const code = getCancelReasonCode(r);
                const label = getCancelReasonLabel(r);
                return (
                  <option key={code || label} value={code} disabled={!code}>
                    {code ? `${label} (${code})` : label}
                  </option>
                );
              })}
            </select>
            {isIfood && ifoodCancelLoading && <p className="text-xs text-slate-500">Carregando motivos do iFood...</p>}
            {isIfood && !ifoodCancelLoading && !hasValidCodes && (
              <p className="text-xs text-rose-600">O iFood nao retornou codigos de cancelamento validos.</p>
            )}
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setCancelModalOrder(null)}
                className="px-4 py-2 text-sm font-semibold text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Voltar
              </button>
              <button
                onClick={() => handleCancelOrder(cancelModalOrder.id)}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-bold rounded-lg"
                disabled={cancelDisabled}
              >
                Confirmar cancelamento
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderFinance = () => {
    const filteredOrders = financeFilteredOrders;

    const summarize = (ordersToSummarize: Order[]) => {
      const delivered = ordersToSummarize.filter((o) => o.status === OrderStatus.DELIVERED);
      const canceled = ordersToSummarize.filter((o) => o.status === OrderStatus.CANCELED);
      const gross = delivered.reduce((acc, o) => acc + o.totalAmount, 0);
      let fees = 0;
      delivered.forEach((order) => {
        const feePercent = financeConfig.channelFees[order.channel] || 0;
        fees += order.totalAmount * (feePercent / 100);
      });
      const cogs = gross * (financeConfig.cogsPercentage / 100);
      const net = gross - fees - cogs;
      return {
        delivered,
        canceled,
        gross,
        fees,
        cogs,
        net
      };
    };

    if (companyOrders.length === 0) {
      return (
        <div className="space-y-6">
          <header className="flex flex-col md:flex-row md:justify-between md:items-center gap-4 mb-2">
            <div>
              <h2 className="text-2xl font-bold text-slate-800">Financeiro Inteligente</h2>
              <p className="text-slate-500 text-sm">Conciliação, fluxo de caixa e análise de rentabilidade.</p>
            </div>
          </header>
          {renderEmptyState(
            "Sem Dados Financeiros",
            "Para visualizar relatórios de lucro, taxas e faturamento, você precisa receber os primeiros pedidos.",
            "Ir para Pedidos",
            "ORDERS"
          )}
        </div>
      );
    }

    if (filteredOrders.length === 0) {
      return (
        <div className="space-y-6">
          <header className="flex flex-col md:flex-row md:justify-between md:items-center gap-4 mb-2">
            <div>
              <h2 className="text-2xl font-bold text-slate-800">Financeiro Inteligente</h2>
              <p className="text-slate-500 text-sm">Conciliação, fluxo de caixa e análise de rentabilidade.</p>
            </div>
          </header>
          {renderEmptyState(
            "Sem dados no período",
            "Ajuste os filtros ou aguarde pedidos concluídos para ver análises financeiras.",
            "Ir para Pedidos",
            "ORDERS"
          )}
        </div>
      );
    }

    const currentSummary = summarize(filteredOrders);
    const previousSummary = summarize(financePreviousOrders);

    const grossRevenue = currentSummary.gross;
    const totalFees = currentSummary.fees;
    const totalCOGS = currentSummary.cogs;
    const netResult = currentSummary.net;
    const completedCount = currentSummary.delivered.length;
    const canceledCount = currentSummary.canceled.length;

    const onlinePaid = currentSummary.delivered.reduce((acc, order) => {
      if (normalizePaymentBucket(order) !== 'ONLINE') return acc;
      const info = getPaymentInfo(order);
      if (info.prepaid > 0) return acc + info.prepaid;
      if (!info.payment && info.method === 'ONLINE') return acc + order.totalAmount;
      return acc;
    }, 0);

    const onlineReceivable = currentSummary.delivered.reduce((acc, order) => {
      if (normalizePaymentBucket(order) !== 'ONLINE') return acc;
      const info = getPaymentInfo(order);
      return info.pending > 0 ? acc + info.pending : acc;
    }, 0);

    const offlineRevenue = currentSummary.delivered.reduce((acc, order) => {
      if (normalizePaymentBucket(order) !== 'OFFLINE') return acc;
      const info = getPaymentInfo(order);
      if (info.pending > 0) return acc + info.pending;
      if (!info.payment && (info.method === 'CASH' || info.method === 'CARD_MACHINE')) {
        return acc + order.totalAmount;
      }
      return acc;
    }, 0);

    const unknownRevenue = currentSummary.delivered
      .filter((o) => normalizePaymentBucket(o) === 'UNKNOWN')
      .reduce((acc, o) => acc + o.totalAmount, 0);

    const ticketAverage = completedCount ? grossRevenue / completedCount : 0;
    const marginPercent = grossRevenue > 0 ? (netResult / grossRevenue) * 100 : 0;
    const cancelRate = (completedCount + canceledCount) > 0
      ? (canceledCount / (completedCount + canceledCount)) * 100
      : 0;

    const trendData = financeTrendData;
    const deltaGross = grossRevenue - (previousSummary.gross || 0);
    const deltaNet = netResult - (previousSummary.net || 0);
    const grossDeltaPct = previousSummary.gross > 0 ? (deltaGross / previousSummary.gross) * 100 : null;
    const netDeltaPct = previousSummary.net > 0 ? (deltaNet / previousSummary.net) * 100 : null;

    const channelMixData = Object.values(DeliveryChannel)
      .map((channel) => {
        const total = currentSummary.delivered
          .filter((o) => o.channel === channel)
          .reduce((acc, o) => acc + o.totalAmount, 0);
        return { name: channel, value: total };
      })
      .filter((c) => c.value > 0);

    const breakdownData = [
      { name: 'Bruto', value: grossRevenue },
      { name: 'Taxas', value: -totalFees },
      { name: 'CMV', value: -totalCOGS },
      { name: 'Líquido', value: netResult }
    ];

    const channelRows = Object.values(DeliveryChannel).map((channel) => {
      const channelDelivered = currentSummary.delivered.filter((o) => o.channel === channel);
      const total = channelDelivered.reduce((acc, o) => acc + o.totalAmount, 0);
      const count = channelDelivered.length;
      const feePct = financeConfig.channelFees[channel] || 0;
      const feeVal = total * (feePct / 100);
      const cogsVal = total * (financeConfig.cogsPercentage / 100);
      const net = total - feeVal - cogsVal;
      const margin = total > 0 ? (net / total) * 100 : 0;
      return { channel, total, count, feePct, feeVal, cogsVal, net, margin };
    }).sort((a, b) => b.total - a.total);

    return (
      <div className="space-y-6">
        <header className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold text-slate-800">Financeiro Inteligente</h2>
            <p className="text-slate-500 text-sm">Conciliação, fluxo de caixa e análise de rentabilidade.</p>
          </div>

          <div className="bg-white p-1 rounded-lg border border-slate-200 flex overflow-x-auto">
            <button 
              onClick={() => setFinanceDateRange('TODAY')}
              className={`px-4 py-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${financeDateRange === 'TODAY' ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
            >
               Hoje
            </button>
            <button 
              onClick={() => setFinanceDateRange('YESTERDAY')}
              className={`px-4 py-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${financeDateRange === 'YESTERDAY' ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
            >
               Ontem
            </button>
            <button 
              onClick={() => setFinanceDateRange('WEEK')}
              className={`px-4 py-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${financeDateRange === 'WEEK' ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
            >
               7 Dias
            </button>
            <button 
              onClick={() => setFinanceDateRange('MONTH')}
              className={`px-4 py-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${financeDateRange === 'MONTH' ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
            >
               Este Mês
            </button>
          </div>
        </header>

        <div className="flex flex-wrap gap-3 bg-white border border-slate-200 rounded-xl p-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Status</span>
            <select
              value={financeFilters.status}
              onChange={(e) => setFinanceFilters({ ...financeFilters, status: e.target.value as FinanceStatusFilter })}
              className="text-sm border border-slate-200 rounded-lg px-3 py-2 focus:ring-slate-500 focus:border-slate-500"
            >
              <option value="DELIVERED">Entregues</option>
              <option value="DELIVERED_AND_CANCELED">Entregues + Cancelados</option>
              <option value="ALL">Todos</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Canal</span>
            <select
              value={financeFilters.channel}
              onChange={(e) => setFinanceFilters({ ...financeFilters, channel: e.target.value as FinanceChannelFilter })}
              className="text-sm border border-slate-200 rounded-lg px-3 py-2 focus:ring-slate-500 focus:border-slate-500"
            >
              <option value="ALL">Todos</option>
              {Object.values(DeliveryChannel).map((channel) => (
                <option key={channel} value={channel}>{channel}</option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Pagamento</span>
            <select
              value={financeFilters.payment}
              onChange={(e) => setFinanceFilters({ ...financeFilters, payment: e.target.value as FinancePaymentFilter })}
              className="text-sm border border-slate-200 rounded-lg px-3 py-2 focus:ring-slate-500 focus:border-slate-500"
            >
              <option value="ALL">Todos</option>
              <option value="ONLINE">Online</option>
              <option value="OFFLINE">Offline</option>
              <option value="UNKNOWN">Não informado</option>
            </select>
          </div>
          <div className="ml-auto text-xs text-slate-500 flex items-center gap-2">
            <span>Pedidos concluídos: <span className="font-semibold text-slate-700">{completedCount}</span></span>
            <span className="text-slate-300">â¢</span>
            <span>Cancelados: <span className="font-semibold text-slate-700">{canceledCount}</span></span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-slate-500 text-xs font-bold uppercase tracking-wider">Faturamento Bruto</p>
                <h3 className="text-2xl font-bold text-slate-800 mt-1">R$ {grossRevenue.toFixed(2)}</h3>
                <p className="text-xs text-slate-400 mt-2">{completedCount} entregues</p>
                {grossDeltaPct != null && (
                  <div className={`mt-2 inline-flex items-center gap-1 text-xs font-semibold ${deltaGross >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                    {deltaGross >= 0 ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
                    {Math.abs(grossDeltaPct).toFixed(1)}% vs período anterior
                  </div>
                )}
              </div>
              <div className="p-2 bg-slate-100 rounded-lg text-slate-600">
                <TrendingUp size={24} />
              </div>
            </div>
          </div>

          <div className="bg-white p-6 rounded-xl border border-emerald-200 shadow-sm">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-emerald-700 text-xs font-bold uppercase tracking-wider">Lucro Líquido (Est.)</p>
                <h3 className="text-2xl font-bold text-emerald-700 mt-1">R$ {netResult.toFixed(2)}</h3>
                <p className="text-xs text-emerald-600 mt-2">Margem: {marginPercent.toFixed(1)}%</p>
                {netDeltaPct != null && (
                  <div className={`mt-2 inline-flex items-center gap-1 text-xs font-semibold ${deltaNet >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                    {deltaNet >= 0 ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
                    {Math.abs(netDeltaPct).toFixed(1)}% vs período anterior
                  </div>
                )}
              </div>
              <div className="p-2 bg-emerald-100 rounded-lg text-emerald-700">
                <Wallet size={24} />
              </div>
            </div>
          </div>

          <div className="bg-white p-6 rounded-xl border border-indigo-200 shadow-sm">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-indigo-700 text-xs font-bold uppercase tracking-wider">Ticket Médio</p>
                <h3 className="text-2xl font-bold text-indigo-700 mt-1">R$ {ticketAverage.toFixed(2)}</h3>
                <p className="text-xs text-indigo-500 mt-2">Por pedido entregue</p>
              </div>
              <div className="p-2 bg-indigo-100 rounded-lg text-indigo-700">
                <DollarSign size={24} />
              </div>
            </div>
          </div>

          <div className="bg-white p-6 rounded-xl border border-blue-200 shadow-sm">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-blue-700 text-xs font-bold uppercase tracking-wider">A Receber (Online)</p>
                <h3 className="text-2xl font-bold text-blue-700 mt-1">R$ {onlineReceivable.toFixed(2)}</h3>
                <p className="text-xs text-blue-500 mt-2">Plataformas e gateways</p>
                {onlinePaid > 0 && (
                  <p className="text-[11px] text-blue-400 mt-1">Pago online: R$ {onlinePaid.toFixed(2)}</p>
                )}
              </div>
              <div className="p-2 bg-blue-100 rounded-lg text-blue-700">
                <CreditCard size={24} />
              </div>
            </div>
          </div>

          <div className="bg-white p-6 rounded-xl border border-orange-200 shadow-sm">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-orange-700 text-xs font-bold uppercase tracking-wider">Dinheiro em Caixa</p>
                <h3 className="text-2xl font-bold text-orange-700 mt-1">R$ {offlineRevenue.toFixed(2)}</h3>
                <p className="text-xs text-orange-600 mt-2">Maquininha + espécie</p>
              </div>
              <div className="p-2 bg-orange-100 rounded-lg text-orange-700">
                <Banknote size={24} />
              </div>
            </div>
          </div>

          <div className="bg-white p-6 rounded-xl border border-rose-200 shadow-sm">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-rose-700 text-xs font-bold uppercase tracking-wider">Taxa de Cancelamento</p>
                <h3 className="text-2xl font-bold text-rose-700 mt-1">{cancelRate.toFixed(1)}%</h3>
                <p className="text-xs text-rose-500 mt-2">Cancelados no período</p>
              </div>
              <div className="p-2 bg-rose-100 rounded-lg text-rose-700">
                <AlertCircle size={24} />
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white p-6 rounded-xl border border-slate-200 shadow-sm flex flex-col h-[380px]">
            <h3 className="font-bold text-slate-700 mb-4 flex items-center gap-2">
              <Calendar size={18} /> Tendência de Vendas
            </h3>
            <div className="flex-1 w-full min-h-0">
              {trendData.length > 0 && trendData.some(d => d.value > 0) ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trendData}>
                    <defs>
                      <linearGradient id="colorRevenue" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#4f46e5" stopOpacity={0.8}/>
                        <stop offset="95%" stopColor="#4f46e5" stopOpacity={0}/>
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" axisLine={false} tickLine={false} />
                    <YAxis axisLine={false} tickLine={false} tickFormatter={(value) => `R$${value}`} />
                    <Tooltip formatter={(value: number) => [`R$ ${value.toFixed(2)}`, 'Vendas']} />
                    <Area 
                      type="monotone" 
                      dataKey="value" 
                      stroke="#4f46e5" 
                      fillOpacity={1} 
                      fill="url(#colorRevenue)" 
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex items-center justify-center h-full text-slate-400">Sem dados históricos recentes</div>
              )}
            </div>
          </div>

          <div className="space-y-6">
            <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm h-[185px]">
              <h3 className="font-bold text-slate-700 mb-3 flex items-center gap-2">
                <TrendingUp size={18} /> Breakdown de Lucro
              </h3>
              <div className="h-[120px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={breakdownData}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" axisLine={false} tickLine={false} />
                    <YAxis axisLine={false} tickLine={false} />
                    <Tooltip formatter={(value: number) => [`R$ ${value.toFixed(2)}`, '']} />
                    <Bar dataKey="value" fill="#0f172a" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm h-[185px]">
              <h3 className="font-bold text-slate-700 mb-3 flex items-center gap-2">
                <Grid size={18} /> Mix por Canal
              </h3>
              <div className="h-[120px]">
                {channelMixData.length ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={channelMixData} dataKey="value" nameKey="name" innerRadius={35} outerRadius={55} paddingAngle={4}>
                        {channelMixData.map((_, idx) => (
                          <Cell key={idx} fill={['#6366f1', '#f97316', '#0ea5e9', '#22c55e', '#f43f5e'][idx % 5]} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(value: number) => [`R$ ${value.toFixed(2)}`, '']} />
                    </PieChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="flex items-center justify-center h-full text-slate-400 text-sm">Sem mix disponível</div>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="bg-slate-50 p-6 rounded-xl border border-slate-200">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-bold text-slate-800 flex items-center gap-2">
              <Settings2 size={18} /> Parâmetros de Custos
            </h3>
            <button
              onClick={handleSaveFinanceConfig}
              disabled={!isFinanceConfigDirty() || financeSaving}
              className="px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-semibold hover:bg-black disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {financeSaving ? 'Salvando...' : 'Salvar'}
            </button>
          </div>
          <p className="text-xs text-slate-500 mb-4">
            Ajuste as taxas para obter um cálculo de lucro líquido mais preciso.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">CMV Médio (Custo Comida) %</label>
              <div className="relative">
                <input 
                  type="number" 
                  value={financeConfig.cogsPercentage}
                  onChange={(e) => setFinanceConfig({ ...financeConfig, cogsPercentage: parseFloat(e.target.value) || 0 })}
                  className="w-full pl-9 p-2 border border-slate-300 rounded focus:ring-slate-500 focus:border-slate-500"
                />
                <Percent size={14} className="absolute left-3 top-3 text-slate-400" />
              </div>
            </div>

            <div className="border border-slate-200 rounded-lg p-3 bg-white">
              <label className="block text-xs font-bold text-slate-500 mb-3 uppercase">Taxas por Canal (%)</label>
              <div className="space-y-2">
                {Object.values(DeliveryChannel).map(channel => (
                  <div key={channel} className="flex items-center justify-between">
                    <span className="text-sm text-slate-700">{channel}</span>
                    <input 
                      type="number"
                      step="0.1"
                      value={financeConfig.channelFees[channel] ?? 0}
                      onChange={(e) => setFinanceConfig({
                        ...financeConfig, 
                        channelFees: {
                          ...financeConfig.channelFees,
                          [channel]: parseFloat(e.target.value) || 0
                        }
                      })}
                      className="w-24 p-1 text-right text-sm border border-slate-300 rounded focus:ring-slate-500 focus:border-slate-500"
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
          <h3 className="font-bold text-slate-800 mb-4">Detalhamento Financeiro por Canal</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="bg-slate-50">
                <tr>
                  <th className="p-3 text-slate-600">Canal</th>
                  <th className="p-3 text-slate-600">Pedidos</th>
                  <th className="p-3 text-slate-600">Vendas Brutas</th>
                  <th className="p-3 text-slate-600">Taxas Plataforma</th>
                  <th className="p-3 text-slate-600">CMV (Est.)</th>
                  <th className="p-3 text-slate-600">Resultado Líquido</th>
                  <th className="p-3 text-slate-600">Margem %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {channelRows.map((row) => (
                  <tr key={row.channel} className={row.total === 0 ? 'text-slate-400' : ''}>
                    <td className="p-3 font-medium">{row.channel}</td>
                    <td className="p-3">{row.count}</td>
                    <td className="p-3 font-bold text-slate-800">R$ {row.total.toFixed(2)}</td>
                    <td className="p-3 text-red-500">
                      - R$ {row.feeVal.toFixed(2)} <span className="text-xs text-slate-400">({row.feePct}%)</span>
                    </td>
                    <td className="p-3 text-orange-500">- R$ {row.cogsVal.toFixed(2)}</td>
                    <td className="p-3 text-emerald-700 font-bold">R$ {row.net.toFixed(2)}</td>
                    <td className="p-3">
                      <span className={`px-2 py-1 rounded-full text-xs font-semibold ${row.margin >= 20 ? 'bg-emerald-100 text-emerald-700' : row.margin >= 10 ? 'bg-amber-100 text-amber-700' : 'bg-rose-100 text-rose-700'}`}>
                        {row.margin.toFixed(1)}%
                      </span>
                    </td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-bold">
                  <td className="p-3">TOTAIS</td>
                  <td className="p-3">{completedCount}</td>
                  <td className="p-3">R$ {grossRevenue.toFixed(2)}</td>
                  <td className="p-3 text-red-600">- R$ {totalFees.toFixed(2)}</td>
                  <td className="p-3 text-orange-600">- R$ {totalCOGS.toFixed(2)}</td>
                  <td className="p-3 text-emerald-700">R$ {netResult.toFixed(2)}</td>
                  <td className="p-3">{marginPercent.toFixed(1)}%</td>
                </tr>
              </tbody>
            </table>
          </div>
          {unknownRevenue > 0 && (
            <p className="mt-3 text-xs text-slate-500">
              Pagamentos não informados no período: <span className="font-semibold text-slate-700">R$ {unknownRevenue.toFixed(2)}</span>
            </p>
          )}
        </div>
      </div>
    );
  };
  if (!isAuthenticated) {
    return <AuthPage onLogin={handleLogin} />;
  }

  return (
    <div className="flex h-screen bg-slate-50 overflow-hidden">
      <Sidebar 
        currentView={currentView} 
        onChangeView={setCurrentView} 
        isMobileOpen={isMobileOpen} 
        setIsMobileOpen={setIsMobileOpen} 
        companies={companies} 
        selectedCompanyId={selectedCompanyId} 
        onSelectCompany={(id) => setSelectedCompanyId(id)} 
        currentUser={currentUser} 
        onLogout={handleLogout}
      />
      
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden relative">
        <div className="md:hidden p-4 bg-white shadow-sm flex items-center justify-between z-10">
           <div className="flex items-center gap-2">
             <span className="font-bold text-lg text-slate-800">DeliveryHub</span>
             {(() => {
               const meta = getCompanyStatusMeta(companyStatus);
               return (
                 <span className={`px-2 py-1 text-xs font-bold rounded-full ${meta.pill}`} title={companyStatusMessage || undefined}>
                   {meta.label}
                 </span>
               );
             })()}
           </div>
           <button onClick={() => setIsMobileOpen(true)} className="p-2 bg-slate-100 rounded">
             <span className="sr-only">Menu</span>
             <div className="space-y-1">
               <div className="w-5 h-0.5 bg-slate-600"></div>
               <div className="w-5 h-0.5 bg-slate-600"></div>
               <div className="w-5 h-0.5 bg-slate-600"></div>
             </div>
           </button>
        </div>

        <div className="flex-1 overflow-auto p-4 md:p-8">
            {isLoading && companies.length === 0 ? (
                <div className="flex items-center justify-center h-full">
                    <div className="flex flex-col items-center gap-4">
                        <RefreshCw className="animate-spin text-red-600" size={32} />
                        <p className="text-slate-500 font-medium">Conectando aos marketplaces...</p>
                        <p className="text-xs text-slate-400">Autenticando API {currentCompany?.name}</p>
                    </div>
                </div>
            ) : (
                <div className="max-w-7xl mx-auto h-full">
                    <div className="flex items-center gap-2 mb-4">
                      {(() => {
                        const meta = getCompanyStatusMeta(companyStatus);
                        return (
                          <span className={`px-3 py-1 rounded-full text-xs font-bold ${meta.pill}`} title={companyStatusMessage || undefined}>
                            {meta.label === 'Aberto' ? 'Loja aberta' : `Status: ${meta.label}`}
                          </span>
                        );
                      })()}
                    </div>
                    {currentView === 'DASHBOARD' && renderDashboard()}
                    {currentView === 'ORDERS' && renderOrders()}
                    {currentView === 'KITCHEN' && renderKitchen()}
                    {currentView === 'EXPEDITION' && renderExpedition()}
                    {currentView === 'FINISHED' && renderFinished()}
                    {currentView === 'KANBAN' && (
                        <KanbanBoard
                          orders={companyOrders}
                          onRequestCancel={(order) => setCancelModalOrder(order)}
                          onViewOrder={(order) => {
                            setSelectedOrder(order);
                            setCurrentView('ORDERS');
                          }}
                          onNotify={(type, message) => pushToast(type as any, message)}
                          onMoveStatus={(orderId, newStatus) => {
                            const target = orders.find(o => o.id === orderId);
                            if (!target) return;
                            if (newStatus === OrderStatus.CANCELED) {
                              setCancelModalOrder(target);
                              return;
                            }
                             if (newStatus === OrderStatus.DELIVERING) {
                              if (isIFoodLogistics(target)) {
                                pushToast('warning', 'Pedidos com logística iFood não devem ser enviados para "Em Rota" no seu sistema.');
                                return;
                              }
                              if (target.isPickup) {
                                pushToast('warning', 'Este pedido é retirada e não deve ir para "Em Rota". Finalize quando o cliente retirar.');
                                return;
                              }
                              setAssignDriverOrder(target);
                              return;
                            }
                            const rank = (s: OrderStatus) => ({
                              [OrderStatus.PENDING]: 1,
                              [OrderStatus.PREPARING]: 2,
                              [OrderStatus.READY]: 3,
                              [OrderStatus.DELIVERING]: 4,
                              [OrderStatus.DELIVERED]: 5,
                              [OrderStatus.CANCELED]: 99,
                            } as any)[s] || 0;
                            if (rank(newStatus) < rank(target.status)) {
                              pushToast('warning', 'Não é possível voltar o status. Só é permitido avançar.');
                              return;
                            }
                            updateStatus(orderId, newStatus);
                          }}
                        />
                    )}
                    {currentView === 'FINANCE' && renderFinance()}
                    {currentView === 'NEGOTIATIONS' && renderNegotiations()}
                    {currentView === 'QUALITY' && (
                        <QualityModule 
                            issues={companyIssues}
                            orders={companyOrders}
                            onAddIssue={handleAddIssue}
                            onResolveIssue={handleResolveIssue}
                            onDeleteIssue={handleDeleteIssue}
                        />
                    )}
                    {currentView === 'API_EXTERNA' && currentCompany && (
                      <ExternalApiModule
                        companyId={selectedCompanyId}
                        companyName={currentCompany.name}
                        onConfirm={uiConfirm}
                        onNotify={(type, message, title) => pushToast(type as any, message, title)}
                      />
                    )}
                    {/* {currentView === 'DEV' && currentUser?.role === 'ADMIN' && (
                        <div className="bg-white border border-dashed border-slate-300 rounded-xl p-6 shadow-sm space-y-4">
                          <h3 className="text-xl font-bold text-slate-800">Área de Desenvolvimento / Testes</h3>
                          <p className="text-sm text-slate-600">Use para validar integrações antes de liberar na operação. Removeremos depois de finalizar.</p>
                          <div className="grid md:grid-cols-2 gap-4">
                            <div className="p-4 border border-slate-200 rounded-lg bg-slate-50">
                              <h4 className="font-semibold text-slate-800 mb-2">Painel removido</h4>
                              <p className="text-sm text-slate-600 mb-3">Impressão removida.</p>
                              <pre className="bg-slate-900 text-white text-xs rounded p-3 overflow-x-auto">
{`# no host Windows
npm install
npm start  # escuta em 43110`}
                              </pre>
                              <p className="text-xs text-slate-500 mt-2">O painel abaixo chama http://localhost:43110.</p>
                            </div>
                            <div className="p-4 border border-slate-200 rounded-lg">
                              <span />
                            </div>
                          </div>
                          <p className="text-xs text-slate-500">Após validarmos, podemos remover este módulo.</p>
                        </div>
                    )} */}
                    {currentView === 'USERS' && currentUser?.role === 'ADMIN' && (
                        <UserManagement
                          users={companyUsers}
                          currentUser={currentUser}
                          onAddUser={handleAddUser}
                          onUpdateUser={handleUpdateUser}
                          onDeleteUser={handleDeleteUser}
                          companies={companies}
                        />
                    )}
                    {currentView === 'COMPANIES' && currentUser?.role === 'ADMIN' && (
                        <CompanyManagement
                            companies={companies}
                            onAddCompany={handleAddCompany}
                            onUpdateCompany={handleUpdateCompany}
                            onDeleteCompany={handleDeleteCompany}
                            onSelectCompany={(id) => setSelectedCompanyId(id)}
                            selectedCompanyId={selectedCompanyId}
                            onConfirm={uiConfirm}
                            onNotify={(type, message, title) => pushToast(type as any, message, title)}
                        />
                    )}
                    {currentView === 'SETTINGS' && (
                        currentCompany ? (
                        <div className="space-y-4">
                          <IntegrationSettings 
                              company={currentCompany} 
                              onUpdateCompany={handleUpdateCompany} 
                          />
                        </div>
                        ) : (
                         <div className="flex flex-col items-center justify-center h-full text-slate-400">
                            <Settings2 size={48} className="mb-4 opacity-50" />
                            <p className="font-medium">Nenhuma empresa encontrada</p>
                            <p className="text-sm">Cadastre uma nova unidade para configurar integrações.</p>
                         </div>
                        )
                    )}
                    
                </div>
            )}
        </div>

        <DriverModal 
          isOpen={isDriverModalOpen} 
          onClose={() => setIsDriverModalOpen(false)} 
          drivers={companyDrivers} 
          onAddDriver={handleAddDriver} 
          onEditDriver={handleEditDriver}
          onRemoveDriver={handleRemoveDriver}
        />
        <ShippingTrackingModal
          isOpen={shippingTrackingOpen}
          orderLabel={shippingTrackingOrderLabel}
          loading={shippingTrackingLoading}
          error={shippingTrackingError}
          data={shippingTrackingData}
          onClose={() => {
            setShippingTrackingOpen(false);
            setShippingTrackingLoading(false);
            setShippingTrackingError(null);
            setShippingTrackingData(null);
            setShippingTrackingOrderId('');
            setShippingTrackingOrderLabel('');
          }}
          onRefresh={refreshShippingTracking}
        />
        {renderOrderModal()}
        {renderCancelModal()}
        {renderAssignDriverModal()}
        {showDeletePrompt && (
          <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-xl shadow-2xl w-full max-w-md overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                <h3 className="font-bold text-slate-800">Excluir Pedido</h3>
                <button onClick={() => setShowDeletePrompt(null)} className="text-slate-400 hover:text-slate-600 text-sm font-semibold">Fechar</button>
              </div>
              <div className="p-6 space-y-4">
                <div className="flex justify-end gap-3">
                  <button
                    onClick={() => setShowDeletePrompt(null)}
                    className="px-4 py-2 text-sm font-semibold text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50"
                  >
                    Voltar
                  </button>
                  <button
                    onClick={async () => {
                      const confirm1 = await uiConfirm('Excluir pedido', 'Tem certeza que deseja excluir este pedido? Esta ação não pode ser desfeita.', 'Excluir', 'Voltar');
                      if (!confirm1) return;
                      const confirm2 = await uiConfirm('Confirmar exclusão', 'Confirme novamente para excluir o pedido.', 'Confirmar', 'Cancelar');
                      if (!confirm2) return;
                      deleteOrderFromFirestore(showDeletePrompt.orderId).then(() => {
                        setOrders(prev => prev.filter(o => o.id !== showDeletePrompt.orderId));
                        setShowDeletePrompt(null);
                      }).catch(err => {
                        console.error('Failed to delete order', err);
                        pushToast('error', 'Erro ao excluir pedido. Tente novamente.');
                      });
                    }}
                    className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-bold rounded-lg"
                  >
                    Excluir
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        <ToastStack toasts={toasts} onDismiss={dismissToast} />
        <IfoodWidgetManager
          companies={companies}
          selectedCompanyId={selectedCompanyId}
          selectedOrderId={selectedOrder?.id}
          onNotify={(type, message, title) => pushToast(type as any, message, title)}
        />
        <DialogModal
          open={!!dialogConfig}
          config={dialogConfig}
          inputValue={dialogInput}
          onChangeInput={setDialogInput}
          onCancel={() => {
            if (dialogConfig?.kind === 'confirm') return closeDialog(false);
            if (dialogConfig?.kind === 'prompt') return closeDialog(null);
            return closeDialog(undefined);
          }}
          onConfirm={() => {
            if (dialogConfig?.kind === 'prompt') return closeDialog(dialogInput);
            if (dialogConfig?.kind === 'confirm') return closeDialog(true);
            return closeDialog(undefined);
          }}
        />

      </main>
    </div>
  );
}

export default App;
