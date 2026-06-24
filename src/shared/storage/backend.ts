/**
 * Storage backend abstraction.
 *
 * The whole app talks to storage through this interface, never to
 * `chrome.storage` directly (outside the concrete backends). That keeps the
 * door open for the spec's roadmap: a `chrome.storage.sync` toggle today, and a
 * real cloud/REST backend tomorrow, can implement `StorageBackend` and slot in
 * with zero changes to the repository, store, or UI.
 *
 * Records are stored under per-record keys (`note:<id>`, `group:<id>`, …) so a
 * write to one record is atomic and never clobbers a concurrent edit to another
 * (last-write-wins at the record level — spec §7).
 */
export interface StorageChange {
  key: string
  oldValue?: unknown
  newValue?: unknown
}

export type ChangeListener = (changes: StorageChange[]) => void

export interface StorageBackend {
  /** Stable id, e.g. "local" | "sync" | "cloud". */
  readonly id: string
  /** Total quota in bytes (for the quota guardrail). */
  readonly quotaBytes: number
  /** Per-item byte cap, or Infinity if there is none. */
  readonly itemBytes: number

  get<T = unknown>(key: string): Promise<T | undefined>
  /** `null` reads the entire area. */
  getMany(keys: string[] | null): Promise<Record<string, unknown>>
  set(items: Record<string, unknown>): Promise<void>
  remove(keys: string | string[]): Promise<void>
  clear(): Promise<void>
  bytesInUse(keys?: string[] | null): Promise<number>

  /** Subscribe to external changes (other tabs/devices). Returns an unsubscribe. */
  subscribe(listener: ChangeListener): () => void
}
