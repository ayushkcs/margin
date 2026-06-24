import {
  AUTOSAVE_MS,
  INBOX_ID,
  KEY,
  ORDER_STEP,
  QUOTA_WARN_FRACTION,
} from './constants'
import { Repository, makeAttachment, makeGroup, makeNote, mergeSettings } from './repository'
import { localBackend } from './storage'
import type { StorageChange } from './storage'
import type {
  Attachment,
  Group,
  Meta,
  Note,
  Settings,
  Snapshot,
} from './types'
import { byteSize, debounce, needsResequence, now, orderForBottom, orderForTop } from './util'

export type Unsubscribe = () => void

export interface Warning {
  kind: 'quota' | 'write-error' | 'info'
  message: string
}

interface CreateNoteInput {
  groupId?: string
  title?: string
  body?: string
  sourceUrl?: string | null
  pinned?: boolean
  color?: Note['color']
  focusAfter?: boolean
}

/**
 * Reactive, in-memory mirror of the per-record store. One instance per context
 * (content script, popup, options, service worker); they all converge through
 * `chrome.storage.onChanged`. Mutations are optimistic — applied in memory and
 * emitted immediately, then persisted — and remote changes are reconciled with
 * record-level last-write-wins (spec §7).
 */
export class Store {
  readonly repo: Repository

  private notesById = new Map<string, Note>()
  private groupsById = new Map<string, Group>()
  private settings: Settings = mergeSettings(undefined)
  private meta: Meta = { schemaVersion: 0 }

  private cache: Snapshot | null = null
  private listeners = new Set<() => void>()
  private warningListeners = new Set<(w: Warning) => void>()
  private unsub?: Unsubscribe

  private attachmentCache = new Map<string, Attachment>()
  private readyPromise: Promise<void> | null = null
  private quotaWarned = false
  /** Serialises all writes to the single `settings` key (see queueSettingsWrite). */
  private settingsWriteChain: Promise<void> = Promise.resolve()

  constructor(repo: Repository = new Repository(localBackend)) {
    this.repo = repo
  }

  /* ----------------------------- lifecycle ---------------------------- */

  /** Idempotent. Loads the snapshot and starts listening for cross-tab changes. */
  init(): Promise<void> {
    if (!this.readyPromise) this.readyPromise = this.doInit()
    return this.readyPromise
  }

  private async doInit(): Promise<void> {
    await this.repo.ensureBootstrap()
    const snap = await this.repo.loadAll()
    this.notesById = new Map(snap.notes.map((n) => [n.id, n]))
    this.groupsById = new Map(snap.groups.map((g) => [g.id, g]))
    this.settings = snap.settings
    this.meta = snap.meta
    this.cache = null
    this.unsub = this.repo.subscribe((changes) => this.onExternalChange(changes))
  }

  dispose(): void {
    this.unsub?.()
    this.unsub = undefined
    this.listeners.clear()
    this.warningListeners.clear()
  }

  /* ---------------------------- subscriptions ------------------------- */

