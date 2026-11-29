import { getFirestoreDb, isFirebaseConfigured } from '../services/firebaseAdmin.js';

export const FS_COLLECTIONS = {
  users: 'pp_users',
  guestWorkspaces: 'pp_guestWorkspaces',
  devices: 'pp_devices',
  deviceCredentials: 'pp_deviceCredentials',
  pairingSessions: 'pp_pairingSessions',
  printers: 'pp_printers',
  printJobs: 'pp_printJobs',
  printJobEvents: 'pp_printJobEvents',
  fileMetadata: 'pp_fileMetadata',
  fileBlobs: 'pp_fileBlobs',
  stations: 'pp_stations',
  orders: 'pp_orders',
  orderAuditEvents: 'pp_orderAuditEvents',
} as const;

const CHUNK_RAW_BYTES = 450 * 1024; // ~600 KB base64 string per Firestore doc (< 1 MiB limit)

function sanitizeForFirestore<T>(input: T): T {
  if (input === null || input === undefined) return input;
  if (Array.isArray(input)) {
    return input.map((item) => sanitizeForFirestore(item)) as unknown as T;
  }
  if (typeof input === 'object') {
    const out: Record<string, any> = {};
    for (const [key, val] of Object.entries(input as Record<string, any>)) {
      if (val !== undefined) {
        out[key] = sanitizeForFirestore(val);
      }
    }
    return out as T;
  }
  return input;
}

export async function fsSaveDoc(collectionName: string, docId: string, data: any): Promise<void> {
  if (!isFirebaseConfigured()) return;
  const db = getFirestoreDb();
  if (!db || !docId) return;

  try {
    await db.collection(collectionName).doc(docId).set(sanitizeForFirestore(data), { merge: true });
  } catch (err: any) {
    console.warn(`[Firestore] Failed to save ${collectionName}/${docId}:`, err.message);
  }
}

export async function fsDeleteDoc(collectionName: string, docId: string): Promise<void> {
  if (!isFirebaseConfigured()) return;
  const db = getFirestoreDb();
  if (!db || !docId) return;

  try {
    await db.collection(collectionName).doc(docId).delete();
  } catch (err: any) {
    console.warn(`[Firestore] Failed to delete ${collectionName}/${docId}:`, err.message);
  }
}

async function fetchCollectionDocs<T>(db: any, collectionName: string): Promise<T[]> {
  try {
    const snap = await db.collection(collectionName).get();
    if (!snap || snap.empty) return [];
    const results: T[] = [];
    snap.forEach((doc: any) => {
      results.push(doc.data() as T);
    });
    return results;
  } catch (err: any) {
    console.warn(`[Firestore] Failed loading collection ${collectionName}:`, err.message);
    return [];
  }
}

export interface HydratedCollections {
  users: any[];
  guestWorkspaces: any[];
  devices: any[];
  deviceCredentials: any[];
  pairingSessions: any[];
  printers: any[];
  printJobs: any[];
  printJobEvents: any[];
  fileMetadata: any[];
  stations: any[];
  orders: any[];
  orderAuditEvents: any[];
}

export async function fsLoadAllCollections(): Promise<HydratedCollections | null> {
  if (!isFirebaseConfigured()) return null;
  const db = getFirestoreDb();
  if (!db) return null;

  const [
    users,
    guestWorkspaces,
    devices,
    deviceCredentials,
    pairingSessions,
    printers,
    printJobs,
    printJobEvents,
    fileMetadata,
    stations,
    orders,
    orderAuditEvents,
  ] = await Promise.all([
    fetchCollectionDocs(db, FS_COLLECTIONS.users),
    fetchCollectionDocs(db, FS_COLLECTIONS.guestWorkspaces),
    fetchCollectionDocs(db, FS_COLLECTIONS.devices),
    fetchCollectionDocs(db, FS_COLLECTIONS.deviceCredentials),
    fetchCollectionDocs(db, FS_COLLECTIONS.pairingSessions),
    fetchCollectionDocs(db, FS_COLLECTIONS.printers),
    fetchCollectionDocs(db, FS_COLLECTIONS.printJobs),
    fetchCollectionDocs(db, FS_COLLECTIONS.printJobEvents),
    fetchCollectionDocs(db, FS_COLLECTIONS.fileMetadata),
    fetchCollectionDocs(db, FS_COLLECTIONS.stations),
    fetchCollectionDocs(db, FS_COLLECTIONS.orders),
    fetchCollectionDocs(db, FS_COLLECTIONS.orderAuditEvents),
  ]);

  return {
    users,
    guestWorkspaces,
    devices,
    deviceCredentials,
    pairingSessions,
    printers,
    printJobs,
    printJobEvents,
    fileMetadata,
    stations,
    orders,
    orderAuditEvents,
  };
}

/**
 * Splits a file buffer into <= 600KB base64 chunks in Firestore so files up to 4.5MB
 * survive across all Vercel serverless containers on the free Spark tier.
 */
export async function fsSaveFileBuffer(
  fileKey: string,
  buffer: Buffer,
  mimeType: string,
  originalName: string
): Promise<boolean> {
  if (!isFirebaseConfigured()) return false;
  const db = getFirestoreDb();
  if (!db || !fileKey) return false;

  try {
    const totalChunks = Math.max(1, Math.ceil(buffer.length / CHUNK_RAW_BYTES));
    const docRef = db.collection(FS_COLLECTIONS.fileBlobs).doc(fileKey);

    for (let i = 0; i < totalChunks; i++) {
      const start = i * CHUNK_RAW_BYTES;
      const end = Math.min(start + CHUNK_RAW_BYTES, buffer.length);
      const slice = buffer.subarray(start, end);
      await docRef.collection('chunks').doc(String(i)).set({
        index: i,
        data: slice.toString('base64'),
      });
    }

    await docRef.set({
      fileKey,
      mimeType,
      originalName,
      sizeBytes: buffer.length,
      totalChunks,
      createdAt: Date.now(),
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    });

    return true;
  } catch (err: any) {
    console.warn(`[Firestore] Failed to persist file buffer ${fileKey}:`, err.message);
    return false;
  }
}

export async function fsLoadFileBuffer(fileKey: string): Promise<{
  buffer: Buffer;
  mimeType?: string;
  originalName?: string;
} | null> {
  if (!isFirebaseConfigured()) return null;
  const db = getFirestoreDb();
  if (!db || !fileKey) return null;

  try {
    const docRef = db.collection(FS_COLLECTIONS.fileBlobs).doc(fileKey);
    const metaSnap = await docRef.get();
    if (!metaSnap.exists) return null;

    const meta = metaSnap.data();
    const chunksSnap = await docRef.collection('chunks').get();
    if (chunksSnap.empty) return null;

    const chunkDocs: Array<{ index: number; data: string }> = [];
    chunksSnap.forEach((c: any) => {
      chunkDocs.push(c.data());
    });
    chunkDocs.sort((a, b) => a.index - b.index);

    const parts = chunkDocs.map((c) => Buffer.from(c.data, 'base64'));
    return {
      buffer: Buffer.concat(parts),
      mimeType: meta?.mimeType,
      originalName: meta?.originalName,
    };
  } catch (err: any) {
    console.warn(`[Firestore] Failed to load file buffer ${fileKey}:`, err.message);
    return null;
  }
}
