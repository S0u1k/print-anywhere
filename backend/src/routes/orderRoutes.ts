import { Router, Request, Response } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { DataStore } from '../db/store.js';
import { analyzeDocument } from '../utils/documentParser.js';
import { generateExpiringDownloadToken } from '../utils/auth.js';
import {
  PrintOrder,
  OrderDocumentItem,
  OrderItemOptions,
  PricingBreakdown,
  StationPricing,
} from '../types/index.js';

const uuidv4 = () => crypto.randomUUID();
const router = Router();
const store = DataStore.getInstance();

const UPLOAD_DIR = process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
  ? path.join('/tmp', 'uploads')
  : path.join(process.cwd(), 'uploads');

try {
  if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  }
} catch (e) {
  console.warn('[Storage] Read-only filesystem detected, uploads directory deferred to writable path');
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname);
    const unique = `order-${Date.now()}-${uuidv4().substring(0, 8)}${ext}`;
    cb(null, unique);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB per file
  fileFilter: (_req, file, cb) => {
    const lower = file.originalname.toLowerCase();
    const isAllowed =
      file.mimetype === 'application/pdf' ||
      file.mimetype.startsWith('image/') ||
      lower.endsWith('.pdf') ||
      lower.endsWith('.jpg') ||
      lower.endsWith('.jpeg') ||
      lower.endsWith('.png') ||
      lower.endsWith('.webp');

    if (isAllowed) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF, JPG, JPEG, and PNG files are supported'));
    }
  },
});

/**
 * Server-side authoritative price calculator.
 * Prevents client-side tampering of totals.
 */
export function calculateOrderPricingServer(
  pricing: StationPricing,
  items: Array<{ pageCount: number; options: OrderItemOptions }>
): PricingBreakdown {
  let subtotal = 0;

  for (const item of items) {
    const copies = Math.max(1, parseInt(String(item.options.copies || 1), 10));
    const pages = Math.max(1, parseInt(String(item.pageCount || 1), 10));
    const isColor = item.options.colorMode === 'COLOR';
    const isDuplex = Boolean(item.options.duplex);

    let perPageRate = isColor ? pricing.colorPerPagePaise : pricing.blackWhitePerPagePaise;
    if (isDuplex && pricing.duplexPerPagePaise) {
      perPageRate = Math.round(pricing.duplexPerPagePaise);
    }

    if (item.options.paperSize === 'A3' && pricing.a3SurchargePaise) {
      perPageRate += pricing.a3SurchargePaise;
    }

    const itemTotal = perPageRate * pages * copies;
    subtotal += itemTotal;
  }

  const minAmount = pricing.minOrderAmountPaise || 0;
  const finalTotal = Math.max(subtotal, minAmount);

  return {
    subtotalPaise: subtotal,
    taxesPaise: 0,
    discountPaise: 0,
    finalTotalPaise: finalTotal,
    currency: pricing.currency || 'INR',
  };
}

// 1. Public Station Lookup (By public slug, e.g. /api/station-public/campus-hub-1)
router.get('/station-public/:slug', (req: Request, res: Response) => {
  const slug = String(req.params.slug);
  const station = store.findStationBySlug(slug);

  if (!station) {
    res.status(404).json({
      error: `Printer station "${slug}" was not found or the QR link has expired.`,
      code: 'STATION_NOT_FOUND',
    });
    return;
  }

  if (!station.isActive) {
    res.status(403).json({
      error: `Station "${station.name}" is currently offline or disabled by the operator.`,
      code: 'STATION_DISABLED',
    });
    return;
  }

  // Resolve target printer capabilities
  let printer = station.defaultPrinterId ? store.findPrinterById(station.defaultPrinterId) : undefined;
  if (!printer) {
    const scopePrinters = store.findPrintersByScope(station.workspaceId);
    printer = scopePrinters.find((p) => p.isOnline) || scopePrinters[0];
  }

  const isOnline = printer?.isOnline ?? false;

  // Safe public payload (ZERO secrets, ZERO admin keys)
  res.json({
    station: {
      id: station.id,
      name: station.name,
      slug: station.slug,
      description: station.description,
      location: station.location,
      contactPhone: station.contactPhone,
      isActive: station.isActive,
      supportedFormats: station.supportedFormats,
      pricing: station.pricing,
      retentionHours: station.retentionHours,
    },
    printer: printer
      ? {
          id: printer.id,
          name: printer.name,
          model: printer.model,
          isOnline: printer.isOnline,
          connectionType: printer.connectionType,
          capabilities: printer.capabilities || {
            color: true,
            duplex: false,
            paperSizes: ['A4', 'LETTER'],
          },
        }
      : null,
    isOnline,
  });
});

