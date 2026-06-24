import type { GroupColorKey, NoteColorKey } from './constants'

/* ------------------------------------------------------------------ *
 *  Domain model (see spec §4). Stored under per-record keys so a write
 *  to one note never clobbers another (last-write-wins at record level).
 * ------------------------------------------------------------------ */

export interface Note {
  id: string
  groupId: string
  /** Optional. When empty, the UI derives a title from the first non-empty body line. */
  title: string
  /** Markdown source. */
  body: string
  /** Pinned notes float to the top of their group. */
  pinned: boolean
  /** Optional accent override. */
  color: NoteColorKey | null
  /** The page the note was created on (for per-site notes + provenance). */
  sourceUrl: string | null
  /** Fractional order for manual drag-reordering; resequenced lazily. */
  order: number
  createdAt: number
  updatedAt: number
  /** Null unless archived (soft-delete; recoverable from the Archive view). */
  archivedAt: number | null
  /** Roadmap: reminders — epoch ms the note is due, or null. */
  remindAt: number | null
  /** Roadmap: ids of attachments (images) referenced by the body. */
  attachments: string[]
}

export interface Group {
  id: string
  name: string
  color: GroupColorKey | null
  order: number
  createdAt: number
  updatedAt: number
  /** True for the undeletable Inbox. System groups can't be renamed/deleted. */
  system?: boolean
}

/** Roadmap: pasted images, stored out-of-line so note bodies stay small. */
export interface Attachment {
  id: string
  noteId: string
  mime: string
  /** data: URL payload. Referenced from markdown as `attachment://<id>`. */
  dataUrl: string
  bytes: number
  width?: number
  height?: number
  createdAt: number
}

export type ThemeMode = 'light' | 'dark' | 'auto'
export type MotionPref = 'system' | 'on' | 'off'
export type CardSize = 'compact' | 'cozy' | 'comfortable'

/** Roadmap: optional end-to-end-encrypted sync across the user's own devices. */
export interface SyncSettings {
  enabled: boolean
  /** Base64 PBKDF2 salt, generated once when sync is first enabled. */
  saltB64: string | null
  lastSyncAt: number | null
}

export interface Settings {
  theme: ThemeMode
  motion: MotionPref
  /** Default group for new/quick-captured notes when none is specified. */
  activeGroupId: string
  /** New-tab card grid density. */
  cardSize: CardSize
  /** Show the clock + greeting header on the new-tab page. */
  showClock: boolean
  /** Group ids whose section is collapsed on the dashboard. */
  collapsedGroups: string[]
  sync: SyncSettings
}

export interface Meta {
  schemaVersion: number
}

/** The fully-materialised store snapshot the UI renders from. */
export interface Snapshot {
  notes: Note[]
  groups: Group[]
  settings: Settings
  meta: Meta
}

/* ------------------------------------------------------------------ *
 *  Messaging — typed bus between content scripts, popup, and the SW.
 * ------------------------------------------------------------------ */

/**
 * Messages between extension pages (options) and the service worker. The SW
 * owns the in-memory sync key, so sync controls are message-driven; everything
 * else (the new-tab dashboard, popup) talks to chrome.storage directly.
 */
export type Message =
  | { type: 'sync-status' }
  | { type: 'sync-enable'; passphrase: string }
  | { type: 'sync-unlock'; passphrase: string }
  | { type: 'sync-disable'; wipe: boolean }

/** Reply for the sync control messages (options page ↔ service worker). */
export interface SyncReply {
  ok: boolean
  error?: string
  enabled?: boolean
}

/* ------------------------------------------------------------------ *
 *  Export / import envelope (spec §5.5).
 * ------------------------------------------------------------------ */

export interface ExportBundle {
  app: 'margin'
  schemaVersion: number
  exportedAt: number
  groups: Group[]
  notes: Note[]
  attachments: Attachment[]
  settings?: Partial<Settings>
}

export type ImportMode = 'merge' | 'replace'
