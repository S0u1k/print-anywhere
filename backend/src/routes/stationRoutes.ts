import { Router, Response } from 'express';
import crypto from 'crypto';
import { DataStore } from '../db/store.js';
import { requireSessionAuth, AuthenticatedRequest } from '../middleware/authMiddleware.js';
import { dispatchJobToDevice } from '../socket/index.js';
import { generateExpiringDownloadToken } from '../utils/auth.js';
import {
  PrinterStation,
  StationPricing,
  PrintJob,
  PrintOptions,
  OrderPrintStatus,
} from '../types/index.js';

const uuidv4 = () => crypto.randomUUID();
const router = Router();
const store = DataStore.getInstance();

// 1. List stations for current authorized workspace
router.get('/', requireSessionAuth, async (req: AuthenticatedRequest, res: Response) => {
  const scopeId = req.workspaceId!;
  let stations = store.findStationsByScope(scopeId);

  // Auto-provision a default station if none exists yet
  if (stations.length === 0) {
    const defaultPrinter = store.findPrintersByScope(scopeId)[0];
    const created = store.ensureDefaultStationForScope(scopeId, defaultPrinter?.id);
    await store.flushSync();
    stations = [created];
  }

  // Enrich with live printer and gateway status
  const enriched = stations.map((s) => {
    let printer = s.defaultPrinterId ? store.findPrinterById(s.defaultPrinterId) : undefined;
    if (!printer) {
      const scopePrinters = store.findPrintersByScope(scopeId);
      printer = scopePrinters[0];
    }
    const isOnline = printer?.isOnline ?? false;
    return {
      ...s,
      isOnline,
      defaultPrinter: printer,
    };
  });

  res.json({ stations: enriched });
});

