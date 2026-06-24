import { INBOX_ID } from './constants'
import type { Group, Note, Snapshot } from './types'
import { deriveTitle, hostOf } from './util'

/** Groups in display order: Inbox (system) first, then by `order`, then name. */
export function sortedGroups(snap: Snapshot): Group[] {
  return [...snap.groups].sort((a, b) => {
    if (!!a.system !== !!b.system) return a.system ? -1 : 1
    if (a.order !== b.order) return a.order - b.order
    return a.name.localeCompare(b.name)
  })
}

export function groupById(snap: Snapshot, id: string): Group | undefined {
  return snap.groups.find((g) => g.id === id)
}

export function inboxGroup(snap: Snapshot): Group | undefined {
  return snap.groups.find((g) => g.id === INBOX_ID) ?? snap.groups.find((g) => g.system)
}

/** Canonical in-group ordering: pinned first, then `order` asc, newest-leaning. */
export function compareNotes(a: Note, b: Note): number {
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
  if (a.order !== b.order) return a.order - b.order
  return b.updatedAt - a.updatedAt
}

export function liveNotes(snap: Snapshot): Note[] {
  return snap.notes.filter((n) => n.archivedAt === null)
}

export function archivedNotes(snap: Snapshot): Note[] {
  return snap.notes
    .filter((n) => n.archivedAt !== null)
    .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0))
}

export function notesForGroup(snap: Snapshot, groupId: string): Note[] {
  return liveNotes(snap)
    .filter((n) => n.groupId === groupId)
    .sort(compareNotes)
}

/** "All notes" mode — every non-empty group as a section, in group order. */
export function allSections(snap: Snapshot): { group: Group; notes: Note[] }[] {
  const live = liveNotes(snap)
  return sortedGroups(snap)
    .map((group) => ({
      group,
      notes: live.filter((n) => n.groupId === group.id).sort(compareNotes),
    }))
    .filter((s) => s.notes.length > 0)
}

/** Notes captured on a given host (roadmap: per-site notes). */
export function notesForSite(snap: Snapshot, host: string): Note[] {
  return liveNotes(snap)
    .filter((n) => hostOf(n.sourceUrl) === host)
    .sort(compareNotes)
}

export function noteCountByGroup(snap: Snapshot): Map<string, number> {
  const counts = new Map<string, number>()
  for (const n of liveNotes(snap)) counts.set(n.groupId, (counts.get(n.groupId) ?? 0) + 1)
  return counts
}

export function activeGroupCount(snap: Snapshot): number {
  return notesForGroup(snap, snap.settings.activeGroupId).length
}

export function displayTitle(note: Note): string {
  return deriveTitle(note.title, note.body)
}

/** Notes that have a future reminder (roadmap). */
export function upcomingReminders(snap: Snapshot, ref = Date.now()): Note[] {
  return snap.notes
    .filter((n) => n.archivedAt === null && n.remindAt != null && n.remindAt > ref)
    .sort((a, b) => (a.remindAt ?? 0) - (b.remindAt ?? 0))
}
