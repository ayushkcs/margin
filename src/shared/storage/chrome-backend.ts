import { browser } from '../browser'
import { SYNC_ITEM_BYTES, SYNC_TOTAL_BYTES } from '../constants'
import type { ChangeListener, StorageBackend, StorageChange } from './backend'

const LOCAL_QUOTA_FALLBACK = 10 * 1024 * 1024 // chrome.storage.local default

/** A StorageBackend backed by a chrome.storage area (local or sync). */
export class ChromeAreaBackend implements StorageBackend {
  readonly id: string
  readonly quotaBytes: number
  readonly itemBytes: number
  private area: chrome.storage.StorageArea

  constructor(areaName: 'local' | 'sync') {
    this.id = areaName
    this.area = browser.storage[areaName]
    if (areaName === 'sync') {
      this.quotaBytes = SYNC_TOTAL_BYTES
      this.itemBytes = SYNC_ITEM_BYTES
    } else {
      const q = (browser.storage.local as unknown as { QUOTA_BYTES?: number }).QUOTA_BYTES
      this.quotaBytes = q ?? LOCAL_QUOTA_FALLBACK
      this.itemBytes = Infinity
    }
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const res = await this.area.get(key)
    return res[key] as T | undefined
  }

  async getMany(keys: string[] | null): Promise<Record<string, unknown>> {
    return (await this.area.get(keys)) as Record<string, unknown>
  }

  async set(items: Record<string, unknown>): Promise<void> {
    await this.area.set(items)
  }

  async remove(keys: string | string[]): Promise<void> {
    await this.area.remove(keys)
  }

  async clear(): Promise<void> {
    await this.area.clear()
  }

  async bytesInUse(keys?: string[] | null): Promise<number> {
    return this.area.getBytesInUse(keys ?? null)
  }

  subscribe(listener: ChangeListener): () => void {
    const handler = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ) => {
      if (areaName !== this.id) return
      const list: StorageChange[] = Object.entries(changes).map(([key, c]) => ({
        key,
        oldValue: c.oldValue,
        newValue: c.newValue,
      }))
      if (list.length) listener(list)
    }
    browser.storage.onChanged.addListener(handler)
    return () => browser.storage.onChanged.removeListener(handler)
  }
}
