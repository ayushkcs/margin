/**
 * End-to-end encryption primitives for the optional sync roadmap feature.
 *
 * The passphrase never leaves the device and is never stored; we derive an
 * AES-GCM key from it via PBKDF2 and only ever transmit ciphertext. Runs in the
 * service worker (a secure context), so `crypto.subtle` is always available.
 */
const PBKDF2_ITERATIONS = 210_000
const enc = new TextEncoder()
const dec = new TextDecoder()

/**
 * SubtleCrypto wants ArrayBuffer-backed views. Under TS 5.7's parameterised
 * typed arrays, `TextEncoder.encode` / aliased `Uint8Array` resolve to
 * `Uint8Array<ArrayBufferLike>`, which isn't a `BufferSource`. Copying into a
 * fresh view normalises the type (and the cost is negligible at key sizes).
 */
function asBuffer(view: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(view)
}

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const a = new Uint8Array(length)
  crypto.getRandomValues(a)
  return a
}

export function toBase64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let bin = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(bin)
}

export function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** Derive an AES-GCM key from a passphrase + salt. `extractable` enables caching. */
export async function deriveKey(
  passphrase: string,
  salt: Uint8Array,
  extractable = false,
): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    asBuffer(enc.encode(passphrase)),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: asBuffer(salt), iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    extractable,
    ['encrypt', 'decrypt'],
  )
}

export async function exportKey(key: CryptoKey): Promise<string> {
  return toBase64(await crypto.subtle.exportKey('raw', key))
}

export async function importKey(rawB64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', asBuffer(fromBase64(rawB64)), { name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ])
}

/** Encrypt a JSON-serialisable value to a compact `v.iv.ct` base64 string. */
export async function encryptJSON(key: CryptoKey, value: unknown): Promise<string> {
  const iv = randomBytes(12)
  const data = asBuffer(enc.encode(JSON.stringify(value)))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data)
  return `1.${toBase64(iv)}.${toBase64(ct)}`
}

export async function decryptJSON<T = unknown>(key: CryptoKey, payload: string): Promise<T> {
  const [v, ivB64, ctB64] = payload.split('.')
  if (v !== '1' || !ivB64 || !ctB64) throw new Error('Malformed encrypted payload')
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: asBuffer(fromBase64(ivB64)) },
    key,
    asBuffer(fromBase64(ctB64)),
  )
  return JSON.parse(dec.decode(pt)) as T
}