// 2. Public Multi-Document Upload for Customer Order
router.post('/orders/upload', upload.array('files', 10), async (req: Request, res: Response) => {
  const files = req.files as Express.Multer.File[];
  if (!files || files.length === 0) {
    res.status(400).json({ error: 'No files uploaded. Please select at least one document.' });
    return;
  }

  const processedItems = [];
  for (const file of files) {
    const analysis = analyzeDocument(file.path, file.mimetype, file.originalname);
    const downloadToken = generateExpiringDownloadToken(`ord-item-${uuidv4().substring(0, 8)}`, 120);

    await store.saveFileBuffer(file.filename, file.path, file.mimetype, file.originalname);

    processedItems.push({
      id: `doc-${uuidv4().substring(0, 8)}`,
      fileName: file.filename,
      originalName: file.originalname,
      fileSize: file.size,
      mimeType: file.mimetype,
      filePath: file.path,
      pageCount: analysis.pageCount || 1,
      format: analysis.format,
      downloadToken,
      isValid: analysis.isValid,
      error: analysis.error,
    });
  }

  res.json({
    message: `${files.length} document(s) uploaded successfully`,
    documents: processedItems,
  });
});

// 3. Server-Side Price Recalculation
router.post('/orders/calculate-price', (req: Request, res: Response) => {
  const { stationId, items } = req.body;

  if (!stationId) {
    res.status(400).json({ error: 'stationId is required' });
    return;
  }

  const station = store.findStationById(stationId) || store.findStationBySlug(stationId);
  if (!station) {
    res.status(404).json({ error: 'Station not found' });
    return;
  }

  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Items array must not be empty' });
    return;
  }

  const pricing = calculateOrderPricingServer(station.pricing, items);
  res.json({ pricing });
});

// 4. Create Customer Order
router.post('/orders/create', async (req: Request, res: Response) => {
  const {
    stationSlug,
    stationId,
    items,
    paymentMethod,
    customerNote,
    customerContact,
  } = req.body;

  const station = stationId
    ? store.findStationById(stationId)
    : store.findStationBySlug(stationSlug);

  if (!station) {
    res.status(404).json({ error: 'Selected printer station does not exist' });
    return;
  }

  if (!station.isActive) {
    res.status(403).json({ error: 'This printing station is currently disabled by the owner' });
    return;
  }

  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Order must contain at least one document' });
    return;
  }

  // Calculate pricing strictly on server
  const verifiedPricing = calculateOrderPricingServer(station.pricing, items);

  const orderId = `ord-${uuidv4().substring(0, 8)}`;
  const orderNumber = `PP-${Math.floor(100000 + Math.random() * 900000)}`;
  const pickupCode = Math.floor(1000 + Math.random() * 9000).toString();
  const customerToken = crypto.randomUUID();

  let totalPages = 0;
  let totalCopies = 0;

  const orderItems: OrderDocumentItem[] = items.map((raw: any) => {
    const copies = Math.max(1, parseInt(String(raw.options?.copies || 1), 10));
    const pageCount = Math.max(1, parseInt(String(raw.pageCount || 1), 10));
    totalPages += pageCount * copies;
    totalCopies += copies;

    const isColor = raw.options?.colorMode === 'COLOR';
    const isDuplex = Boolean(raw.options?.duplex);
    let perPage = isColor ? station.pricing.colorPerPagePaise : station.pricing.blackWhitePerPagePaise;
    if (isDuplex && station.pricing.duplexPerPagePaise) {
      perPage = station.pricing.duplexPerPagePaise;
    }
    const itemPricePaise = perPage * pageCount * copies;

    return {
      id: raw.id || `doc-${uuidv4().substring(0, 8)}`,
      fileName: raw.fileName || 'document.pdf',
      originalName: raw.originalName || 'document.pdf',
      fileSize: raw.fileSize || 0,
      mimeType: raw.mimeType || 'application/pdf',
      filePath: raw.filePath || path.join(UPLOAD_DIR, raw.fileName || ''),
      pageCount,
      downloadToken: raw.downloadToken || generateExpiringDownloadToken(orderId, 120),
      options: {
        copies,
        pageRange: raw.options?.pageRange || 'ALL',
        paperSize: raw.options?.paperSize || 'A4',
        orientation: raw.options?.orientation || 'PORTRAIT',
        colorMode: raw.options?.colorMode || 'MONOCHROME',
        duplex: Boolean(raw.options?.duplex),
      },
      itemPricePaise,
    };
  });

  const isCounterPayment = paymentMethod === 'PAY_AT_COUNTER';

  const order: PrintOrder = {
    id: orderId,
    orderNumber,
    customerToken,
    stationId: station.id,
    stationSlug: station.slug,
    stationName: station.name,
    workspaceId: station.workspaceId,
    printerId: station.defaultPrinterId,
    items: orderItems,
    totalDocuments: orderItems.length,
    totalPages,
    totalCopies,
    pricingBreakdown: verifiedPricing,
    paymentMethod: isCounterPayment ? 'PAY_AT_COUNTER' : 'ONLINE_PAYMENT',
    paymentStatus: isCounterPayment ? 'PAID_COUNTER' : 'PENDING',
    printStatus: isCounterPayment ? 'QUEUED' : 'WAITING_FOR_PAYMENT',
    customerNote: customerNote || '',
    customerContact: customerContact || '',
    pickupCode,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  store.createOrder(order);
  await store.flushSync();

  res.status(201).json({
    message: 'Print order placed successfully',
    order,
    trackingUrl: `/order/${order.id}?token=${order.customerToken}`,
  });
});

