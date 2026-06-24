import JSZip from 'jszip'
import {
  INBOX_ID,
  KEY,
  SCHEMA_VERSION,
  attachmentKey,
  groupKey,
  noteKey,
} from './constants'
import { makeInbox, mergeSettings } from './repository'
import { compareNotes, displayTitle, sortedGroups } from './selectors'
import { localBackend } from './storage'
import type {
  Attachment,
  ExportBundle,
  Group,
  ImportMode,
  Note,
  Settings,
  Snapshot,
} from './types'
import { now } from './util'

/* ------------------------------- JSON ---------------------------------- */

/** Read the raw store into a self-describing, restorable bundle (spec §5.5). */
export async function buildExportBundle(): Promise<ExportBundle> {
  const all = await localBackend.getMany(null)
  const groups: Group[] = []
  const notes: Note[] = []
  const attachments: Attachment[] = []
  let settings: Partial<Settings> | undefined

  for (const [k, v] of Object.entries(all)) {
    if (k.startsWith(KEY.notePrefix)) notes.push(v as Note)
    else if (k.startsWith(KEY.groupPrefix)) groups.push(v as Group)
    else if (k.startsWith(KEY.attachmentPrefix)) attachments.push(v as Attachment)
    else if (k === KEY.settings) settings = v as Partial<Settings>
  }

  return {
    app: 'margin',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: now(),
    groups,
    notes,
    attachments,
    settings,
  }
}

export async function exportJSON(): Promise<string> {
  return JSON.stringify(await buildExportBundle(), null, 2)
}

function parseBundle(json: string): ExportBundle {
  let data: unknown
  try {
    data = JSON.parse(json)
  } catch {
    throw new Error('That file isn’t valid JSON.')
  }
  const d = data as Partial<ExportBundle>
  if (!d || d.app !== 'margin' || !Array.isArray(d.notes) || !Array.isArray(d.groups)) {
    throw new Error('This doesn’t look like a Margin export file.')
  }
  return {
    app: 'margin',
    schemaVersion: d.schemaVersion ?? SCHEMA_VERSION,
    exportedAt: d.exportedAt ?? now(),
    groups: d.groups,
    notes: d.notes,
    attachments: Array.isArray(d.attachments) ? d.attachments : [],
    settings: d.settings,
  }
}

export interface ImportResult {
  groups: number
  notes: number
  attachments: number
}

/**
 * Import a bundle. `replace` wipes existing notes/groups/attachments first;
 * `merge` adds them, keeping the newer record on an id collision (so re-importing
 * a backup is safe and idempotent).
 */
export async function importJSON(json: string, mode: ImportMode): Promise<ImportResult> {
  const bundle = parseBundle(json)

  if (mode === 'replace') {
    const all = await localBackend.getMany(null)
    const toRemove = Object.keys(all).filter(
      (k) =>
        k.startsWith(KEY.notePrefix) ||
        k.startsWith(KEY.groupPrefix) ||
        k.startsWith(KEY.attachmentPrefix),
    )
    if (toRemove.length) await localBackend.remove(toRemove)

    const writes: Record<string, unknown> = {}
    for (const g of bundle.groups) writes[groupKey(g.id)] = g
    for (const n of bundle.notes) writes[noteKey(n.id)] = n
    for (const a of bundle.attachments) writes[attachmentKey(a.id)] = a

    // Always (re)write settings, and re-anchor activeGroupId: after the wipe it
    // would otherwise dangle at a deleted group, leaving the panel showing an
    // empty, no-tab-selected view. Fall back to the prior settings if the
    // bundle carried none (settings are optional in an export).
    const groupIds = new Set(bundle.groups.map((g) => g.id))
    groupIds.add(INBOX_ID)
    const merged = mergeSettings(bundle.settings ?? (all[KEY.settings] as Partial<Settings> | undefined))
    if (!groupIds.has(merged.activeGroupId)) merged.activeGroupId = INBOX_ID
    writes[KEY.settings] = merged

    await localBackend.set(writes)
  } else {
    const all = await localBackend.getMany(null)
    const writes: Record<string, unknown> = {}
    for (const g of bundle.groups) {
      const cur = all[groupKey(g.id)] as Group | undefined
      if (!cur || g.updatedAt > cur.updatedAt) writes[groupKey(g.id)] = g
    }
    for (const n of bundle.notes) {
      const cur = all[noteKey(n.id)] as Note | undefined
      if (!cur || n.updatedAt > cur.updatedAt) writes[noteKey(n.id)] = n
    }
    for (const a of bundle.attachments) {
      if (!all[attachmentKey(a.id)]) writes[attachmentKey(a.id)] = a
    }
    if (Object.keys(writes).length) await localBackend.set(writes)
  }

  // Inbox must always exist.
  if (!(await localBackend.get(groupKey(INBOX_ID)))) {
    await localBackend.set({ [groupKey(INBOX_ID)]: makeInbox() })
  }

  return {
    groups: bundle.groups.length,
    notes: bundle.notes.length,
    attachments: bundle.attachments.length,
  }
}

/* ----------------------------- Markdown -------------------------------- */

function noteToMarkdown(note: Note): string {
  const lines = ['---']
  lines.push(`title: ${displayTitle(note).replace(/\n/g, ' ')}`)
  lines.push(`created: ${new Date(note.createdAt).toISOString()}`)
  lines.push(`updated: ${new Date(note.updatedAt).toISOString()}`)
  if (note.sourceUrl) lines.push(`source: ${note.sourceUrl}`)
  if (note.pinned) lines.push('pinned: true')
  lines.push('---', '')
  if (note.title.trim()) lines.push(`# ${note.title.trim()}`, '')
  lines.push(note.body)
  return lines.join('\n') + '\n'
}

const safeName = (s: string): string =>
  s
    .replace(/[/\\:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60) || 'untitled'

/** A single group's notes as one Markdown document. */
export function groupToMarkdown(snap: Snapshot, groupId: string): string {
  const group = snap.groups.find((g) => g.id === groupId)
  const notes = snap.notes
    .filter((n) => n.groupId === groupId && n.archivedAt === null)
    .sort(compareNotes)
  const parts = [`# ${group?.name ?? 'Notes'}`, '']
  for (const n of notes) parts.push(noteToMarkdown(n), '---', '')
  return parts.join('\n')
}

/** Every group exported as a folder of `.md` files inside a single zip. */
export async function exportMarkdownZip(snap: Snapshot): Promise<Blob> {
  const zip = new JSZip()
  for (const group of sortedGroups(snap)) {
    const notes = snap.notes
      .filter((n) => n.groupId === group.id && n.archivedAt === null)
      .sort(compareNotes)
    if (!notes.length) continue
    const folder = zip.folder(safeName(group.name)) ?? zip
    notes.forEach((n) => {
      folder.file(`${safeName(displayTitle(n))}-${n.id.slice(0, 8)}.md`, noteToMarkdown(n))
    })
  }
  return zip.generateAsync({ type: 'blob' })
}
