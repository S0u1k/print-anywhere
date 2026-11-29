import crypto from 'crypto';
import { PairingSession } from '../types/index.js';
import { normalizePairingCode } from './auth.js';
import { getFirestoreDb, getRealtimeDb, isFirebaseConfigured } from '../services/firebaseAdmin.js';

const SYNC_RELAY_BASE = 'https://ntfy.sh';
const TOPIC_PREFIX = 'pocketprint-pair-v1';

/**
 * Derives a deterministic 256-bit AES key from the pairing code.
 */
function deriveEncryptionKey(code: string): Buffer {
  const norm = normalizePairingCode(code);
  return crypto.createHash('sha256').update(`POCKETPRINT_AES_KEY:${norm}`).digest();
}

/**
 * Derives a secure, non-guessable topic identifier from the pairing code or session ID.
 */
function deriveTopicName(codeOrId: string): string {
  const norm = normalizePairingCode(codeOrId);
  const hash = crypto.createHash('sha256').update(`${TOPIC_PREFIX}:${norm}`).digest('hex');
  return `pp-${hash.substring(0, 32)}`;
}

/**
 * Encrypts a session using AES-256-GCM.
 */
function encryptSession(session: PairingSession, code: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveEncryptionKey(code), iv);
  const payload = JSON.stringify(session);
  let enc = cipher.update(payload, 'utf8', 'hex');
  enc += cipher.final('hex');
  const tag = cipher.getAuthTag().toString('hex');
  return JSON.stringify({
    iv: iv.toString('hex'),
    tag,
    data: enc,
    updatedAt: Date.now(),
  });
}

/**
 * Decrypts a session using AES-256-GCM.
 */
function decryptSession(cipherObjStr: string, code: string): PairingSession | null {
  try {
    const { iv, tag, data } = JSON.parse(cipherObjStr);
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      deriveEncryptionKey(code),
      Buffer.from(iv, 'hex')
    );
    decipher.setAuthTag(Buffer.from(tag, 'hex'));
    let dec = decipher.update(data, 'hex', 'utf8');
    dec += decipher.final('utf8');
    return JSON.parse(dec) as PairingSession;
  } catch (err: any) {
    return null;
  }
}

/**
 * Synchronizes a pairing session to Firebase (if configured) and global distributed sync.
 */
