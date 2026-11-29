import fs from 'fs';
import path from 'path';
import {
  User,
  GuestWorkspace,
  Device,
  DeviceCredential,
  PairingSession,
  Printer,
  PrintJob,
  PrintJobEvent,
  FileMetadata,
  PrinterStation,
  PrintOrder,
  OrderAuditEvent,
  OrderPrintStatus,
  OrderPaymentStatus,
} from '../types/index.js';
import { normalizePairingCode } from '../utils/auth.js';
import {
  syncPublishPairingSession,
  syncFetchPairingSessionByCode,
  syncFetchPairingSessionById,
  syncPublishScopeSnapshot,
  syncFetchScopeSnapshot,
} from '../utils/pairingSync.js';
import { isFirebaseConfigured } from '../services/firebaseAdmin.js';
import {
  FS_COLLECTIONS,
  fsSaveDoc,
  fsDeleteDoc,
  fsLoadAllCollections,
  fsSaveFileBuffer,
  fsLoadFileBuffer,
} from './firestorePersistence.js';

interface DatabaseData {
  users: User[];
  guestWorkspaces: GuestWorkspace[];
  devices: Device[];
  deviceCredentials: DeviceCredential[];
  pairingSessions: PairingSession[];
  printers: Printer[];
  printJobs: PrintJob[];
  printJobEvents: PrintJobEvent[];
  fileMetadata: FileMetadata[];
  stations: PrinterStation[];
  orders: PrintOrder[];
  orderAuditEvents: OrderAuditEvent[];
}

const PAIRING_STATUS_RANK: Record<string, number> = {
  PENDING: 1,
  CLAIMED: 2,
  APPROVED: 3,
  COMPLETED: 4,
  CANCELLED: 4,
  EXPIRED: 4,
};

export class DataStore {
  private static instance: DataStore;
  private filePath: string;
  private data: DatabaseData;
  private pendingSyncPromises: Promise<any>[] = [];
  private lastHydratedAt = 0;
  private hydrationPromise: Promise<void> | null = null;

  private constructor(filePath?: string) {
    this.filePath = filePath || (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
      ? path.join('/tmp', 'pocketprint_store.json')
      : path.join(process.cwd(), 'pocketprint_store.json'));
    this.data = {
      users: [],
      guestWorkspaces: [],
      devices: [],
      deviceCredentials: [],
      pairingSessions: [],
      printers: [],
      printJobs: [],
      printJobEvents: [],
      fileMetadata: [],
      stations: [],
      orders: [],
      orderAuditEvents: [],
    };
    this.load();
  }

  public static getInstance(customPath?: string): DataStore {
    if (!DataStore.instance) {
      DataStore.instance = new DataStore(customPath);
    }
    return DataStore.instance;
  }

  private queueSync(promise: Promise<any>): void {
    const tracked = promise
      .catch((err) => {
        console.warn('[DataStore] Cloud sync warning:', err?.message || err);
      })
      .finally(() => {
        const idx = this.pendingSyncPromises.indexOf(tracked);
        if (idx >= 0) {
          this.pendingSyncPromises.splice(idx, 1);
        }
      });
    this.pendingSyncPromises.push(tracked);
  }

  public async flushSync(): Promise<void> {
    if (this.pendingSyncPromises.length === 0) return;
    const batch = [...this.pendingSyncPromises];
    await Promise.allSettled(batch);
  }

  private mergeCollectionById<T extends { id: string }>(
    local: T[],
    remote: T[],
    getTimestamp: (item: any) => number = (i) => i.updatedAt || i.lastSeenAt || i.lastActiveAt || i.completedAt || i.timestamp || i.createdAt || 0
  ): T[] {
    const map = new Map<string, T>();
    for (const item of local) {
      map.set(item.id, item);
    }
    for (const rItem of remote) {
      const existing = map.get(rItem.id);
      if (!existing) {
        map.set(rItem.id, rItem);
      } else if (getTimestamp(rItem) >= getTimestamp(existing)) {
        map.set(rItem.id, rItem);
      }
    }
    return Array.from(map.values());
  }