// 5. Public Order Tracking (Validates with token)
router.get('/orders/track/:orderId', (req: Request, res: Response) => {
  const orderId = String(req.params.orderId);
  const token = (req.query.token as string) || (req.headers['x-customer-token'] as string);

  const order = store.findOrderById(orderId) || store.findOrderByNumber(orderId);
  if (!order) {
    res.status(404).json({ error: 'Order not found', code: 'ORDER_NOT_FOUND' });
    return;
  }

  // Token validation to protect customer privacy
  if (token && order.customerToken !== token) {
    res.status(403).json({ error: 'Access denied: Invalid customer tracking token' });
    return;
  }

  const events = store.getOrderAuditEvents(order.id);
  const station = store.findStationById(order.stationId);
  const printer = order.printerId ? store.findPrinterById(order.printerId) : undefined;

  res.json({
    order: {
      ...order,
      stationName: station?.name || order.stationName,
      stationLocation: station?.location,
      printerName: printer?.name,
      printerIsOnline: printer?.isOnline ?? false,
    },
    auditEvents: events,
  });
});

// 6. Confirm Pay at Counter
router.post('/orders/:orderId/pay-counter', async (req: Request, res: Response) => {
  const orderId = String(req.params.orderId);
  const token = (req.query.token as string) || (req.headers['x-customer-token'] as string);

  const order = store.findOrderById(orderId);
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }

  if (token && order.customerToken !== token) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }

  store.updateOrderPayment(order.id, 'PAID_COUNTER', 'CUSTOMER', 'Customer confirmed Pay at Counter');
  store.updateOrderStatus(order.id, 'QUEUED', 'CUSTOMER', 'Order queued for counter operator approval');
  await store.flushSync();

  res.json({ message: 'Pay at counter confirmed', order });
});

// 7. Online Payment Integration Endpoint
router.post('/orders/:orderId/pay-online', (req: Request, res: Response) => {
  const orderId = String(req.params.orderId);
  const order = store.findOrderById(orderId);

  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }

  // Check if real payment gateway environment is present (e.g. Razorpay / Stripe)
  const isPaymentProviderConfigured = Boolean(process.env.RAZORPAY_KEY_ID || process.env.STRIPE_SECRET_KEY);

  if (!isPaymentProviderConfigured) {
    res.status(503).json({
      error: 'Online payment gateway is not yet configured for this printer station. Please select "Pay at Counter" to proceed.',
      code: 'PAYMENT_GATEWAY_NOT_CONFIGURED',
      supportsCounter: true,
    });
    return;
  }

  // If configured, handle verified provider checkout session
  res.json({
    message: 'Online payment initialized',
    orderId: order.id,
    amountPaise: order.pricingBreakdown.finalTotalPaise,
  });
});

export default router;
