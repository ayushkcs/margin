/**
 * Optional end-to-end-encrypted sync across the user's own devices (roadmap).
 *
 * Transport is `chrome.storage.sync` (no server, no account beyond the user's
 * existing browser profile). Every record is AES-GCM encrypted with a key
 * derived from the user's passphrase before it touches the sync area — Margin
 * (and Google) only ever see ciphertext. Notes + groups are mirrored; bulky
 * attachments and device-local settings are intentionally excluded.
 *
 * This is a clearly-scoped scaffold: it runs only in the service worker, is off
 * by default, and is guarded against the sync area's tight quotas. It is the
 * place a real cloud backend would later plug in behind the same surface.
 */
import { KEY } from './constants'
import { decryptJSON, deriveKey, encryptJSON, exportKey, fromBase64, importKey, randomBytes, toBase64 } from './crypto'
import { localBackend, syncBackend } from './storage'
import type { StorageChange } from './storage'
import type { Group, Note } from './types'

const MIRROR_PREFIX = 'm:'
const SALT_KEY = 'sync:salt'
const VERIFY_KEY = 'sync:verify'
const VERIFY_TOKEN = 'margin-verify-v1'
const SESSION_KEY = 'sync:rawkey'

const mirrorKey = (localKey: string) => MIRROR_PREFIX + localKey
const localKeyFromMirror = (mk: string) => mk.slice(MIRROR_PREFIX.length)
const isSyncableLocalKey = (k: string) =>
  k.startsWith(KEY.notePrefix) || k.startsWith(KEY.groupPrefix)

type Syncable = Note | Group

export interface SyncStatus {
  enabled: boolean
  unlocked: boolean
  lastError: string | null
}

export class SyncManager {
  private key: CryptoKey | null = null
  private lastError: string | null = null
  /** Keys written to local by a pull, to skip re-pushing the same value. */
  private appliedFromRemote = new Map<string, number>()

  get unlocked(): boolean {
    return this.key !== null
  }

  status(): SyncStatus {
    return { enabled: this.unlocked, unlocked: this.unlocked, lastError: this.lastError }
  }

  /** Rehydrate the session key after a service-worker restart. */
  async init(): Promise<void> {
    try {
      const session = await chrome.storage.session.get(SESSION_KEY)
      const raw = session[SESSION_KEY] as string | undefined
      if (raw) this.key = await importKey(raw)
    } catch {
      /* session storage may be unavailable; sync simply stays locked */
    }
  }

  private async persistSessionKey(): Promise<void> {
    if (!this.key) return
    await chrome.storage.session.set({ [SESSION_KEY]: await exportKey(this.key) })
  }

  private async loadOrCreateSalt(): Promise<Uint8Array> {
    const existing = (await syncBackend.get<string>(SALT_KEY)) ?? null
    if (existing) return fromBase64(existing)
    const salt = randomBytes(16)
    await syncBackend.set({ [SALT_KEY]: toBase64(salt) })
    return salt
  }

  /** Turn sync on for the FIRST time with a passphrase. */
  async enable(passphrase: string): Promise<void> {
    // If a mirror already exists (this or another device set it up), never
    // silently re-key — that would lock every other device out. The caller must
    // unlock() against the existing passphrase instead.
    if (await syncBackend.get<string>(VERIFY_KEY)) {
      this.lastError = 'Sync is already set up. Use “Unlock existing” with your sync passphrase.'
      throw new Error(this.lastError)
    }
    const salt = await this.loadOrCreateSalt()
    this.key = await deriveKey(passphrase, salt, true)
    await syncBackend.set({ [VERIFY_KEY]: await encryptJSON(this.key, VERIFY_TOKEN) })
    await this.persistSessionKey()
    this.lastError = null
    await this.pushAll()
  }

  /** Unlock on a second device: derive the key and verify the passphrase. */
  async unlock(passphrase: string): Promise<boolean> {
    const saltB64 = await syncBackend.get<string>(SALT_KEY)
    if (!saltB64) {
      this.lastError = 'No sync data found yet — enable sync on your first device.'
      return false
    }
    const candidate = await deriveKey(passphrase, fromBase64(saltB64), true)
    const token = await syncBackend.get<string>(VERIFY_KEY)
    try {
      if (token && (await decryptJSON<string>(candidate, token)) !== VERIFY_TOKEN) {
        throw new Error('mismatch')
      }
    } catch {
      this.lastError = 'Incorrect passphrase.'
      return false
    }
    this.key = candidate
    await this.persistSessionKey()
    this.lastError = null
    await this.pullAll()
    await this.pushAll()
    return true
  }