  public async ensureHydrated(force = false): Promise<void> {
    if (!isFirebaseConfigured() || process.env.NODE_ENV === 'test') return;

    const now = Date.now();
    if (!force && now - this.lastHydratedAt < 1500) {
      return;
    }

    if (this.hydrationPromise) {
      return this.hydrationPromise;
    }

    this.hydrationPromise = (async () => {
      try {
        const remote = await fsLoadAllCollections();
        if (!remote) return;

        this.data.users = this.mergeCollectionById(this.data.users, remote.users);
        this.data.guestWorkspaces = this.mergeCollectionById(this.data.guestWorkspaces, remote.guestWorkspaces);
        this.data.devices = this.mergeCollectionById(this.data.devices, remote.devices);
        this.data.deviceCredentials = this.mergeCollectionById(this.data.deviceCredentials, remote.deviceCredentials);
        this.data.pairingSessions = this.mergeCollectionById(
          this.data.pairingSessions,
          remote.pairingSessions,
          (s) => (PAIRING_STATUS_RANK[s.status] || 0) * 1e13 + (s.completedAt || s.attempts || s.createdAt || 0)
        );
        this.data.printers = this.mergeCollectionById(this.data.printers, remote.printers);
        this.data.printJobs = this.mergeCollectionById(this.data.printJobs, remote.printJobs);
        this.data.printJobEvents = this.mergeCollectionById(this.data.printJobEvents, remote.printJobEvents);
        this.data.fileMetadata = this.mergeCollectionById(this.data.fileMetadata, remote.fileMetadata);
        this.data.stations = this.mergeCollectionById(this.data.stations, remote.stations);
        this.data.orders = this.mergeCollectionById(this.data.orders, remote.orders);
        this.data.orderAuditEvents = this.mergeCollectionById(this.data.orderAuditEvents, remote.orderAuditEvents);

        this.lastHydratedAt = Date.now();
        this.persist();
      } catch (err: any) {
        console.warn('[DataStore] Hydration failed (continuing with local cache):', err?.message || err);
      } finally {
        this.hydrationPromise = null;
      }
    })();

    return this.hydrationPromise;
  }

  private lastScopeSyncAt = new Map<string, number>();

  public async ensureScopeSynced(scopeId?: string, force = false): Promise<void> {
    if (!scopeId || isFirebaseConfigured() || process.env.NODE_ENV === 'test' || !process.env.VERCEL) {
      return;
    }
    const now = Date.now();
    const last = this.lastScopeSyncAt.get(scopeId) || 0;
    if (!force && now - last < 2000) return;

    this.lastScopeSyncAt.set(scopeId, now);
    const snap = await syncFetchScopeSnapshot(scopeId);
    if (!snap) return;

    let changed = false;
    if (Array.isArray(snap.devices) && snap.devices.length > 0) {
      this.data.devices = this.mergeCollectionById(this.data.devices, snap.devices);
      changed = true;
    }
    if (Array.isArray(snap.printers) && snap.printers.length > 0) {
      this.data.printers = this.mergeCollectionById(this.data.printers, snap.printers);
      changed = true;
    }
    if (Array.isArray(snap.jobs) && snap.jobs.length > 0) {
      this.data.printJobs = this.mergeCollectionById(this.data.printJobs, snap.jobs);
      changed = true;
    }
    if (changed) {
      this.persist();
    }
  }

  public publishScopeSnapshot(scopeId?: string): void {
    if (!scopeId || isFirebaseConfigured() || process.env.NODE_ENV === 'test' || !process.env.VERCEL) {
      return;
    }
    this.lastScopeSyncAt.set(scopeId, Date.now());
    const devices = this.findDevicesByScope(scopeId);
    const printers = this.findPrintersByScope(scopeId);
    const jobs = this.findPrintJobsByScope(scopeId);
    this.queueSync(
      syncPublishScopeSnapshot({
        scopeId,
        devices,
        printers,
        jobs,
        updatedAt: Date.now(),
      })
    );
  }

  public async saveFileBuffer(
    fileKey: string,
    localPath: string,
    mimeType: string,
    originalName: string
  ): Promise<void> {
    if (!isFirebaseConfigured() || process.env.NODE_ENV === 'test') return;
    try {
      if (fs.existsSync(localPath)) {
        const buffer = fs.readFileSync(localPath);
        await fsSaveFileBuffer(fileKey, buffer, mimeType, originalName);
      }
    } catch (err: any) {
      console.warn('[DataStore] Cloud file blob persistence warning:', err?.message || err);
    }
  }

