
export enum OrderStatus {
  PENDING = 'PENDING',       // Novo pedido
  PREPARING = 'PREPARING',   // Na cozinha
  READY = 'READY',           // Pronto / Expedição
  DELIVERING = 'DELIVERING', // Com motoboy
  DELIVERED = 'DELIVERED',   // Entregue
  CANCELED = 'CANCELED'      // Cancelado
}

export enum DeliveryChannel {
  IFOOD = 'iFood',
  KEETA = 'Keeta',
  NINETYNINE = '99Food',
  ANOTAAI = 'Anota AI',
  OWN_APP = 'App Próprio'
}

export type PaymentMethod = 'ONLINE' | 'CASH' | 'CARD_MACHINE';

export interface OrderItem {
  id: string;
  name: string;
  quantity: number;
  price: number;
  observation?: string;
  completed?: boolean; // New field for checklist
}

export interface Driver {
  id: string;
  name: string;
  phone: string;
  vehicleType: 'MOTO' | 'BIKE' | 'CAR';
  driverType?: 'FIXO' | 'FREELANCER' | 'PLATAFORMA';
  platformName?: string;
  status: 'AVAILABLE' | 'BUSY';
  activeOrders: number;
  companyId: string; // Multi-tenant support
}

export interface Order {
  id: string;
  displayId: string; // e.g., #1234
  customerName: string;
  customerPhone?: string;
  customerDocument?: string;
  deliveryAddress?: string;
   isPickup?: boolean;
  channel: DeliveryChannel;
  items: OrderItem[];
  status: OrderStatus;
  createdAt: number; // timestamp
  totalAmount: number;
  driverId?: string;
  estimatedDeliveryTime?: number; // timestamp
  issueReported?: string; // For quality module
  companyId: string; // Multi-tenant support
  paymentMethod?: PaymentMethod; // New field for finance

  // iFood fields (optional)
  orderType?: string;
  orderTiming?: string;
  preparationStartAt?: number;
  scheduledStartAt?: number;
  scheduledEndAt?: number;
  deliveredBy?: string;
  pickupCode?: string;
  deliveryDropCode?: string;
  customerLocalizer?: string;
  deliveryObservations?: string;
  payment?: any;
  benefits?: any;
  ifoodOrder?: any;
  ifoodEvent?: any;
  requiresDeliveryCode?: boolean;
}

export interface FinancialMetric {
  channel: DeliveryChannel;
  grossRevenue: number;
  fees: number;
  netRevenue: number;
  orderCount: number;
}

export interface FinanceConfig {
  cogsPercentage: number; // Cost of Goods Sold %
  channelFees: Record<DeliveryChannel, number>; // e.g. { 'iFood': 23.0 }
}

// Multi-tenant & Integration Types

export interface Company {
  id: string;
  name: string;
  logoUrl?: string; // Placeholder for UI
  cnpj?: string;
  address?: string;
  phone?: string;
  isActive: boolean;
  integrations: IntegrationConfig[];
  openingHours?: OpeningShift[];
  currentInterruption?: StoreInterruption | null;
  autoOpen?: boolean;
  autoAcceptIFood?: boolean;
  printEnabled?: boolean;
  printAutoOnAccept?: boolean;
  printFeedLines?: number;
  printPrinterName?: string;
  financeConfig?: FinanceConfig;
}

// Global System Settings (Separate from Company)

export type IntegrationProvider = 'IFOOD' | 'KEETA' | '99FOOD' | 'ANOTAAI' | 'OWN_DELIVERY';

export type IntegrationStatus = 'CONNECTED' | 'DISCONNECTED' | 'ERROR' | 'PENDING';

export interface IntegrationConfig {
  provider: IntegrationProvider;
  status: IntegrationStatus;
  isEnabled: boolean;
  lastSync?: number;
  lastErrorMessage?: string; // Detalhe do erro para exibição na UI
  credentials: IFoodCredentials | KeetaCredentials | NinetyNineCredentials | AnotaAICredentials | Record<string, any>;
}

// Specific API Requirements based on documentation research

export interface IFoodCredentials {
  merchantId: string;
}

export interface KeetaCredentials {
  storeId: string;
  apiToken: string;
}

export interface NinetyNineCredentials {
  appId: string;
  appSecret: string;
  storeId: string;
}

export interface AnotaAICredentials {
  apiToken: string;
}

export type DayOfWeek = 'MONDAY' | 'TUESDAY' | 'WEDNESDAY' | 'THURSDAY' | 'FRIDAY' | 'SATURDAY' | 'SUNDAY';

export interface OpeningShift {
  dayOfWeek: DayOfWeek;
  start: string; // HH:MM:SS
  duration: number; // minutes
}

export interface StoreInterruption {
  id: string;
  start: string; // ISO
  end?: string; // ISO
  reason?: string;
}

// Quality Module Types

export enum IssueType {
  WRONG_ITEM = 'Item Errado',
  MISSING_ITEM = 'Item Faltando',
  DELAY = 'Atraso Excessivo',
  PACKAGING = 'Embalagem Danificada',
  QUALITY = 'Qualidade da Comida',
  OTHER = 'Outros'
}

export interface QualityIssue {
  id: string;
  orderDisplayId?: string; // Optional link to specific order
  type: IssueType;
  description: string;
  channel: DeliveryChannel;
  cost: number; // Financial loss (refund, coupon cost, remaking cost)
  reportedAt: number;
  status: 'OPEN' | 'RESOLVED';
  companyId: string;
}

// User & Auth Types
export type UserRole = 'ADMIN' | 'STAFF';

// Navigation Views
export type ViewName =
  | 'DASHBOARD'
  | 'ORDERS'
  | 'KITCHEN'
  | 'EXPEDITION'
  | 'FINISHED'
  | 'KANBAN'
  | 'FINANCE'
  | 'QUALITY'
  | 'NEGOTIATIONS'
  | 'SETTINGS'
  | 'API_EXTERNA'
  | 'USERS'
  | 'COMPANIES';

export interface ExternalApiToken {
  id: string;
  name: string;
  scopes: string[];
  createdAt: number;
  expiresAt?: number;
  lastUsedAt?: number;
  revokedAt?: number;
  tokenPrefix?: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  companyId: string;
  allowedCompanies?: string[];
  permissions: ViewName[]; // Lista de módulos permitidos
  password?: string; // Note: In a real app, never store plain passwords on frontend
  createdAt: number;
}