  async disable(wipeRemote = false): Promise<void> {
    this.key = null
    await chrome.storage.session.remove(SESSION_KEY)
    if (wipeRemote) await syncBackend.clear()
  }

  /** Encrypt and push every local note/group to the sync mirror. */
  async pushAll(): Promise<void> {
    if (!this.key) return
    const all = await localBackend.getMany(null)
    const writes: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(all)) {
      if (!isSyncableLocalKey(k)) continue
      const payload = await encryptJSON(this.key, v)
      if (payload.length > syncBackend.itemBytes) continue // too big for sync quota
      writes[mirrorKey(k)] = payload
    }
    await this.chunkedSet(writes)
  }

  /** Pull and decrypt remote records, applying any that are newer than local. */
  async pullAll(): Promise<void> {
    if (!this.key) return
    const all = await syncBackend.getMany(null)
    for (const [mk, payload] of Object.entries(all)) {
      if (!mk.startsWith(MIRROR_PREFIX) || typeof payload !== 'string') continue
      await this.applyRemote(localKeyFromMirror(mk), payload)
    }
  }

  /** React to a local change by mirroring it (called from the SW change hook). */
  async onLocalChange(changes: StorageChange[]): Promise<void> {
    if (!this.key) return
    const writes: Record<string, unknown> = {}
    const removes: string[] = []
    for (const ch of changes) {
      if (!isSyncableLocalKey(ch.key)) continue
      if (ch.newValue === undefined) {
        removes.push(mirrorKey(ch.key))
        continue
      }
      const rec = ch.newValue as Syncable
      // Skip echoes of records we just applied from a pull.
      if (this.appliedFromRemote.get(ch.key) === rec.updatedAt) continue
      const payload = await encryptJSON(this.key, rec)
      if (payload.length <= syncBackend.itemBytes) writes[mirrorKey(ch.key)] = payload
    }
    if (Object.keys(writes).length) await this.chunkedSet(writes)
    if (removes.length) await syncBackend.remove(removes)
  }

  /** React to a remote change by decrypting and applying it locally. */
  async onSyncChange(changes: StorageChange[]): Promise<void> {
    if (!this.key) return
    for (const ch of changes) {
      if (!ch.key.startsWith(MIRROR_PREFIX)) continue
      const localKey = localKeyFromMirror(ch.key)
      if (ch.newValue === undefined) {
        // Deletes are tombstone-less, so a remote delete wins unconditionally
        // (it can't carry an updatedAt to arbitrate against a concurrent local
        // edit). This avoids resurrected notes; the trade-off is a note edited
        // on device B after being deleted on device A is removed on B. A future
        // version would add a timestamped `deletedAt` tombstone for full LWW.
        await localBackend.remove(localKey)
      } else if (typeof ch.newValue === 'string') {
        await this.applyRemote(localKey, ch.newValue)
      }
    }
  }

  private async applyRemote(localKey: string, payload: string): Promise<void> {
    if (!this.key) return
    let rec: Syncable
    try {
      rec = await decryptJSON<Syncable>(this.key, payload)
    } catch {
      this.lastError = 'Could not decrypt a synced record (passphrase mismatch?).'
      return
    }
    const current = await localBackend.get<Syncable>(localKey)
    if (!current || rec.updatedAt > current.updatedAt) {
      this.appliedFromRemote.set(localKey, rec.updatedAt)
      await localBackend.set({ [localKey]: rec })
    }
  }

  /** chrome.storage.sync caps writes per call; split conservatively. */
  private async chunkedSet(writes: Record<string, unknown>): Promise<void> {
    const entries = Object.entries(writes)
    const CHUNK = 100
    for (let i = 0; i < entries.length; i += CHUNK) {
      await syncBackend.set(Object.fromEntries(entries.slice(i, i + CHUNK)))
    }
  }
}

export const syncManager = new SyncManager()
