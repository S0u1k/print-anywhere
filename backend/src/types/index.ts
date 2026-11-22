export type JobStatus =
  | 'CREATED'
  | 'UPLOADING'
  | 'UPLOADED'
  | 'QUEUED'
  | 'DISPATCHED'
  | 'SENT_TO_DEVICE'
  | 'RECEIVED_BY_DEVICE'
  | 'RECEIVED_BY_GATEWAY'
  | 'VALIDATING'
  | 'RENDERING'
  | 'SUBMITTED_TO_PRINTER'
  | 'SPOOLING'
  | 'PRINTING'
  | 'DATA_ACCEPTED'
  | 'SPOOLER_COMPLETED'
  | 'COMPLETED'
  | 'SIMULATED_COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  | 'STATUS_UNKNOWN';

export type GatewayType = 'WINDOWS_HOST' | 'ANDROID_USB';

export type DeviceRole = 'CONTROLLER' | 'WINDOWS_GATEWAY' | 'ANDROID_GATEWAY';

export type DeviceType = 'LAPTOP' | 'PHONE' | 'TABLET' | 'DESKTOP';

export type PairingStatus = 'PENDING' | 'CLAIMED' | 'APPROVED' | 'COMPLETED' | 'EXPIRED' | 'CANCELLED';