  public async loadFileBuffer(
    fileKey: string,
    localPath?: string
  ): Promise<{ buffer: Buffer; mimeType?: string; originalName?: string } | null> {
    if (localPath && fs.existsSync(localPath)) {
      return { buffer: fs.readFileSync(localPath) };
    }
    if (isFirebaseConfigured() && process.env.NODE_ENV !== 'test') {
      return fsLoadFileBuffer(fileKey);
    }
    return null;
  }

  private load(): void {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw);
        this.data = {
          users: parsed.users || [],
          guestWorkspaces: parsed.guestWorkspaces || [],
          devices: parsed.devices || [],
          deviceCredentials: parsed.deviceCredentials || [],
          pairingSessions: parsed.pairingSessions || [],
          printers: parsed.printers || [],
          printJobs: parsed.printJobs || [],
          printJobEvents: parsed.printJobEvents || [],
          fileMetadata: parsed.fileMetadata || [],
          stations: parsed.stations || [],
          orders: parsed.orders || [],
          orderAuditEvents: parsed.orderAuditEvents || [],
        };
      }
    } catch (e) {
      console.warn('Could not load persistent store, starting fresh:', e);
    }
  }

  private persist(): void {
    try {
      const tempPath = `${this.filePath}.tmp`;
      fs.writeFileSync(tempPath, JSON.stringify(this.data, null, 2), 'utf-8');
      fs.renameSync(tempPath, this.filePath);
    } catch (e) {
      console.error('Error persisting database:', e);
    }
  }

  // --- Users (Account Mode) ---
  public findUserById(id: string): User | undefined {
    this.load();
    return this.data.users.find((u) => u.id === id);
  }

  public findUserByEmail(email: string): User | undefined {
    this.load();
    return this.data.users.find((u) => u.email.toLowerCase() === email.toLowerCase());
  }

  public createUser(user: User): User {
    this.data.users.push(user);
    this.persist();
    this.queueSync(fsSaveDoc(FS_COLLECTIONS.users, user.id, user));
    return user;
  }

  public updateUserPassword(email: string, newPasswordHash: string): boolean {
    const user = this.findUserByEmail(email);
    if (user) {
      user.passwordHash = newPasswordHash;
      user.updatedAt = Date.now();
      this.persist();
      this.queueSync(fsSaveDoc(FS_COLLECTIONS.users, user.id, user));
      return true;
    }
    return false;
  }

  // --- Guest Workspaces (Accountless Quick Pair Mode) ---
  public createGuestWorkspace(workspace: GuestWorkspace): GuestWorkspace {
    this.data.guestWorkspaces.push(workspace);
    this.persist();
    this.queueSync(fsSaveDoc(FS_COLLECTIONS.guestWorkspaces, workspace.id, workspace));
    return workspace;
  }

  public findGuestWorkspaceById(id: string): GuestWorkspace | undefined {
    this.load();
    return this.data.guestWorkspaces.find((w) => w.id === id);
  }

  public findGuestWorkspaceByRecoveryHash(recoveryKeyHash: string): GuestWorkspace | undefined {
    this.load();
    return this.data.guestWorkspaces.find((w) => w.recoveryKeyHash === recoveryKeyHash);
  }

  public updateGuestWorkspace(id: string, updates: Partial<GuestWorkspace>): GuestWorkspace | undefined {
    const ws = this.findGuestWorkspaceById(id);
    if (ws) {
      Object.assign(ws, updates);
      ws.lastActiveAt = Date.now();
      this.persist();
      this.queueSync(fsSaveDoc(FS_COLLECTIONS.guestWorkspaces, ws.id, ws));
    }
    return ws;
  }

  public addDeviceToGuestWorkspace(workspaceId: string, deviceId: string): void {
    const ws = this.findGuestWorkspaceById(workspaceId);
    if (ws && !ws.pairedDeviceIds.includes(deviceId)) {
      ws.pairedDeviceIds.push(deviceId);
      ws.lastActiveAt = Date.now();
      this.persist();
      this.queueSync(fsSaveDoc(FS_COLLECTIONS.guestWorkspaces, ws.id, ws));
    }
  }

  public removeDeviceFromGuestWorkspace(workspaceId: string, deviceId: string): void {
    const ws = this.findGuestWorkspaceById(workspaceId);
    if (ws) {
      ws.pairedDeviceIds = ws.pairedDeviceIds.filter((id) => id !== deviceId);
      ws.lastActiveAt = Date.now();
      this.persist();
      this.queueSync(fsSaveDoc(FS_COLLECTIONS.guestWorkspaces, ws.id, ws));
    }
  }

  // --- Devices & Roles ---
  public findDeviceById(id: string): Device | undefined {
    this.load();
    return this.data.devices.find((d) => d.id === id);
  }

  public findDevicesByUserId(userId: string): Device[] {
    this.load();
    return this.data.devices.filter((d) => d.userId === userId && !d.isRevoked);
  }

  public findDevicesByWorkspaceId(workspaceId: string): Device[] {
    this.load();
    return this.data.devices.filter((d) => d.workspaceId === workspaceId && !d.isRevoked);
  }

  public findDevicesByScope(scopeId: string): Device[] {
    this.load();
    return this.data.devices.filter(
      (d) => (d.userId === scopeId || d.workspaceId === scopeId) && !d.isRevoked
    );
  }

  public upsertDevice(device: Device): Device {
    const idx = this.data.devices.findIndex((d) => d.id === device.id);
    if (idx >= 0) {
      this.data.devices[idx] = { ...this.data.devices[idx], ...device, updatedAt: Date.now() };
    } else {
      this.data.devices.push(device);
    }
    this.persist();
    const saved = this.findDeviceById(device.id)!;
    this.queueSync(fsSaveDoc(FS_COLLECTIONS.devices, saved.id, saved));
    return saved;
  }

  public updateDeviceOnline(deviceId: string, isOnline: boolean, metadata?: Partial<Device>): void {
    const dev = this.findDeviceById(deviceId);
    if (dev) {
      dev.isOnline = isOnline;
      dev.lastSeenAt = Date.now();
      if (metadata) {
        Object.assign(dev, metadata);
      }
      dev.updatedAt = Date.now();
      this.persist();
      this.queueSync(fsSaveDoc(FS_COLLECTIONS.devices, dev.id, dev));
    }
  }

  public revokeDevice(deviceId: string): boolean {
    const dev = this.findDeviceById(deviceId);
    if (dev) {
      dev.isRevoked = true;
      dev.isOnline = false;
      dev.updatedAt = Date.now();
      this.revokeDeviceCredential(deviceId);
      if (dev.workspaceId) {
        this.removeDeviceFromGuestWorkspace(dev.workspaceId, deviceId);
      }
      this.persist();
      this.queueSync(fsSaveDoc(FS_COLLECTIONS.devices, dev.id, dev));
      return true;
    }
    return false;
  }

  public deleteDevice(deviceId: string): boolean {
    const initialLen = this.data.devices.length;
    this.data.devices = this.data.devices.filter((d) => d.id !== deviceId);
    const removedPrinters = this.data.printers.filter((p) => p.deviceId === deviceId);
    this.data.printers = this.data.printers.filter((p) => p.deviceId !== deviceId);
    this.revokeDeviceCredential(deviceId);
    this.persist();
    this.queueSync(fsDeleteDoc(FS_COLLECTIONS.devices, deviceId));
    removedPrinters.forEach((p) => this.queueSync(fsDeleteDoc(FS_COLLECTIONS.printers, p.id)));
    return this.data.devices.length < initialLen;
  }

  // --- Device Credentials ---
  public createDeviceCredential(cred: DeviceCredential): DeviceCredential {
    this.data.deviceCredentials = this.data.deviceCredentials.filter((c) => c.deviceId !== cred.deviceId);
    this.data.deviceCredentials.push(cred);
    this.persist();
    this.queueSync(fsSaveDoc(FS_COLLECTIONS.deviceCredentials, cred.id, cred));
    return cred;
  }

  public findDeviceCredential(deviceId: string): DeviceCredential | undefined {
    this.load();
    return this.data.deviceCredentials.find((c) => c.deviceId === deviceId);
  }

  public revokeDeviceCredential(deviceId: string): void {
    const cred = this.findDeviceCredential(deviceId);
    if (cred) {
      cred.isRevoked = true;
      this.persist();
      this.queueSync(fsSaveDoc(FS_COLLECTIONS.deviceCredentials, cred.id, cred));
    }
  }

  public isDeviceRevoked(deviceId: string): boolean {
    const dev = this.findDeviceById(deviceId);
    if (!dev || dev.isRevoked) return true;
    const cred = this.findDeviceCredential(deviceId);
    return cred ? cred.isRevoked : false;
  }

  // --- Bidirectional Pairing Sessions ---
  private shouldPreferRemoteSession(local: PairingSession | undefined, remote: PairingSession): boolean {
    if (!local) return true;
    const localRank = PAIRING_STATUS_RANK[local.status] || 0;
    const remoteRank = PAIRING_STATUS_RANK[remote.status] || 0;
    if (remoteRank > localRank) return true;
    if (remoteRank === localRank && (remote.completedAt || 0) > (local.completedAt || 0)) return true;
    if (remoteRank === localRank && remote.attempts > local.attempts) return true;
    return false;
  }

  public createPairingSession(session: PairingSession): PairingSession {
    this.data.pairingSessions.push(session);
    this.persist();
    this.queueSync(syncPublishPairingSession(session));
    this.queueSync(fsSaveDoc(FS_COLLECTIONS.pairingSessions, session.id, session));
    return session;
  }

  public findPairingSessionById(id: string): PairingSession | undefined {
    this.load();
    return this.data.pairingSessions.find((s) => s.id === id);
  }

  public async findPairingSessionByIdAsync(id: string): Promise<PairingSession | undefined> {
    const local = this.findPairingSessionById(id);
    const isTerminal = local && ['COMPLETED', 'CANCELLED'].includes(local.status);
    if (local && isTerminal) return local;

    const remote = await syncFetchPairingSessionById(id);
    if (remote && this.shouldPreferRemoteSession(local, remote)) {
      const idx = this.data.pairingSessions.findIndex((s) => s.id === remote.id);
      if (idx >= 0) {
        this.data.pairingSessions[idx] = remote;
      } else {
        this.data.pairingSessions.push(remote);
      }
      this.persist();
      return remote;
    }
    return local;
  }

  public findPairingSessionByCode(code: string): PairingSession | undefined {
    this.load();
    const cleanCode = normalizePairingCode(code);
    return this.data.pairingSessions.find(
      (s) => normalizePairingCode(s.pairingCode) === cleanCode
    );
  }

  public async findPairingSessionByCodeAsync(code: string): Promise<PairingSession | undefined> {
    const local = this.findPairingSessionByCode(code);
    const isTerminal = local && ['COMPLETED', 'CANCELLED'].includes(local.status);
    if (local && isTerminal) return local;

    // Distributed fallback for multi-container serverless execution
    const remote = await syncFetchPairingSessionByCode(code);
    if (remote && this.shouldPreferRemoteSession(local, remote)) {
      const idx = this.data.pairingSessions.findIndex((s) => s.id === remote.id);
      if (idx >= 0) {
        this.data.pairingSessions[idx] = remote;
      } else {
        this.data.pairingSessions.push(remote);
      }
      this.persist();
      return remote;
    }
    return local;
  }

  public findPairingSessionByQrToken(qrToken: string): PairingSession | undefined {
    this.load();
    return this.data.pairingSessions.find((s) => s.qrToken === qrToken);
  }

  public updatePairingSession(id: string, updates: Partial<PairingSession>): PairingSession | undefined {
    const session = this.findPairingSessionById(id);
    if (session) {
      Object.assign(session, updates);
      this.persist();
      this.queueSync(syncPublishPairingSession(session));
      this.queueSync(fsSaveDoc(FS_COLLECTIONS.pairingSessions, session.id, session));
    }
    return session;
  }

  public markPairingSessionUsed(code: string, _deviceId: string): void {
    const s = this.findPairingSessionByCode(code);
    if (s) {
      s.status = 'COMPLETED';
      s.completedAt = Date.now();
      this.persist();
      this.queueSync(syncPublishPairingSession(s));
      this.queueSync(fsSaveDoc(FS_COLLECTIONS.pairingSessions, s.id, s));
    }
  }

  // --- Printers ---
  public findPrinterById(id: string): Printer | undefined {
    this.load();
    return this.data.printers.find((p) => p.id === id);
  }

  public findPrintersByDeviceId(deviceId: string): Printer[] {
    this.load();
    return this.data.printers.filter((p) => p.deviceId === deviceId);
  }

  public findPrintersByUserId(userId: string): Printer[] {
    this.load();
    const userDevices = this.findDevicesByUserId(userId);
    const deviceIds = new Set(userDevices.map((d) => d.id));
    return this.data.printers.filter((p) => deviceIds.has(p.deviceId) || p.userId === userId);
  }

  public findPrintersByWorkspaceId(workspaceId: string): Printer[] {
    this.load();
    const wsDevices = this.findDevicesByWorkspaceId(workspaceId);
    const deviceIds = new Set(wsDevices.map((d) => d.id));
    return this.data.printers.filter((p) => deviceIds.has(p.deviceId) || p.workspaceId === workspaceId);
  }

  public findPrintersByScope(scopeId: string): Printer[] {
    this.load();
    const scopeDevices = this.findDevicesByScope(scopeId);
    const deviceIds = new Set(scopeDevices.map((d) => d.id));
    return this.data.printers.filter(
      (p) => deviceIds.has(p.deviceId) || p.userId === scopeId || p.workspaceId === scopeId
    );
  }

  public upsertPrinter(printer: Printer): Printer {
    const idx = this.data.printers.findIndex((p) => p.id === printer.id);
    if (idx >= 0) {
      this.data.printers[idx] = { ...this.data.printers[idx], ...printer };
    } else {
      this.data.printers.push(printer);
    }
    this.persist();
    const saved = this.findPrinterById(printer.id)!;
    this.queueSync(fsSaveDoc(FS_COLLECTIONS.printers, saved.id, saved));
    return saved;
  }

  public updatePrinterStatus(
    id: string,
    status: Printer['status'],
    isOnline?: boolean,
    errorMessage?: string | null
  ): Printer | undefined {
    const p = this.findPrinterById(id);
    if (p) {
      p.status = status;
      if (isOnline !== undefined) p.isOnline = isOnline;
      if (errorMessage !== undefined) p.errorMessage = errorMessage;
      p.lastSeenAt = Date.now();
      this.persist();
      this.queueSync(fsSaveDoc(FS_COLLECTIONS.printers, p.id, p));
    }
    return p;
  }

  public deletePrinter(id: string): boolean {
    const initialLen = this.data.printers.length;
    this.data.printers = this.data.printers.filter((p) => p.id !== id);
    this.persist();
    this.queueSync(fsDeleteDoc(FS_COLLECTIONS.printers, id));
    return this.data.printers.length < initialLen;
  }

  // --- Print Jobs ---
  public createPrintJob(job: PrintJob): PrintJob {
    this.data.printJobs.push(job);
    this.persist();
    this.queueSync(fsSaveDoc(FS_COLLECTIONS.printJobs, job.id, job));
    return job;
  }

  public findPrintJobById(id: string): PrintJob | undefined {
    this.load();
    return this.data.printJobs.find((j) => j.id === id);
  }

  public findPrintJobsByUserId(userId: string): PrintJob[] {
    this.load();
    return this.data.printJobs
      .filter((j) => j.userId === userId)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  public findPrintJobsByWorkspaceId(workspaceId: string): PrintJob[] {
    this.load();
    return this.data.printJobs
      .filter((j) => j.workspaceId === workspaceId)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  public findPrintJobsByScope(scopeId: string): PrintJob[] {
    this.load();
    return this.data.printJobs
      .filter((j) => j.userId === scopeId || j.workspaceId === scopeId)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  public findPrintJobsByDeviceId(deviceId: string): PrintJob[] {
    this.load();
    return this.data.printJobs
      .filter((j) => j.deviceId === deviceId)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  public updatePrintJobStatus(
    id: string,
    status: PrintJob['status'],
    progressPercent: number,
    message?: string,
    isSimulated?: boolean
  ): PrintJob | undefined {
    const job = this.findPrintJobById(id);
    if (job) {
      job.status = status;
      job.progressPercent = progressPercent;
      if (isSimulated !== undefined) job.isSimulated = isSimulated;
      if (message) job.errorMessage = status === 'FAILED' ? message : null;
      job.updatedAt = Date.now();

      const evt: PrintJobEvent = {
        id: `evt-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        jobId: id,
        status,
        progressPercent,
        message: message || '',
        isSimulated: isSimulated ?? job.isSimulated,
        timestamp: Date.now(),
      };
      this.data.printJobEvents.push(evt);

      this.persist();
      this.queueSync(fsSaveDoc(FS_COLLECTIONS.printJobs, job.id, job));
      this.queueSync(fsSaveDoc(FS_COLLECTIONS.printJobEvents, evt.id, evt));
    }
    return job;
  }

  public getEventsForJob(jobId: string): PrintJobEvent[] {
    this.load();
    return this.data.printJobEvents
      .filter((e) => e.jobId === jobId)
      .sort((a, b) => a.timestamp - b.timestamp);
  }

  // --- File Metadata ---
  public createFileMetadata(metadata: FileMetadata): FileMetadata {
    this.data.fileMetadata.push(metadata);
    this.persist();
    this.queueSync(fsSaveDoc(FS_COLLECTIONS.fileMetadata, metadata.id, metadata));
    return metadata;
  }

  public findFileMetadataByJobId(jobId: string): FileMetadata | undefined {
    this.load();
    return this.data.fileMetadata.find((m) => m.jobId === jobId);
  }

  public cleanExpiredFiles(): number {
    const now = Date.now();
    let cleaned = 0;
    this.data.fileMetadata = this.data.fileMetadata.filter((m) => {
      if (m.expiresAt < now) {
        const job = this.findPrintJobById(m.jobId);
        if (job && fs.existsSync(job.filePath)) {
          try {
            fs.unlinkSync(job.filePath);
            cleaned++;
          } catch (e) {
            console.error('Failed to unlink expired file:', e);
          }
        }
        return false;
      }
      return true;
    });
    this.persist();
    return cleaned;
  }

  // ==========================================
  // PRINTER STATION OPERATIONS
  // ==========================================

  public createStation(station: PrinterStation): PrinterStation {
    this.data.stations.push(station);
    this.persist();
    this.queueSync(fsSaveDoc(FS_COLLECTIONS.stations, station.id, station));
    return station;
  }

  public findStationById(id: string): PrinterStation | undefined {
    this.load();
    return this.data.stations.find((s) => s.id === id);
  }

  public findStationBySlug(slug: string): PrinterStation | undefined {
    this.load();
    const clean = slug.toLowerCase().trim();
    return this.data.stations.find((s) => s.slug.toLowerCase().trim() === clean);
  }

  public findStationsByScope(scopeId: string): PrinterStation[] {
    this.load();
    return this.data.stations.filter(
      (s) => s.workspaceId === scopeId || s.ownerId === scopeId
    );
  }

  public upsertStation(station: PrinterStation): PrinterStation {
    const idx = this.data.stations.findIndex((s) => s.id === station.id);
    if (idx >= 0) {
      this.data.stations[idx] = { ...this.data.stations[idx], ...station, updatedAt: Date.now() };
    } else {
      this.data.stations.push(station);
    }
    this.persist();
    const saved = this.findStationById(station.id)!;
    this.queueSync(fsSaveDoc(FS_COLLECTIONS.stations, saved.id, saved));
    return saved;
  }

  public updateStation(id: string, updates: Partial<PrinterStation>): PrinterStation | undefined {
    const s = this.findStationById(id);
    if (!s) return undefined;
    Object.assign(s, updates, { updatedAt: Date.now() });
    this.persist();
    this.queueSync(fsSaveDoc(FS_COLLECTIONS.stations, s.id, s));
    return s;
  }

  public deleteStation(id: string): boolean {
    const initialLen = this.data.stations.length;
    this.data.stations = this.data.stations.filter((s) => s.id !== id);
    if (this.data.stations.length !== initialLen) {
      this.persist();
      this.queueSync(fsDeleteDoc(FS_COLLECTIONS.stations, id));
      return true;
    }
    return false;
  }

  /**
   * Ensures that a workspace/user scope has at least one configured printer station.
   */
  public ensureDefaultStationForScope(scopeId: string, defaultPrinterId?: string): PrinterStation {
    const existing = this.findStationsByScope(scopeId);
    if (existing.length > 0) {
      if (defaultPrinterId && !existing[0].defaultPrinterId) {
        existing[0].defaultPrinterId = defaultPrinterId;
        this.persist();
        this.queueSync(fsSaveDoc(FS_COLLECTIONS.stations, existing[0].id, existing[0]));
      }
      return existing[0];
    }

    const shortScope = scopeId.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toLowerCase() || 'hub';
    const slug = `station-${shortScope}`;
    const newStation: PrinterStation = {
      id: `stn-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`,
      workspaceId: scopeId,
      ownerId: scopeId,
      name: 'PocketPrint Station',
      slug,
      stationQrToken: `qr_stn_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
      description: 'Official PocketPrint Bridge QR Self-Service Print Station',
      location: 'Front Counter',
      defaultPrinterId: defaultPrinterId || undefined,
      isActive: true,
      pricing: {
        blackWhitePerPagePaise: 200, // ₹2.00 per B&W page
        colorPerPagePaise: 1000,      // ₹10.00 per Color page
        duplexPerPagePaise: 150,     // ₹1.50 per duplex sheet side
        minOrderAmountPaise: 200,    // ₹2.00 minimum
        currency: 'INR',
        enablePayAtCounter: true,
        enableOnlinePayment: false,
      },
      retentionHours: 24,
      supportedFormats: ['PDF', 'JPG', 'JPEG', 'PNG'],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    return this.createStation(newStation);
  }

  // ==========================================
  // CUSTOMER ORDER OPERATIONS
  // ==========================================

  public createOrder(order: PrintOrder): PrintOrder {
    this.data.orders.push(order);
    this.addOrderAuditEvent(
      order.id,
      'ORDER_RECEIVED',
      'CUSTOMER',
      `Order ${order.orderNumber} created with ${order.totalDocuments} document(s)`
    );
    this.persist();
    this.queueSync(fsSaveDoc(FS_COLLECTIONS.orders, order.id, order));
    return order;
  }

  public findOrderById(id: string): PrintOrder | undefined {
    this.load();
    return this.data.orders.find((o) => o.id === id);
  }

  public findOrderByNumber(orderNumber: string): PrintOrder | undefined {
    this.load();
    const clean = orderNumber.toUpperCase().trim();
    return this.data.orders.find((o) => o.orderNumber.toUpperCase().trim() === clean);
  }

  public findOrderByToken(customerToken: string): PrintOrder | undefined {
    this.load();
    return this.data.orders.find((o) => o.customerToken === customerToken);
  }

  public findOrdersByStationId(stationId: string): PrintOrder[] {
    this.load();
    return this.data.orders
      .filter((o) => o.stationId === stationId)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  public findOrdersByScope(scopeId: string): PrintOrder[] {
    this.load();
    return this.data.orders
      .filter((o) => o.workspaceId === scopeId)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  public updateOrderStatus(
    orderId: string,
    status: OrderPrintStatus,
    actor: 'CUSTOMER' | 'OPERATOR' | 'GATEWAY' | 'SYSTEM' = 'SYSTEM',
    message?: string
  ): PrintOrder | undefined {
    const order = this.findOrderById(orderId);
    if (!order) return undefined;
    order.printStatus = status;
    order.updatedAt = Date.now();
    if (status === 'COMPLETED') {
      order.completedAt = Date.now();
    }
    this.addOrderAuditEvent(
      orderId,
      status,
      actor,
      message || `Order status updated to ${status}`
    );
    this.persist();
    this.queueSync(fsSaveDoc(FS_COLLECTIONS.orders, order.id, order));
    return order;
  }

  public updateOrderPayment(
    orderId: string,
    paymentStatus: OrderPaymentStatus,
    actor: 'CUSTOMER' | 'OPERATOR' | 'GATEWAY' | 'SYSTEM' = 'SYSTEM',
    message?: string
  ): PrintOrder | undefined {
    const order = this.findOrderById(orderId);
    if (!order) return undefined;
    order.paymentStatus = paymentStatus;
    order.updatedAt = Date.now();
    if (paymentStatus === 'PAID_COUNTER' || paymentStatus === 'PAID_ONLINE') {
      if (order.printStatus === 'WAITING_FOR_PAYMENT') {
        order.printStatus = 'QUEUED';
      }
    }
    this.addOrderAuditEvent(
      orderId,
      order.printStatus,
      actor,
      message || `Payment status changed to ${paymentStatus}`
    );
    this.persist();
    this.queueSync(fsSaveDoc(FS_COLLECTIONS.orders, order.id, order));
    return order;
  }

  public addOrderAuditEvent(
    orderId: string,
    status: OrderPrintStatus,
    actor: 'CUSTOMER' | 'OPERATOR' | 'GATEWAY' | 'SYSTEM',
    message: string
  ): OrderAuditEvent {
    const event: OrderAuditEvent = {
      id: `aud-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`,
      orderId,
      status,
      actor,
      message,
      timestamp: Date.now(),
    };
    this.data.orderAuditEvents.push(event);
    this.queueSync(fsSaveDoc(FS_COLLECTIONS.orderAuditEvents, event.id, event));
    return event;
  }

  public getOrderAuditEvents(orderId: string): OrderAuditEvent[] {
    this.load();
    return this.data.orderAuditEvents
      .filter((e) => e.orderId === orderId)
      .sort((a, b) => a.timestamp - b.timestamp);
  }
}

export const store = DataStore.getInstance();
