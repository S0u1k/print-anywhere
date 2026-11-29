import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { DataStore } from '../db/store.js';

const uuidv4 = () => crypto.randomUUID();
import {
  requireSessionAuth,
  requireSessionOrDeviceAuth,
  AuthenticatedRequest,
} from '../middleware/authMiddleware.js';
import {
  generateExpiringDownloadToken,
  verifyToken,
} from '../utils/auth.js';
import { dispatchJobToDevice, dispatchCancelToDevice } from '../socket/index.js';
import { dispatchJobToGatewayInbox } from '../services/firebaseAdmin.js';
import { PrintJob, PrintOptions } from '../types/index.js';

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

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp']);
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    try {
      if (!fs.existsSync(UPLOAD_DIR)) {
        fs.mkdirSync(UPLOAD_DIR, { recursive: true });
      }
    } catch {}
    cb(null, UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname) || '.bin';
    const unique = `${Date.now()}-${uuidv4().substring(0, 8)}${ext}`;
    cb(null, unique);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB local, Vercel serverless enforces 4.5MB payload limit
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    if (ALLOWED_MIME_TYPES.has(mime) || ALLOWED_EXTENSIONS.has(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF documents and JPG, PNG, or WEBP photos are supported'));
    }
  },
});

const uploadSingleDocument = (req: Request, res: Response, next: NextFunction) => {
  upload.single('file')(req, res, (err: any) => {
    if (err) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      res.status(status).json({ error: err.message || 'Invalid file upload' });
      return;
    }
    next();
  });
};

/**
 * Verifies real magic bytes for supported PDF and image formats.
 */
