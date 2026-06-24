import { ORDER_STEP } from './constants'

/** Stable, collision-free id. */
export const uid = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `id-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`

export const now = (): number => Date.now()

export const clamp = (v: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, v))

/** Trailing-edge debounce with `flush`/`cancel`. */
export function debounce<A extends unknown[]>(
  fn: (...args: A) => void,
  wait: number,
): { (...args: A): void; flush: () => void; cancel: () => void; pending: () => boolean } {
  let t: ReturnType<typeof setTimeout> | null = null
  let lastArgs: A | null = null
  const run = () => {
    if (lastArgs) {
      const a = lastArgs
      lastArgs = null
      t = null
      fn(...a)
    }
  }
  const debounced = (...args: A) => {
    lastArgs = args
    if (t) clearTimeout(t)
    t = setTimeout(run, wait)
  }
  debounced.flush = () => {
    if (t) {
      clearTimeout(t)
      run()
    }
  }
  debounced.cancel = () => {
    if (t) clearTimeout(t)
    t = null
    lastArgs = null
  }
  debounced.pending = () => t !== null
  return debounced
}

/* --------------------------- ordering helpers --------------------------- */
/** Order to place an item above everything in `orders` (newest-on-top default). */
export const orderForTop = (orders: number[]): number =>
  orders.length === 0 ? 0 : Math.min(...orders) - ORDER_STEP

export const orderForBottom = (orders: number[]): number =>
  orders.length === 0 ? 0 : Math.max(...orders) + ORDER_STEP

/** Midpoint between two orders; caller should resequence if they collide. */
export const orderBetween = (a: number, b: number): number => (a + b) / 2

/** Float orders can run out of precision — detect when a group needs re-spacing. */
export const needsResequence = (sortedOrders: number[]): boolean => {
  for (let i = 1; i < sortedOrders.length; i++) {
    if (Math.abs(sortedOrders[i] - sortedOrders[i - 1]) < 1e-6) return true
  }
  return false
}

/* ------------------------------ url helpers ----------------------------- */
/** Returns the hostname for a URL, or null if it has none / is unparseable. */
export function hostOf(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    const u = new URL(url)
    return u.hostname || null
  } catch {
    return null
  }
}

/** A short, human label for a source URL ("docs.example.com/path"). */
export function prettyUrl(url: string | null | undefined): string {
  if (!url) return ''
  try {
    const u = new URL(url)
    const path = u.pathname === '/' ? '' : u.pathname
    return `${u.hostname}${path}`.replace(/\/$/, '')
  } catch {
    return url
  }
}

/* ------------------------------ text helpers ---------------------------- */
const TITLE_MARKERS = /^\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|>\s+|\d+\.\s+)/

/** Derive a display title from a note: explicit title, else first meaningful body line. */
export function deriveTitle(title: string, body: string, max = 80): string {
  const t = title.trim()
  if (t) return truncate(t, max)
  const firstLine = body
    .split('\n')
    .map((l) => l.replace(TITLE_MARKERS, '').trim())
    .find((l) => l.length > 0)
  return firstLine ? truncate(firstLine, max) : 'Untitled note'
}

export function truncate(s: string, max: number): string {
  if (s.length <= max) return s
  return s.slice(0, max - 1).trimEnd() + '…'
}

export const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Approximate UTF-8 byte size of a value once JSON-serialised. */
export function byteSize(value: unknown): number {
  try {
    const s = typeof value === 'string' ? value : JSON.stringify(value)
    return new TextEncoder().encode(s).length
  } catch {
    return 0
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/* ------------------------------ time helpers ---------------------------- */
export function formatRelative(ts: number, ref: number = Date.now()): string {
  const diff = ref - ts
  const sec = Math.round(diff / 1000)
  if (sec < 45) return 'just now'
  const min = Math.round(sec / 60)
  if (min < 60) return `${min}m ago`
  const hr = Math.round(min / 60)
  if (hr < 24) return `${hr}h ago`
  const day = Math.round(hr / 24)
  if (day < 7) return `${day}d ago`
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function formatDateTime(ts: number): string {
  return new Date(ts).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}