export async function syncPublishPairingSession(session: PairingSession): Promise<void> {
  const normCode = normalizePairingCode(session.pairingCode);
  if (!normCode) return;

  // 1. Firebase Firestore / RTDB Sync (if configured)
  if (isFirebaseConfigured()) {
    try {
      const db = getFirestoreDb();
      if (db) {
        await db.collection('pairingSessions').doc(session.id).set(session, { merge: true });
        // Also map normalized code to session id for fast lookup
        await db.collection('pairingCodeIndex').doc(normCode).set({
          sessionId: session.id,
          pairingCode: session.pairingCode,
          expiresAt: session.expiresAt,
          status: session.status,
          updatedAt: Date.now(),
        });
      }
      const rtdb = getRealtimeDb();
      if (rtdb) {
        await rtdb.ref(`pairingSessions/${session.id}`).set(session);
        await rtdb.ref(`pairingCodeIndex/${normCode}`).set(session.id);
      }
    } catch (err: any) {
      console.warn('[PairingSync] Firebase sync warning (deferred):', err.message);
    }
  }

  // 2. Encrypted Distributed Sync Layer (Guarantees multi-instance Vercel Serverless consistency)
  if (process.env.NODE_ENV === 'test') return;
  try {
    const encryptedByCode = encryptSession(session, normCode);
    const encryptedById = encryptSession(session, session.id);
    const topicByCode = deriveTopicName(normCode);
    const topicById = deriveTopicName(session.id);

    // Publish to both topicByCode (keyed by pairingCode) and topicById (keyed by sessionId) concurrently
    await Promise.allSettled([
      fetch(`${SYNC_RELAY_BASE}/${topicByCode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', 'Title': 'Pairing Session' },
        body: encryptedByCode,
        signal: AbortSignal.timeout(3500),
      }),
      fetch(`${SYNC_RELAY_BASE}/${topicById}`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', 'Title': 'Pairing Session' },
        body: encryptedById,
        signal: AbortSignal.timeout(3500),
      }),
    ]);
  } catch (err: any) {
    console.warn('[PairingSync] Distributed sync warning:', err.message);
  }
}

/**
 * Retrieves a pairing session across distributed serverless instances by its code.
 */
export async function syncFetchPairingSessionByCode(code: string): Promise<PairingSession | null> {
  const normCode = normalizePairingCode(code);
  if (!normCode) return null;

  // 1. Check Firebase first if available
  if (isFirebaseConfigured()) {
    try {
      const db = getFirestoreDb();
      if (db) {
        const indexDoc = await db.collection('pairingCodeIndex').doc(normCode).get();
        if (indexDoc.exists) {
          const sid = indexDoc.data()?.sessionId;
          if (sid) {
            const sessionDoc = await db.collection('pairingSessions').doc(sid).get();
            if (sessionDoc.exists) {
              return sessionDoc.data() as PairingSession;
            }
          }
        }
      }
      const rtdb = getRealtimeDb();
      if (rtdb) {
        const sidSnapshot = await rtdb.ref(`pairingCodeIndex/${normCode}`).once('value');
        const sid = sidSnapshot.val();
        if (sid) {
          const sessionSnapshot = await rtdb.ref(`pairingSessions/${sid}`).once('value');
          if (sessionSnapshot.exists()) {
            return sessionSnapshot.val() as PairingSession;
          }
        }
      }
    } catch (err: any) {
      console.warn('[PairingSync] Firebase fetch warning:', err.message);
    }
  }

  // 2. Fetch from Distributed Sync Layer
  if (process.env.NODE_ENV === 'test') return null;
  try {
    const topic = deriveTopicName(normCode);
    const res = await fetch(`${SYNC_RELAY_BASE}/${topic}/raw?poll=1`, {
      headers: { 'User-Agent': 'PocketPrint-Relay-Sync/1.0' },
      signal: AbortSignal.timeout(3500),
    });

    if (res.ok) {
      const raw = await res.text();
      const lines = raw.trim().split('\n').filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i--) {
        const decrypted = decryptSession(lines[i], normCode);
        if (decrypted && decrypted.pairingCode) {
          return decrypted;
        }
      }
    }
  } catch (err: any) {
    console.warn('[PairingSync] Distributed sync fetch warning:', err.message);
  }

  return null;
}

/**
 * Retrieves a pairing session across distributed serverless instances by its Session ID.
 */
export async function syncFetchPairingSessionById(sessionId: string): Promise<PairingSession | null> {
  if (!sessionId) return null;

  // 1. Check Firebase first if available
  if (isFirebaseConfigured()) {
    try {
      const db = getFirestoreDb();
      if (db) {
        const doc = await db.collection('pairingSessions').doc(sessionId).get();
        if (doc.exists) {
          return doc.data() as PairingSession;
        }
      }
      const rtdb = getRealtimeDb();
      if (rtdb) {
        const snap = await rtdb.ref(`pairingSessions/${sessionId}`).once('value');
        if (snap.exists()) {
          return snap.val() as PairingSession;
        }
      }
    } catch (err: any) {
      console.warn('[PairingSync] Firebase session lookup warning:', err.message);
    }
  }

  // 2. Distributed Sync Layer lookup by Session ID
  if (process.env.NODE_ENV === 'test') return null;
  try {
    const topic = deriveTopicName(sessionId);
    const res = await fetch(`${SYNC_RELAY_BASE}/${topic}/raw?poll=1`, {
      headers: { 'User-Agent': 'PocketPrint-Relay-Sync/1.0' },
      signal: AbortSignal.timeout(3500),
    });

    if (res.ok) {
      const raw = await res.text();
      const lines = raw.trim().split('\n').filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i--) {
        const decrypted = decryptSession(lines[i], sessionId);
        if (decrypted && decrypted.id === sessionId) {
          return decrypted;
        }
      }
    }
  } catch (err: any) {
    console.warn('[PairingSync] Distributed session lookup warning:', err.message);
  }

  return null;
}

export interface ScopeSnapshot {
  scopeId: string;
  devices: any[];
  printers: any[];
  jobs: any[];
  updatedAt: number;
}

const SCOPE_SECRET = process.env.JWT_SECRET || 'pocketprint-dev-secret-key-32chars-minimum-len';

function deriveScopeKey(scopeId: string): Buffer {
  return crypto.createHash('sha256').update(`POCKETPRINT_SCOPE:${SCOPE_SECRET}:${scopeId}`).digest();
}

function deriveScopeTopic(scopeId: string): string {
  const hash = crypto.createHash('sha256').update(`pp-scope-v1:${SCOPE_SECRET}:${scopeId}`).digest('hex');
  return `pp-ws-${hash.substring(0, 32)}`;
}

export async function syncPublishScopeSnapshot(snapshot: ScopeSnapshot): Promise<void> {
  if (!snapshot.scopeId || process.env.NODE_ENV === 'test' || !process.env.VERCEL) return;
  try {
    const payload = JSON.stringify({
      scopeId: snapshot.scopeId,
      devices: snapshot.devices.slice(0, 12),
      printers: snapshot.printers.slice(0, 12),
      jobs: snapshot.jobs.slice(0, 10),
      updatedAt: snapshot.updatedAt,
    });
    if (Buffer.byteLength(payload, 'utf8') > 3800) {
      // Trim job list if metadata grows near relay limit
      const compact = JSON.stringify({
        scopeId: snapshot.scopeId,
        devices: snapshot.devices.slice(0, 8),
        printers: snapshot.printers.slice(0, 8),
        jobs: [],
        updatedAt: snapshot.updatedAt,
      });
      await publishEncryptedScope(snapshot.scopeId, compact);
      return;
    }
    await publishEncryptedScope(snapshot.scopeId, payload);
  } catch (err: any) {
    console.warn('[ScopeSync] Publish warning:', err.message);
  }
}

async function publishEncryptedScope(scopeId: string, plainJson: string): Promise<void> {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveScopeKey(scopeId), iv);
  let enc = cipher.update(plainJson, 'utf8', 'hex');
  enc += cipher.final('hex');
  const tag = cipher.getAuthTag().toString('hex');
  const body = JSON.stringify({ iv: iv.toString('hex'), tag, data: enc, updatedAt: Date.now() });
  const topic = deriveScopeTopic(scopeId);
  await fetch(`${SYNC_RELAY_BASE}/${topic}`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', 'Title': 'Workspace Sync' },
    body,
    signal: AbortSignal.timeout(3000),
  });
}

export async function syncFetchScopeSnapshot(scopeId: string): Promise<ScopeSnapshot | null> {
  if (!scopeId || process.env.NODE_ENV === 'test' || !process.env.VERCEL) return null;
  try {
    const topic = deriveScopeTopic(scopeId);
    const res = await fetch(`${SYNC_RELAY_BASE}/${topic}/raw?poll=1`, {
      headers: { 'User-Agent': 'PocketPrint-Relay-Sync/1.0' },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    const raw = await res.text();
    const lines = raw.trim().split('\n').filter(Boolean);
    const key = deriveScopeKey(scopeId);
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const { iv, tag, data } = JSON.parse(lines[i]);
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'hex'));
        decipher.setAuthTag(Buffer.from(tag, 'hex'));
        let dec = decipher.update(data, 'hex', 'utf8');
        dec += decipher.final('utf8');
        const parsed = JSON.parse(dec) as ScopeSnapshot;
        if (parsed && parsed.scopeId === scopeId) {
          return parsed;
        }
      } catch {}
    }
  } catch (err: any) {
    console.warn('[ScopeSync] Fetch warning:', err.message);
  }
  return null;
}