function detectVerifiedMimeType(header: Buffer, fallbackName: string): string | null {
  if (header.length >= 5 && header.subarray(0, 5).toString('utf-8') === '%PDF-') {
    return 'application/pdf';
  }
  if (header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    header.length >= 4 &&
    header[0] === 0x89 &&
    header[1] === 0x50 &&
    header[2] === 0x4e &&
    header[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    header.length >= 12 &&
    header.subarray(0, 4).toString('ascii') === 'RIFF' &&
    header.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  // Fallback guard for empty/invalid buffers
  const ext = path.extname(fallbackName || '').toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return null;
  }
  return null;
}

function inferMimeType(job: PrintJob): string {
  if (job.mimeType && job.mimeType !== 'application/octet-stream') {
    return job.mimeType;
  }
  const ext = path.extname(job.originalName || job.fileName || '').toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'application/pdf';
}

// Replay protection: Single-use download token store
const usedDownloadTokens = new Set<string>();

const handleUpload = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No PDF or photo file uploaded' });
      return;
    }

    const scopeId = req.workspaceId!;
    await store.ensureScopeSynced(scopeId, true);

    let { deviceId, printerId, copies, pageRange, paperSize, orientation, colorMode, dpi } = req.body;
    let targetPrinter = null;
    if (printerId) {
      targetPrinter = store.findPrinterById(printerId);
      if (targetPrinter) {
        deviceId = deviceId || targetPrinter.deviceId;
      } else if (!deviceId && printerId.startsWith('prn-')) {
        // Fallback: printerId maps deterministically from deviceId as `prn-${deviceId}`
        deviceId = printerId.slice(4);
      }
    }

    if (!deviceId) {
      try { fs.unlinkSync(req.file.path); } catch {}
      res.status(400).json({ error: 'Target deviceId or printerId is required' });
      return;
    }

    // Verify session owns target device (with authenticated scope fallback)
    let device = store.findDeviceById(deviceId);
    if (!device && (req.device?.workspaceId === scopeId || req.user?.workspaceId === scopeId || req.user?.userId === scopeId)) {
      // If container restarted in hybrid mode while user holds a valid signed JWT for this scope,
      // preserve device continuity smoothly rather than failing with 403.
      device = store.upsertDevice({
        id: deviceId,
        workspaceId: scopeId.startsWith('ws-') ? scopeId : undefined,
        userId: !scopeId.startsWith('ws-') ? scopeId : undefined,
        name: targetPrinter?.name || 'Paired Device',
        gatewayType: targetPrinter?.gatewayType,
        isOnline: true,
        isPrinterConnected: !!targetPrinter,
        printerModel: targetPrinter?.model || null,
        printerVid: null,
        printerPid: null,
        activeBackend: 'Cloud Relay',
        batteryPercent: 100,
        lastSeenAt: Date.now(),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    }

    if (!device || (device.userId !== scopeId && device.workspaceId !== scopeId)) {
      try { fs.unlinkSync(req.file.path); } catch {}
      res.status(403).json({ error: 'Device not found or not accessible in current workspace' });
      return;
    }

    const gatewayType =
      targetPrinter?.gatewayType ||
      device.gatewayType ||
      (device.roles?.includes('WINDOWS_GATEWAY') ? 'WINDOWS_HOST' : 'ANDROID_USB');

    // Validate genuine file magic bytes (PDF / JPEG / PNG / WEBP)
    const header = Buffer.alloc(16);
    const fd = fs.openSync(req.file.path, 'r');
    const bytesRead = fs.readSync(fd, header, 0, 16, 0);
    fs.closeSync(fd);

    const verifiedMime = detectVerifiedMimeType(header.subarray(0, bytesRead), req.file.originalname);
    if (!verifiedMime) {
      try { fs.unlinkSync(req.file.path); } catch {}
      res.status(400).json({ error: 'Uploaded file is not a valid PDF or image (JPG/PNG/WEBP)' });
      return;
    }

    // Compute SHA-256
    const fileBytes = fs.readFileSync(req.file.path);
    const sha256 = crypto.createHash('sha256').update(fileBytes).digest('hex');

    const jobId = `job-${uuidv4().substring(0, 8)}`;
    const downloadToken = generateExpiringDownloadToken(jobId, 60);

    const printOptions: PrintOptions = {
      copies: parseInt(copies || '1', 10) || 1,
      pageRange: pageRange || 'ALL',
      paperSize: paperSize === 'LETTER' ? 'LETTER' : 'A4',
      orientation: orientation === 'LANDSCAPE' ? 'LANDSCAPE' : 'PORTRAIT',
      colorMode: colorMode === 'MONOCHROME' ? 'MONOCHROME' : 'COLOR',
      dpi: parseInt(dpi || '300', 10) || 300,
    };

    const isGuest = req.isGuest || scopeId.startsWith('ws-');

    const job: PrintJob = {
      id: jobId,
      userId: !isGuest ? scopeId : undefined,
      workspaceId: isGuest ? scopeId : undefined,
      deviceId,
      gatewayType,
      printerId: targetPrinter ? targetPrinter.id : undefined,
      fileName: req.file.filename,
      originalName: req.file.originalname,
      fileSize: req.file.size,
      mimeType: verifiedMime,
      filePath: req.file.path,
      downloadToken,
      fileHash: sha256,
      status: 'QUEUED',
      options: printOptions,
      totalPages: 1,
      progressPercent: 0,
      errorMessage: null,
      isSimulated: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    store.createPrintJob(job);
    store.createFileMetadata({
      id: `file-${uuidv4().substring(0, 8)}`,
      jobId,
      originalName: req.file.originalname,
      storedName: req.file.filename,
      mimeType: verifiedMime,
      sizeBytes: req.file.size,
      sha256,
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
      createdAt: Date.now(),
    });

    // Persist file chunks into Firestore (if configured) so all serverless containers can serve the file
    await store.saveFileBuffer(req.file.filename, req.file.path, verifiedMime, req.file.originalname);

    // Dispatch job to gateway over WebSocket if device is online
    if (device.isOnline) {
      dispatchJobToDevice(job);
      const gwLabel = gatewayType === 'WINDOWS_HOST' ? 'Windows Laptop Gateway' : 'Paired Device Gateway';
      store.updatePrintJobStatus(job.id, 'DISPATCHED', 10, `Dispatched to ${gwLabel}`);
    }

    store.publishScopeSnapshot(scopeId);
    await store.flushSync();

    // Also dispatch to Firebase Realtime Database Gateway Inbox (if RTDB configured)
    dispatchJobToGatewayInbox(deviceId, job.id, {
      workspaceId: scopeId,
      deviceId,
      fileName: job.fileName,
      originalName: job.originalName,
      fileSize: job.fileSize,
      fileHash: job.fileHash,
      downloadUrl: `/api/jobs/${job.id}/download?token=${downloadToken}`,
      options: job.options,
    }).catch(() => {});

    res.status(201).json({
      message: 'Print job created and queued',
      job,
      downloadToken,
    });
  } catch (e: any) {
    res.status(500).json({ error: 'Failed to process print job', message: e.message });
  }
};

router.post('/upload', requireSessionOrDeviceAuth, uploadSingleDocument, handleUpload);
router.post('/', requireSessionOrDeviceAuth, uploadSingleDocument, handleUpload);

// List jobs for current session (account or guest workspace) or paired gateway device
router.get('/', requireSessionOrDeviceAuth, async (req: AuthenticatedRequest, res: Response) => {
  const scopeId = req.workspaceId;
  await store.ensureScopeSynced(scopeId);
  let jobs = scopeId ? store.findPrintJobsByScope(scopeId) : [];
  if (req.device?.deviceId) {
    const deviceJobs = store.findPrintJobsByDeviceId(req.device.deviceId);
    const jobMap = new Map();
    jobs.forEach((j) => jobMap.set(j.id, j));
    deviceJobs.forEach((j) => jobMap.set(j.id, j));
    jobs = Array.from(jobMap.values()).sort((a, b) => b.createdAt - a.createdAt);
  }
  res.json({ jobs });
});

// Get job by ID with timeline events
router.get('/:id', requireSessionOrDeviceAuth, (req: AuthenticatedRequest, res: Response) => {
  const jobId = String(req.params.id);
  const scopeId = req.workspaceId!;
  const job = store.findPrintJobById(jobId);

  if (!job || (job.userId !== scopeId && job.workspaceId !== scopeId && job.deviceId !== req.device?.deviceId)) {
    res.status(404).json({ error: 'Job not found' });
    return;
  }

  const events = store.getEventsForJob(jobId);
  const metadata = store.findFileMetadataByJobId(jobId);

  res.json({
    job,
    events,
    fileMetadata: metadata || null,
  });
});

// Authenticated inline preview / download for paired workspace browsers (non-destructive)
router.get('/:id/file', requireSessionOrDeviceAuth, async (req: AuthenticatedRequest, res: Response) => {
  const jobId = String(req.params.id);
  const scopeId = req.workspaceId!;
  const job = store.findPrintJobById(jobId);

  if (!job || (job.userId !== scopeId && job.workspaceId !== scopeId && job.deviceId !== req.device?.deviceId)) {
    res.status(404).json({ error: 'Job not found' });
    return;
  }

  const loaded = await store.loadFileBuffer(job.fileName, job.filePath);
  if (!loaded) {
    res.status(404).json({
      error: 'Document bytes expired or unavailable on relay container. Ensure Cloud Firestore is connected for persistent cross-device storage.',
    });
    return;
  }

  const mime = inferMimeType(job);
  const disposition = req.query.download === '1' ? 'attachment' : 'inline';
  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Disposition', `${disposition}; filename="${encodeURIComponent(job.originalName)}"`);
  res.send(loaded.buffer);
});

// Cancel Job
router.post('/:id/cancel', requireSessionOrDeviceAuth, async (req: AuthenticatedRequest, res: Response) => {
  const jobId = String(req.params.id);
  const scopeId = req.workspaceId!;
  const job = store.findPrintJobById(jobId);

  if (!job || (job.userId !== scopeId && job.workspaceId !== scopeId)) {
    res.status(404).json({ error: 'Job not found' });
    return;
  }

  if (job.status === 'COMPLETED' || job.status === 'FAILED') {
    res.status(400).json({ error: `Cannot cancel job with status: ${job.status}` });
    return;
  }

  store.updatePrintJobStatus(job.id, 'CANCELLED', job.progressPercent, 'Cancelled by user');
  store.publishScopeSnapshot(scopeId);
  await store.flushSync();
  dispatchCancelToDevice(job.deviceId, job.id);

  res.json({ message: 'Job cancelled successfully', jobId: job.id });
});

// Retry Failed Job
router.post('/:id/retry', requireSessionOrDeviceAuth, async (req: AuthenticatedRequest, res: Response) => {
  const jobId = String(req.params.id);
  const scopeId = req.workspaceId!;
  const job = store.findPrintJobById(jobId);

  if (!job || (job.userId !== scopeId && job.workspaceId !== scopeId)) {
    res.status(404).json({ error: 'Job not found' });
    return;
  }

  const device = store.findDeviceById(job.deviceId);
  const updated = store.updatePrintJobStatus(job.id, 'QUEUED', 0, 'Job queued for retry');

  if (device && device.isOnline && updated) {
    dispatchJobToDevice(updated);
    store.updatePrintJobStatus(job.id, 'DISPATCHED', 10, 'Dispatched to gateway');
  }
  store.publishScopeSnapshot(scopeId);
  await store.flushSync();

  res.json({ message: 'Job re-queued', job: updated });
});

// Update job status (HTTP REST endpoint for gateways and clients)
const handleStatusUpdate = async (req: AuthenticatedRequest, res: Response) => {
  const jobId = String(req.params.id);
  const scopeId = req.workspaceId!;
  const job = store.findPrintJobById(jobId);

  if (!job || (job.userId !== scopeId && job.workspaceId !== scopeId && job.deviceId !== req.device?.deviceId)) {
    res.status(404).json({ error: 'Job not found or inaccessible in current scope' });
    return;
  }

  const { status, progressPercent, message } = req.body;
  if (!status) {
    res.status(400).json({ error: 'status is required' });
    return;
  }

  const updated = store.updatePrintJobStatus(
    job.id,
    status,
    typeof progressPercent === 'number' ? progressPercent : job.progressPercent,
    message || ''
  );
  store.publishScopeSnapshot(scopeId);
  await store.flushSync();

  res.json({ message: 'Job status updated successfully', job: updated });
};

router.patch('/:id/status', requireSessionOrDeviceAuth, handleStatusUpdate);
router.post('/:id/status', requireSessionOrDeviceAuth, handleStatusUpdate);

// Secure Document Download for Phone or Laptop Gateway
router.get('/:id/download', async (req: Request, res: Response) => {
  const jobId = String(req.params.id);
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ')
    ? authHeader.split(' ')[1]
    : (req.headers['x-download-token'] as string) || (req.query.token as string);

  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Missing download token' });
    return;
  }

  if (usedDownloadTokens.has(token)) {
    res.status(403).json({ error: 'Forbidden: Download token has already been consumed (Single-use enforcement)' });
    return;
  }

  const payload = verifyToken<{ jobId: string; purpose: string }>(token);
  if (!payload || payload.jobId !== jobId || payload.purpose !== 'download') {
    res.status(403).json({ error: 'Forbidden: Invalid or expired download token' });
    return;
  }

  const job = store.findPrintJobById(jobId);
  if (!job) {
    res.status(404).json({ error: 'Job not found on relay server' });
    return;
  }

  const loaded = await store.loadFileBuffer(job.fileName, job.filePath);
  if (!loaded) {
    res.status(404).json({ error: 'File not found on relay server' });
    return;
  }

  usedDownloadTokens.add(token);

  res.setHeader('Content-Type', inferMimeType(job));
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(job.originalName)}"`);
  res.send(loaded.buffer);
});

export default router;