  subscribe(listener: () => void): Unsubscribe {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  onWarning(listener: (w: Warning) => void): Unsubscribe {
    this.warningListeners.add(listener)
    return () => this.warningListeners.delete(listener)
  }

  /** Stable snapshot reference between changes (safe for useSyncExternalStore). */
  getSnapshot(): Snapshot {
    if (!this.cache) {
      this.cache = {
        notes: [...this.notesById.values()],
        groups: [...this.groupsById.values()],
        settings: this.settings,
        meta: this.meta,
      }
    }
    return this.cache
  }

  private emit(): void {
    this.cache = null
    for (const l of this.listeners) l()
  }

  private warn(w: Warning): void {
    for (const l of this.warningListeners) l(w)
  }

  /* ------------------------ external reconciliation ------------------- */

  private onExternalChange(changes: StorageChange[]): void {
    let dirty = false
    for (const ch of changes) {
      if (ch.key.startsWith(KEY.notePrefix)) {
        const id = ch.key.slice(KEY.notePrefix.length)
        if (ch.newValue === undefined) {
          if (this.notesById.delete(id)) dirty = true
        } else {
          const incoming = ch.newValue as Note
          const cur = this.notesById.get(id)
          // Record-level last-write-wins; ignore our own write echoes (equal ts).
          if (!cur || incoming.updatedAt > cur.updatedAt) {
            this.notesById.set(id, incoming)
            dirty = true
          }
        }
      } else if (ch.key.startsWith(KEY.groupPrefix)) {
        const id = ch.key.slice(KEY.groupPrefix.length)
        if (ch.newValue === undefined) {
          if (this.groupsById.delete(id)) dirty = true
        } else {
          const incoming = ch.newValue as Group
          const cur = this.groupsById.get(id)
          if (!cur || incoming.updatedAt > cur.updatedAt) {
            this.groupsById.set(id, incoming)
            dirty = true
          }
        }
      } else if (ch.key === KEY.settings) {
        this.settings = mergeSettings(ch.newValue as Partial<Settings> | undefined)
        dirty = true
      } else if (ch.key === KEY.meta) {
        if (ch.newValue) this.meta = ch.newValue as Meta
        dirty = true
      } else if (ch.key.startsWith(KEY.attachmentPrefix)) {
        const id = ch.key.slice(KEY.attachmentPrefix.length)
        if (ch.newValue === undefined) this.attachmentCache.delete(id)
        else this.attachmentCache.set(id, ch.newValue as Attachment)
      }
    }
    if (dirty) this.emit()
  }

  /* ------------------------------- writes ----------------------------- */

  private async safeWrite(fn: () => Promise<void>): Promise<boolean> {
    try {
      await fn()
      void this.maybeWarnQuota()
      return true
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Storage write failed — your edit may not be saved.'
      this.warn({ kind: 'write-error', message })
      return false
    }
  }

  private async maybeWarnQuota(): Promise<void> {
    if (this.quotaWarned) return
    try {
      const used = await this.repo.bytesInUse()
      if (used / this.repo.quotaBytes >= QUOTA_WARN_FRACTION) {
        this.quotaWarned = true
        this.warn({
          kind: 'quota',
          message:
            'Margin is nearly out of local storage. Export a backup and clear archived notes to keep saving.',
        })
      }
    } catch {
      /* getBytesInUse is best-effort */
    }
  }

  /* ------------------------------- notes ------------------------------ */

  createNote(input: CreateNoteInput = {}): Note {
    const groupId = input.groupId ?? this.settings.activeGroupId ?? INBOX_ID
    const groupExists = this.groupsById.has(groupId)
    const targetGroup = groupExists ? groupId : INBOX_ID
    const orders = this.liveNotes()
      .filter((n) => n.groupId === targetGroup)
      .map((n) => n.order)
    const note = makeNote({
      groupId: targetGroup,
      title: input.title,
      body: input.body,
      sourceUrl: input.sourceUrl ?? null,
      pinned: input.pinned ?? false,
      color: input.color ?? null,
      order: orderForTop(orders),
    })
    this.notesById.set(note.id, note)
    this.emit()
    void this.safeWrite(() => this.repo.putNote(note))
    return note
  }

  updateNote(id: string, patch: Partial<Omit<Note, 'id' | 'createdAt'>>): Note | undefined {
    const cur = this.notesById.get(id)
    if (!cur) return undefined
    const next: Note = { ...cur, ...patch, id: cur.id, createdAt: cur.createdAt, updatedAt: now() }
    this.notesById.set(id, next)
    this.emit()
    void this.safeWrite(() => this.repo.putNote(next))
    return next
  }

  togglePin(id: string): void {
    const n = this.notesById.get(id)
    if (n) this.updateNote(id, { pinned: !n.pinned })
  }

  setNoteColor(id: string, color: Note['color']): void {
    this.updateNote(id, { color })
  }

  moveNoteToGroup(id: string, groupId: string): void {
    if (!this.groupsById.has(groupId)) return
    const orders = this.liveNotes()
      .filter((n) => n.groupId === groupId)
      .map((n) => n.order)
    this.updateNote(id, { groupId, order: orderForTop(orders) })
  }

  archiveNote(id: string): void {
    this.updateNote(id, { archivedAt: now() })
  }

  restoreNote(id: string): void {
    this.updateNote(id, { archivedAt: null })
  }

  /** Hard delete (also removes the note's attachments). Returns it for undo. */
  deleteNote(id: string): Note | undefined {
    const note = this.notesById.get(id)
    if (!note) return undefined
    this.notesById.delete(id)
    this.emit()
    void this.safeWrite(async () => {
      await this.repo.removeNote(id)
      if (note.attachments.length) await this.repo.removeAttachments(note.attachments)
    })
    return note
  }

  /** Re-insert a previously deleted note (undo). */
  restoreDeletedNote(note: Note): void {
    this.notesById.set(note.id, note)
    this.emit()
    void this.safeWrite(() => this.repo.putNote(note))
  }

  setReminder(id: string, remindAt: number | null): void {
    this.updateNote(id, { remindAt })
  }

  /** Move a note between two visible neighbours (drag reorder). */
  reorderNote(id: string, prevId: string | null, nextId: string | null): void {
    const prev = prevId ? this.notesById.get(prevId) : undefined
    const next = nextId ? this.notesById.get(nextId) : undefined
    let order: number
    if (prev && next) order = (prev.order + next.order) / 2
    else if (next) order = next.order - ORDER_STEP
    else if (prev) order = prev.order + ORDER_STEP
    else order = 0
    this.updateNote(id, { order })

    // Lazy resequence if floats collapsed.
    const note = this.notesById.get(id)
    if (note) {
      const groupOrders = this.liveNotes()
        .filter((n) => n.groupId === note.groupId)
        .map((n) => n.order)
        .sort((a, b) => a - b)
      if (needsResequence(groupOrders)) this.resequenceGroup(note.groupId)
    }
  }

  private resequenceGroup(groupId: string): void {
    const inGroup = [...this.notesById.values()]
      .filter((n) => n.groupId === groupId)
      .sort((a, b) => a.order - b.order)
    const updated: Note[] = []
    inGroup.forEach((n, i) => {
      const reordered = { ...n, order: i * ORDER_STEP, updatedAt: now() }
      this.notesById.set(n.id, reordered)
      updated.push(reordered)
    })
    this.emit()
    void this.safeWrite(() => this.repo.putNotes(updated))
  }

  /* ------------------------------ groups ------------------------------ */

  createGroup(name: string, color: Group['color'] = null): Group {
    const orders = [...this.groupsById.values()].filter((g) => !g.system).map((g) => g.order)
    const group = makeGroup({ name: name.trim() || 'New group', color, order: orderForBottom(orders) })
    this.groupsById.set(group.id, group)
    this.settings = mergeSettings({ ...this.settings, activeGroupId: group.id })
    this.emit()
    void this.safeWrite(() => this.repo.putGroup(group))
    this.queueSettingsWrite((fresh) => mergeSettings({ ...fresh, activeGroupId: group.id }))
    return group
  }

  renameGroup(id: string, name: string): void {
    const g = this.groupsById.get(id)
    if (!g || g.system) return
    const next = { ...g, name: name.trim() || g.name, updatedAt: now() }
    this.groupsById.set(id, next)
    this.emit()
    void this.safeWrite(() => this.repo.putGroup(next))
  }

  setGroupColor(id: string, color: Group['color']): void {
    const g = this.groupsById.get(id)
    if (!g) return
    const next = { ...g, color, updatedAt: now() }
    this.groupsById.set(id, next)
    this.emit()
    void this.safeWrite(() => this.repo.putGroup(next))
  }

  reorderGroup(id: string, prevId: string | null, nextId: string | null): void {
    const g = this.groupsById.get(id)
    if (!g || g.system) return
    const prev = prevId ? this.groupsById.get(prevId) : undefined
    const next = nextId ? this.groupsById.get(nextId) : undefined
    let order: number
    if (prev && next) order = (prev.order + next.order) / 2
    else if (next) order = next.order - ORDER_STEP
    else if (prev) order = prev.order + ORDER_STEP
    else order = 0
    const updated = { ...g, order, updatedAt: now() }
    this.groupsById.set(id, updated)
    this.emit()
    void this.safeWrite(() => this.repo.putGroup(updated))
  }

  /**
   * Delete a group. `strategy: 'move'` relocates its notes to Inbox; `'delete'`
   * hard-deletes them. The Inbox itself can never be deleted.
   */
  deleteGroup(id: string, strategy: 'move' | 'delete'): void {
    const g = this.groupsById.get(id)
    if (!g || g.system) return
    const notesInGroup = [...this.notesById.values()].filter((n) => n.groupId === id)

    this.groupsById.delete(id)
    const movedNotes: Note[] = []
    const removedIds: string[] = []
    const removedAttachments: string[] = []

    if (strategy === 'move') {
      const inboxOrders = this.liveNotes()
        .filter((n) => n.groupId === INBOX_ID)
        .map((n) => n.order)
      let base = orderForTop(inboxOrders)
      for (const n of notesInGroup) {
        const moved = { ...n, groupId: INBOX_ID, order: base, updatedAt: now() }
        base -= ORDER_STEP
        this.notesById.set(n.id, moved)
        movedNotes.push(moved)
      }
    } else {
      for (const n of notesInGroup) {
        this.notesById.delete(n.id)
        removedIds.push(n.id)
        removedAttachments.push(...n.attachments)
      }
    }

    const clearedActive = this.settings.activeGroupId === id
    if (clearedActive) {
      this.settings = mergeSettings({ ...this.settings, activeGroupId: INBOX_ID })
    }

    this.emit()
    void this.safeWrite(async () => {
      await this.repo.removeGroup(id)
      if (movedNotes.length) await this.repo.putNotes(movedNotes)
      if (removedIds.length) await this.repo.removeNotes(removedIds)
      if (removedAttachments.length) await this.repo.removeAttachments(removedAttachments)
    })
    // Persist the active-group change (only if it changed) via the serialised
    // settings chain, so an unrelated group delete never clobbers a concurrent
    // settings change from another tab.
    if (clearedActive) this.queueSettingsWrite((fresh) => mergeSettings({ ...fresh, activeGroupId: INBOX_ID }))
  }

  /* ----------------------------- settings ----------------------------- */

  /**
   * Settings live under one key (no per-record LWW). All writes go through this
   * serialised chain so (a) two rapid same-tab writes can't interleave their
   * read-modify-write and clobber each other, and (b) each write re-reads the
   * latest on-disk value, preserving a concurrent change to a *different* field
   * from another tab. It never reassigns `this.settings`, so the optimistic
   * in-memory state set by the caller isn't transiently reverted.
   */
  private queueSettingsWrite(build: (fresh: Settings) => Settings): void {
    this.settingsWriteChain = this.settingsWriteChain
      .catch(() => {})
      .then(() =>
        this.safeWrite(async () => {
          const fresh = await this.repo.getSettings()
          await this.repo.putSettings(build(fresh))
        }).then(() => {}),
      )
  }

  patchSettings(patch: Partial<Settings>): void {
    this.settings = mergeSettings({ ...this.settings, ...patch }) // optimistic UI
    this.emit()
    this.queueSettingsWrite((fresh) => mergeSettings({ ...fresh, ...patch }))
  }

  setActiveGroup(groupId: string): void {
    if (!this.groupsById.has(groupId)) return
    this.patchSettings({ activeGroupId: groupId })
  }

  /** Collapse/expand a group's section on the dashboard (cross-tab safe). */
  toggleGroupCollapsed(groupId: string, collapsed: boolean): void {
    const apply = (arr: string[]): string[] => {
      const set = new Set(arr)
      if (collapsed) set.add(groupId)
      else set.delete(groupId)
      return [...set]
    }
    this.settings = mergeSettings({ ...this.settings, collapsedGroups: apply(this.settings.collapsedGroups) })
    this.emit()
    // Recompute against the freshly-read array so a toggle in another tab isn't dropped.
    this.queueSettingsWrite((fresh) => mergeSettings({ ...fresh, collapsedGroups: apply(fresh.collapsedGroups) }))
  }

  setTheme(theme: Settings['theme']): void {
    this.patchSettings({ theme })
  }

  /* ---------------------------- attachments --------------------------- */

  async addAttachment(noteId: string, mime: string, dataUrl: string, dims?: { width: number; height: number }): Promise<Attachment> {
    const att = makeAttachment({
      noteId,
      mime,
      dataUrl,
      bytes: byteSize(dataUrl),
      width: dims?.width,
      height: dims?.height,
    })
    this.attachmentCache.set(att.id, att)
    const ok = await this.safeWrite(() => this.repo.putAttachment(att))
    if (!ok) {
      // Don't record a reference to an attachment that wasn't persisted
      // (would leave a broken attachment:// link, e.g. on a quota failure).
      this.attachmentCache.delete(att.id)
      throw new Error('Attachment could not be saved — storage may be full.')
    }
    const note = this.notesById.get(noteId)
    if (note) this.updateNote(noteId, { attachments: [...note.attachments, att.id] })
    return att
  }

  /**
   * Remove an attachment and drop its reference from the note. Used to reclaim
   * an attachment that was created but whose markdown link never got inserted
   * (e.g. the editor switched notes mid-paste), so it isn't left orphaned.
   */
  async removeAttachment(noteId: string, attId: string): Promise<void> {
    this.attachmentCache.delete(attId)
    const note = this.notesById.get(noteId)
    if (note && note.attachments.includes(attId)) {
      this.updateNote(noteId, { attachments: note.attachments.filter((a) => a !== attId) })
    }
    await this.safeWrite(() => this.repo.removeAttachments([attId]))
  }

  getCachedAttachment(id: string): Attachment | undefined {
    return this.attachmentCache.get(id)
  }

  async ensureAttachments(ids: string[]): Promise<Map<string, Attachment>> {
    await Promise.all(
      ids
        .filter((id) => !this.attachmentCache.has(id))
        .map(async (id) => {
          const att = await this.repo.getAttachment(id)
          if (att) this.attachmentCache.set(id, att)
        }),
    )
    return this.attachmentCache
  }

  /** Quota usage for the options page footer / guardrail UI. */
  async usage(): Promise<{ used: number; quota: number }> {
    try {
      return { used: await this.repo.bytesInUse(), quota: this.repo.quotaBytes }
    } catch {
      return { used: 0, quota: this.repo.quotaBytes }
    }
  }

  /** Danger zone: wipe all data and reload the in-memory snapshot. */
  async resetAll(): Promise<void> {
    await this.repo.clearAll()
    const snap = await this.repo.loadAll()
    this.notesById = new Map(snap.notes.map((n) => [n.id, n]))
    this.groupsById = new Map(snap.groups.map((g) => [g.id, g]))
    this.settings = snap.settings
    this.attachmentCache.clear()
    this.quotaWarned = false
    this.emit()
  }

  /* ----------------------------- helpers ------------------------------ */

  private liveNotes(): Note[] {
    return [...this.notesById.values()].filter((n) => n.archivedAt === null)
  }

  get settingsSnapshot(): Settings {
    return this.settings
  }
}

/* ------------------------------------------------------------------ *
 *  Shared singleton + a debounced note-body saver for autosave.
 * ------------------------------------------------------------------ */

export const store = new Store()

/**
 * Per-note debounced body saver (spec: ~500ms autosave). The editor calls
 * `saveBody(id, body)` on every keystroke; only the trailing write lands.
 */
export function createAutosaver(target: Store = store) {
  const savers = new Map<string, ReturnType<typeof debounce<[string, Partial<Note>]>>>()
  return {
    save(id: string, patch: Partial<Note>): void {
      let d = savers.get(id)
      if (!d) {
        d = debounce<[string, Partial<Note>]>((nid, p) => target.updateNote(nid, p), AUTOSAVE_MS)
        savers.set(id, d)
      }
      d(id, patch)
    },
    flush(id: string): void {
      savers.get(id)?.flush()
    },
    flushAll(): void {
      for (const d of savers.values()) d.flush()
    },
    pending(id: string): boolean {
      return savers.get(id)?.pending() ?? false
    },
  }
}
