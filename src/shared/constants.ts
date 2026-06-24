/**
 * App-wide constants. Keep these boring and stable — several are persisted
 * (e.g. INBOX_ID) and must never change across versions without a migration.
 */

export const APP_NAME = 'Margin'

/** Storage schema version. Bump + add a migration in `migrations.ts` when the shape changes. */
export const SCHEMA_VERSION = 1

/** Brand palette — a warm amber/gold tab against deep indigo (see spec §6). */
export const BRAND = {
  amber: '#ffd36e',
  indigo: '#2d2b45',
} as const

/** The single, undeletable group that catches notes created without a home. */
export const INBOX_ID = 'inbox'
export const INBOX_NAME = 'Inbox'

/** Timings (ms). */
export const AUTOSAVE_MS = 500
export const UNDO_MS = 5000
export const TOAST_MS = 4000
export const DRAG_PERSIST_MS = 250
export const SAVED_INDICATOR_MS = 1200

/** Fractional-ordering step. New items insert at top using `min - ORDER_STEP`. */
export const ORDER_STEP = 1000

/** Near-max stacking context inside the shadow root (host pages rarely exceed this). */
export const MAX_Z_INDEX = 2147483646

/** Storage key scheme — per-record keys give us atomic, cursor-safe writes. */
export const KEY = {
  meta: 'meta',
  settings: 'settings',
  notePrefix: 'note:',
  groupPrefix: 'group:',
  attachmentPrefix: 'att:',
} as const

export const noteKey = (id: string) => `${KEY.notePrefix}${id}`
export const groupKey = (id: string) => `${KEY.groupPrefix}${id}`
export const attachmentKey = (id: string) => `${KEY.attachmentPrefix}${id}`

/** Global keyboard command names (must match manifest `commands`). */
export const COMMAND = {
  quickCapture: 'quick-capture',
  openNotes: 'open-notes',
} as const

/** Context-menu item id. */
export const CONTEXT_MENU_SAVE_SELECTION = 'margin-save-selection'

/** Reminder alarm name scheme. */
export const REMINDER_ALARM_PREFIX = 'remind:'
export const reminderAlarmName = (noteId: string) => `${REMINDER_ALARM_PREFIX}${noteId}`

/**
 * A curated, vivid-but-harmonious accent palette. These color-code groups and
 * notes (the card "margin" spine + section rule). `null` color means "use the
 * group's auto-assigned hue" (see accentForId) so the board is colourful by
 * default without the user having to pick anything.
 */
export const NOTE_COLORS = {
  coral: '#ff6b6b',
  marigold: '#ff9f43',
  lime: '#8fc93a',
  jade: '#1fc7a4',
  sky: '#39b6f6',
  cobalt: '#6c8cff',
  violet: '#a374ff',
  pink: '#f368c8',
} as const
export type NoteColorKey = keyof typeof NOTE_COLORS

/** Group accents share the note palette. */
export const GROUP_COLORS = NOTE_COLORS
export type GroupColorKey = keyof typeof GROUP_COLORS

/** Ordered hues used for stable auto color-coding. */
export const PALETTE: string[] = Object.values(NOTE_COLORS)

/** Deterministically map any id to a palette hue (stable across reorders). */
export function accentForId(id: string): string {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (Math.imul(h, 31) + id.charCodeAt(i)) >>> 0
  return PALETTE[h % PALETTE.length]
}

/** Default bubble corner + offset (kept off the very corner pixels per a11y note). */
export const DEFAULT_BUBBLE_OFFSET = 18

/** Storage quota guardrail — warn when we cross this fraction of the area quota. */
export const QUOTA_WARN_FRACTION = 0.9

/** Max attachment size we will accept on paste (bytes, pre-encoding). */
export const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024

/** chrome.storage.sync hard limits (per-item / total) used by the sync scaffold. */
export const SYNC_ITEM_BYTES = 8192
export const SYNC_TOTAL_BYTES = 102_400