// 2. Create new station
router.post('/', requireSessionAuth, async (req: AuthenticatedRequest, res: Response) => {
  const scopeId = req.workspaceId!;
  const { name, slug, pricing, defaultPrinterId, description, location, contactPhone } = req.body;

  if (!name || typeof name !== 'string') {
    res.status(400).json({ error: 'Station name is required' });
    return;
  }

  // Generate or clean slug
  const cleanSlug = (slug || name)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || `stn-${Date.now().toString(36)}`;

  // Ensure slug uniqueness
  let uniqueSlug = cleanSlug;
  let counter = 1;
  while (store.findStationBySlug(uniqueSlug)) {
    uniqueSlug = `${cleanSlug}-${counter++}`;
  }

  const defaultPricing: StationPricing = {
    blackWhitePerPagePaise: 200, // ₹2.00
    colorPerPagePaise: 1000,      // ₹10.00
    duplexPerPagePaise: 150,     // ₹1.50
    minOrderAmountPaise: 200,    // ₹2.00
    currency: 'INR',
    enablePayAtCounter: true,
    enableOnlinePayment: false,
    ...pricing,
  };

  const station: PrinterStation = {
    id: `stn-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`,
    workspaceId: scopeId,
    ownerId: scopeId,
    name: name.trim(),
    slug: uniqueSlug,
    stationQrToken: `qr_stn_${Date.now()}_${uuidv4().substring(0, 8)}`,
    description: description || 'PocketPrint Bridge Self-Service Station',
    location: location || '',
    contactPhone: contactPhone || '',
    defaultPrinterId: defaultPrinterId || undefined,
    isActive: true,
    pricing: defaultPricing,
    retentionHours: 24,
    supportedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  store.createStation(station);
  await store.flushSync();
  res.status(201).json({ message: 'Station created successfully', station });
});

// 3. Get specific station
router.get('/:id', requireSessionAuth, (req: AuthenticatedRequest, res: Response) => {
  const scopeId = req.workspaceId!;
  const stationId = String(req.params.id);
  const station = store.findStationById(stationId);

  if (!station || (station.workspaceId !== scopeId && station.ownerId !== scopeId)) {
    res.status(404).json({ error: 'Station not found or access denied' });
    return;
  }

  const printer = station.defaultPrinterId ? store.findPrinterById(station.defaultPrinterId) : undefined;
  res.json({
    station: {
      ...station,
      isOnline: printer?.isOnline ?? false,
      defaultPrinter: printer,
    },
  });
});

// 4. Update station settings & pricing
router.patch('/:id', requireSessionAuth, async (req: AuthenticatedRequest, res: Response) => {
  const scopeId = req.workspaceId!;
  const stationId = String(req.params.id);
  const station = store.findStationById(stationId);

  if (!station || (station.workspaceId !== scopeId && station.ownerId !== scopeId)) {
    res.status(404).json({ error: 'Station not found or access denied' });
    return;
  }

  const { name, slug, pricing, defaultPrinterId, isActive, description, location, contactPhone, retentionHours } = req.body;

  let newSlug = station.slug;
  if (slug && typeof slug === 'string' && slug.trim() !== station.slug) {
    const candidate = slug.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-');
    const existing = store.findStationBySlug(candidate);
    if (existing && existing.id !== station.id) {
      res.status(409).json({ error: `Station slug "${candidate}" is already in use` });
      return;
    }
    newSlug = candidate;
  }

  const updated = store.updateStation(station.id, {
    ...(name ? { name: name.trim() } : {}),
    slug: newSlug,
    ...(pricing ? { pricing: { ...station.pricing, ...pricing } } : {}),
    ...(defaultPrinterId !== undefined ? { defaultPrinterId } : {}),
    ...(isActive !== undefined ? { isActive: Boolean(isActive) } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(location !== undefined ? { location } : {}),
    ...(contactPhone !== undefined ? { contactPhone } : {}),
    ...(retentionHours ? { retentionHours: parseInt(retentionHours, 10) || 24 } : {}),
  });
  await store.flushSync();

  res.json({ message: 'Station updated successfully', station: updated });
});

// 5. Regenerate Station QR & Token
router.post('/:id/regenerate-qr', requireSessionAuth, async (req: AuthenticatedRequest, res: Response) => {
  const scopeId = req.workspaceId!;
  const stationId = String(req.params.id);
  const station = store.findStationById(stationId);

  if (!station || (station.workspaceId !== scopeId && station.ownerId !== scopeId)) {
    res.status(404).json({ error: 'Station not found or access denied' });
    return;
  }

  // Refresh token and optionally re-slug
  const newQrToken = `qr_stn_${Date.now()}_${uuidv4().substring(0, 8)}`;
  const updated = store.updateStation(station.id, {
    stationQrToken: newQrToken,
  });
  await store.flushSync();

  res.json({
    message: 'Station QR identifier refreshed successfully. Previous QR posters must be replaced.',
    station: updated,
  });
});

// 6. Toggle Station Active/Disabled
router.post('/:id/toggle', requireSessionAuth, async (req: AuthenticatedRequest, res: Response) => {
  const scopeId = req.workspaceId!;
  const stationId = String(req.params.id);
  const station = store.findStationById(stationId);

  if (!station || (station.workspaceId !== scopeId && station.ownerId !== scopeId)) {
    res.status(404).json({ error: 'Station not found or access denied' });
    return;
  }

  const updated = store.updateStation(station.id, {
    isActive: !station.isActive,
  });
  await store.flushSync();

  res.json({
    message: `Station is now ${updated?.isActive ? 'ACTIVE' : 'DISABLED'}`,
    station: updated,
  });
});

// 7. Get orders for station (Station Operator Queue)
router.get('/:id/orders', requireSessionAuth, (req: AuthenticatedRequest, res: Response) => {
  const scopeId = req.workspaceId!;
  const stationId = String(req.params.id);
  const station = store.findStationById(stationId);

  if (!station || (station.workspaceId !== scopeId && station.ownerId !== scopeId)) {
    res.status(404).json({ error: 'Station not found or access denied' });
    return;
  }

  let orders = store.findOrdersByStationId(station.id);
  const statusFilter = req.query.status as string;
  const tokenSearch = (req.query.token as string || '').toUpperCase().trim();

  if (statusFilter && statusFilter !== 'ALL') {
    orders = orders.filter((o) => o.printStatus === statusFilter);
  }

  if (tokenSearch) {
    orders = orders.filter(
      (o) =>
        o.orderNumber.toUpperCase().includes(tokenSearch) ||
        o.pickupCode.includes(tokenSearch) ||
        o.customerContact?.includes(tokenSearch)
    );
  }

  res.json({ orders, total: orders.length });
});

// 8. Station Operator Order Actions
router.post('/:id/orders/:orderId/action', requireSessionAuth, async (req: AuthenticatedRequest, res: Response) => {
  const scopeId = req.workspaceId!;
  const stationId = String(req.params.id);
  const orderId = String(req.params.orderId);
  const station = store.findStationById(stationId);

  if (!station || (station.workspaceId !== scopeId && station.ownerId !== scopeId)) {
    res.status(404).json({ error: 'Station not found or access denied' });
    return;
  }

  const order = store.findOrderById(orderId);
  if (!order || order.stationId !== station.id) {
    res.status(404).json({ error: 'Order not found in this station' });
    return;
  }

  const { action, itemId } = req.body;

  // Resolve target physical printer
  let targetPrinter = station.defaultPrinterId ? store.findPrinterById(station.defaultPrinterId) : undefined;
  if (!targetPrinter) {
    const printers = store.findPrintersByScope(scopeId);
    targetPrinter = printers.find((p) => p.isOnline) || printers[0];
  }

  switch (action) {
    case 'PRINT_ALL':
    case 'REPRINT': {
      if (!targetPrinter) {
        res.status(400).json({ error: 'No physical printer is connected to this station to execute printing' });
        return;
      }

      const targetDevice = store.findDeviceById(targetPrinter.deviceId);
      if (!targetDevice) {
        res.status(400).json({ error: 'Printer gateway device is not registered or offline' });
        return;
      }

      // Dispatch each document item as a print job
      for (const item of order.items) {
        const jobId = `job-${uuidv4().substring(0, 8)}`;
        const downloadToken = generateExpiringDownloadToken(jobId, 60);

        const printOptions: PrintOptions = {
          copies: item.options.copies || 1,
          pageRange: item.options.pageRange || 'ALL',
          paperSize: item.options.paperSize === 'LETTER' ? 'LETTER' : 'A4',
          orientation: item.options.orientation || 'PORTRAIT',
          colorMode: item.options.colorMode || 'MONOCHROME',
          dpi: 300,
        };

        const job: PrintJob = {
          id: jobId,
          workspaceId: scopeId,
          deviceId: targetDevice.id,
          gatewayType: targetPrinter.gatewayType || targetDevice.gatewayType,
          printerId: targetPrinter.id,
          fileName: item.fileName,
          originalName: item.originalName,
          fileSize: item.fileSize,
          mimeType: item.mimeType,
          filePath: item.filePath || '',
          downloadToken,
          status: 'QUEUED',
          options: printOptions,
          totalPages: item.pageCount,
          progressPercent: 0,
          errorMessage: null,
          isSimulated: false,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };

        store.createPrintJob(job);
        // Relay via Socket.IO to gateway device
        dispatchJobToDevice(job);
      }

      store.updateOrderStatus(order.id, 'PRINTING', 'OPERATOR', `Print command dispatched to ${targetPrinter.name}`);
      await store.flushSync();
      res.json({ message: `Dispatched ${order.items.length} file(s) to ${targetPrinter.name}`, order });
      return;
    }

    case 'PRINT_ITEM': {
      if (!itemId) {
        res.status(400).json({ error: 'itemId is required for PRINT_ITEM' });
        return;
      }
      const item = order.items.find((i) => i.id === itemId);
      if (!item) {
        res.status(404).json({ error: 'Item not found in order' });
        return;
      }

      if (!targetPrinter) {
        res.status(400).json({ error: 'No physical printer connected' });
        return;
      }

      const targetDevice = store.findDeviceById(targetPrinter.deviceId);
      if (!targetDevice) {
        res.status(400).json({ error: 'Gateway device offline' });
        return;
      }

      const jobId = `job-${uuidv4().substring(0, 8)}`;
      const downloadToken = generateExpiringDownloadToken(jobId, 60);

      const job: PrintJob = {
        id: jobId,
        workspaceId: scopeId,
        deviceId: targetDevice.id,
        gatewayType: targetPrinter.gatewayType || targetDevice.gatewayType,
        printerId: targetPrinter.id,
        fileName: item.fileName,
        originalName: item.originalName,
        fileSize: item.fileSize,
        mimeType: item.mimeType,
        filePath: item.filePath || '',
        downloadToken,
        status: 'QUEUED',
        options: {
          copies: item.options.copies || 1,
          pageRange: item.options.pageRange || 'ALL',
          paperSize: item.options.paperSize === 'LETTER' ? 'LETTER' : 'A4',
          orientation: item.options.orientation || 'PORTRAIT',
          colorMode: item.options.colorMode || 'MONOCHROME',
          dpi: 300,
        },
        totalPages: item.pageCount,
        progressPercent: 0,
        errorMessage: null,
        isSimulated: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      store.createPrintJob(job);
      dispatchJobToDevice(job);
      store.updateOrderStatus(order.id, 'PRINTING', 'OPERATOR', `Printed single file: ${item.originalName}`);
      await store.flushSync();
      res.json({ message: `Dispatched ${item.originalName} to printer`, order });
      return;
    }

    case 'MARK_PAID_COUNTER': {
      store.updateOrderPayment(order.id, 'PAID_COUNTER', 'OPERATOR', 'Cash payment accepted at counter');
      await store.flushSync();
      res.json({ message: 'Order payment confirmed at counter', order });
      return;
    }

    case 'MARK_READY': {
      store.updateOrderStatus(order.id, 'READY_FOR_PICKUP', 'OPERATOR', 'Documents printed and ready at pickup counter');
      await store.flushSync();
      res.json({ message: 'Order marked ready for pickup', order });
      return;
    }

    case 'MARK_COMPLETED': {
      store.updateOrderStatus(order.id, 'COMPLETED', 'OPERATOR', 'Order collected by customer');
      await store.flushSync();
      res.json({ message: 'Order marked completed', order });
      return;
    }

    case 'CANCEL': {
      store.updateOrderStatus(order.id, 'CANCELLED', 'OPERATOR', 'Order cancelled by station operator');
      await store.flushSync();
      res.json({ message: 'Order cancelled', order });
      return;
    }

    default:
      res.status(400).json({ error: `Unknown operator action: ${action}` });
  }
});

export default router;