export interface User {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export interface GuestWorkspace {
  id: string;
  name: string;
  ownershipKeyHash: string;
  recoveryKeyHash: string;
  pairedDeviceIds: string[];
  createdAt: number;
  lastActiveAt: number;
  expiresAt?: number;
}

export interface DeviceSummary {
  deviceId: string;
  name: string;
  deviceType: DeviceType;
  os: string;
  role: DeviceRole;
  gatewayType?: GatewayType;
  printerModel?: string | null;
}

export interface Device {
  id: string;
  userId?: string;
  workspaceId?: string;
  name: string;
  deviceType?: DeviceType;
  gatewayType?: GatewayType;
  roles?: DeviceRole[];
  deviceToken?: string;
  isOnline: boolean;
  isPrinterConnected: boolean;
  printerModel: string | null;
  printerVid: number | string | null;
  printerPid: number | string | null;
  activeBackend: string;
  batteryPercent: number;
  osVersion?: string;
  lastSeenAt: number | null;
  isRevoked?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface DeviceCredential {
  id: string;
  deviceId: string;
  workspaceId?: string;
  userId?: string;
  tokenHash: string;
  role: DeviceRole;
  createdAt: number;
  lastUsedAt: number;
  isRevoked: boolean;
}

export interface PairingSession {
  id: string;
  pairingCode: string; // 8-character manual code (e.g., "7492-8163")
  qrToken: string; // Cryptographic single-use token embedded in QR
  workspaceId?: string;
  userId?: string;
  initiatorDevice: DeviceSummary;
  claimerDevice?: DeviceSummary;
  initiatorToken?: string;
  claimerToken?: string;
  status: PairingStatus;
  attempts: number;
  maxAttempts: number;
  expiresAt: number; // 2 minutes expiry
  completedAt?: number;
  createdAt: number;
}

export interface Printer {
  id: string;
  deviceId: string;
  workspaceId?: string;
  userId?: string;
  name: string;
  manufacturer: string;
  model: string;
  gatewayType: GatewayType;
  connectionType: 'USB' | 'USB_OTG';
  driverIdentifier: string;
  compatibilityStatus: 'COMPATIBLE' | 'TESTED' | 'DIAGNOSTIC_REQUIRED';
  isOnline: boolean;
  status: 'READY' | 'PRINTING' | 'BUSY' | 'ERROR' | 'OFFLINE';
  lastSeenAt: number;
  capabilities?: {
    color: boolean;
    duplex: boolean;
    dpi: number[];
    paperSizes: string[];
  };
  errorMessage?: string | null;
  vendorId?: number | string;
  productId?: number | string;
  ieee1284String?: string | null;
  backend?: string;
  isTargetCanon?: boolean;
  createdAt: number;
}

export interface PrintOptions {
  copies: number;
  pageRange: string;
  paperSize: 'A4' | 'LETTER';
  orientation: 'PORTRAIT' | 'LANDSCAPE';
  colorMode: 'COLOR' | 'MONOCHROME';
  dpi: number;
}

export interface PrintJob {
  id: string;
  userId?: string;
  workspaceId?: string;
  deviceId: string;
  gatewayType?: GatewayType;
  printerId?: string;
  fileName: string;
  originalName: string;
  fileSize: number;
  mimeType: string;
  filePath: string;
  downloadToken: string;
  fileHash?: string;
  status: JobStatus;
  options: PrintOptions;
  totalPages: number;
  progressPercent: number;
  errorMessage: string | null;
  isSimulated: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PrintJobEvent {
  id: string;
  jobId: string;
  status: JobStatus;
  progressPercent: number;
  message: string;
  isSimulated: boolean;
  timestamp: number;
}

export interface FileMetadata {
  id: string;
  jobId: string;
  originalName: string;
  storedName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  expiresAt: number;
  createdAt: number;
}

export interface AuthTokenPayload {
  userId?: string;
  workspaceId?: string;
  email?: string;
  name?: string;
  role?: 'user' | 'guest' | 'admin';
  isGuest?: boolean;
}

export interface DeviceTokenPayload {
  deviceId: string;
  userId?: string;
  workspaceId?: string;
  role: 'device';
  gatewayType?: GatewayType;
  deviceRole?: DeviceRole;
}

// ==========================================
// PRINTER STATION & CUSTOMER ORDER SYSTEM
// ==========================================

export interface StationPricing {
  blackWhitePerPagePaise: number; // e.g. 200 = ₹2.00
  colorPerPagePaise: number;      // e.g. 1000 = ₹10.00
  duplexPerPagePaise?: number;     // e.g. 150 = ₹1.50 per side
  a3SurchargePaise?: number;       // e.g. 500 = ₹5.00
  minOrderAmountPaise: number;     // e.g. 500 = ₹5.00
  currency: string;                // 'INR', 'USD', etc. (default 'INR')
  enablePayAtCounter: boolean;
  enableOnlinePayment: boolean;
}

export interface PrinterStation {
  id: string;                      // station-xxxx
  workspaceId: string;             // owner workspace
  ownerId?: string;                // user or guest workspace id
  name: string;                    // e.g. "Campus Library Print Hub"
  slug: string;                    // unique human-friendly URL slug (e.g. "campus-hub-1")
  stationQrToken: string;          // persistent verification token for station QR
  description?: string;
  location?: string;
  contactPhone?: string;
  contactEmail?: string;
  defaultPrinterId?: string;       // bound to registered physical Printer ID
  isActive: boolean;
  pricing: StationPricing;
  retentionHours: number;          // e.g. 24 hours document retention
  supportedFormats: string[];      // ['PDF', 'JPG', 'JPEG', 'PNG']
  createdAt: number;
  updatedAt: number;
}

export type OrderPaymentStatus =
  | 'PENDING'
  | 'PAID_COUNTER'     // Pay at counter chosen & acknowledged
  | 'PAID_ONLINE'      // Verified online webhook
  | 'FAILED'
  | 'REFUNDED';

export type OrderPrintStatus =
  | 'ORDER_RECEIVED'
  | 'WAITING_FOR_PAYMENT'
  | 'QUEUED'
  | 'PROCESSING'
  | 'PRINTING'
  | 'READY_FOR_PICKUP'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'FAILED';

export interface OrderItemOptions {
  copies: number;
  pageRange: string;
  paperSize: 'A4' | 'A3' | 'LETTER' | 'LEGAL';
  orientation: 'PORTRAIT' | 'LANDSCAPE';
  colorMode: 'COLOR' | 'MONOCHROME';
  duplex: boolean;
}

export interface OrderDocumentItem {
  id: string;
  fileName: string;
  originalName: string;
  fileSize: number;
  mimeType: string;
  filePath: string;
  pageCount: number;
  downloadToken: string;
  options: OrderItemOptions;
  itemPricePaise: number;
}

export interface PricingBreakdown {
  subtotalPaise: number;
  taxesPaise: number;
  discountPaise: number;
  finalTotalPaise: number;
  currency: string;
}

export interface PrintOrder {
  id: string;                      // e.g. "ord-abc123"
  orderNumber: string;             // e.g. "PP-000123"
  customerToken: string;           // secure access token for customer tracking link
  stationId: string;
  stationSlug: string;
  stationName: string;
  workspaceId: string;
  printerId?: string;
  gatewayType?: GatewayType;
  items: OrderDocumentItem[];
  totalDocuments: number;
  totalPages: number;
  totalCopies: number;
  pricingBreakdown: PricingBreakdown;
  paymentMethod: 'PAY_AT_COUNTER' | 'ONLINE_PAYMENT';
  paymentStatus: OrderPaymentStatus;
  printStatus: OrderPrintStatus;
  customerNote?: string;
  customerContact?: string;
  pickupCode: string;              // 4-digit code shown to counter operator
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
}

export interface OrderAuditEvent {
  id: string;
  orderId: string;
  status: OrderPrintStatus;
  actor: 'CUSTOMER' | 'OPERATOR' | 'GATEWAY' | 'SYSTEM';
  message: string;
  timestamp: number;
}
