import { ChromeAreaBackend } from './chrome-backend'
import type { StorageBackend } from './backend'

export type { StorageBackend, StorageChange, ChangeListener } from './backend'

/** The single source of truth for all note data (spec §7). */
export const localBackend: StorageBackend = new ChromeAreaBackend('local')

/**
 * The transport for the optional, end-to-end-encrypted sync roadmap feature.
 * Never holds plaintext — `sync.ts` encrypts before writing here.
 */
export const syncBackend: StorageBackend = new ChromeAreaBackend('sync')
