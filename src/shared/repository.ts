import {
  INBOX_ID,
  INBOX_NAME,
  KEY,
  SCHEMA_VERSION,
  attachmentKey,
  groupKey,
  noteKey,
} from './constants'
import type { StorageBackend } from './storage'
import type { Attachment, Group, Meta, Note, Settings, Snapshot } from './types'
import { now, uid } from './util'

/* ----------------------------- factories ------------------------------ */

export function defaultSettings(): Settings {
  return {
    theme: 'auto',
    motion: 'system',
    activeGroupId: INBOX_ID,
    cardSize: 'cozy',
    showClock: true,
    collapsedGroups: [],
    sync: { enabled: false, saltB64: null, lastSyncAt: null },
  }
}

/** Resilient merge so notes survive a settings shape that gains fields later. */
export function mergeSettings(stored: Partial<Settings> | undefined): Settings {
  const d = defaultSettings()
  if (!stored) return d
  return {
    ...d,
    ...stored,
    sync: { ...d.sync, ...stored.sync },
    collapsedGroups: stored.collapsedGroups ?? d.collapsedGroups,
  }
}

export function makeInbox(ts = now()): Group {
  return {
    id: INBOX_ID,
    name: INBOX_NAME,
    color: null,
    order: 0,
    createdAt: ts,
    updatedAt: ts,
    system: true,
  }
}

export function makeGroup(input: Partial<Group> & { name: string }): Group {
  const ts = now()
  return {
    id: input.id ?? uid(),
    name: input.name,
    color: input.color ?? null,
    order: input.order ?? ts,
    createdAt: input.createdAt ?? ts,
    updatedAt: input.updatedAt ?? ts,
    system: input.system ?? false,
  }
}

export function makeNote(input: Partial<Note> & { groupId: string }): Note {
  const ts = now()
  return {
    id: input.id ?? uid(),
    groupId: input.groupId,
    title: input.title ?? '',
    body: input.body ?? '',
    pinned: input.pinned ?? false,
    color: input.color ?? null,
    sourceUrl: input.sourceUrl ?? null,
    order: input.order ?? 0,
    createdAt: input.createdAt ?? ts,
    updatedAt: input.updatedAt ?? ts,
    archivedAt: input.archivedAt ?? null,
    remindAt: input.remindAt ?? null,
    attachments: input.attachments ?? [],
  }
}

export function makeAttachment(
  input: Omit<Attachment, 'id' | 'createdAt'> & Partial<Pick<Attachment, 'id' | 'createdAt'>>,
): Attachment {
  return {
    id: input.id ?? uid(),
    noteId: input.noteId,
    mime: input.mime,
    dataUrl: input.dataUrl,
    bytes: input.bytes,
    width: input.width,
    height: input.height,
    createdAt: input.createdAt ?? now(),
  }
}

/* ----------------------------- repository ------------------------------ */

/**
 * Low-level, per-record persistence. Knows the key scheme; does no merging or
 * change-notification (that's the store's job). Talks only to a StorageBackend,
 * so swapping in a cloud backend later is transparent here.
 */
export class Repository {
  constructor(private backend: StorageBackend) {}

  get backendId(): string {
    return this.backend.id
  }

  /**
   * Read the full materialised snapshot. Attachment payloads are intentionally
   * excluded from the snapshot (they can be large); fetch them on demand with
   * `getAttachment`. This keeps the hot path light as note count grows.
   */
  async loadAll(): Promise<Snapshot> {
    const all = await this.backend.getMany(null)
    const notes: Note[] = []
    const groups: Group[] = []
    let settings: Partial<Settings> | undefined
    let meta: Meta = { schemaVersion: 0 }

    for (const [k, v] of Object.entries(all)) {
      if (k.startsWith(KEY.notePrefix)) notes.push(v as Note)
      else if (k.startsWith(KEY.groupPrefix)) groups.push(v as Group)
      else if (k === KEY.settings) settings = v as Partial<Settings>
      else if (k === KEY.meta) meta = v as Meta
    }

    return { notes, groups, settings: mergeSettings(settings), meta }
  }

  /** Create Inbox / default settings / meta on first run if missing. Idempotent. */
  async ensureBootstrap(): Promise<void> {
    const all = await this.backend.getMany([KEY.meta, KEY.settings, groupKey(INBOX_ID)])
    const writes: Record<string, unknown> = {}
    if (!all[groupKey(INBOX_ID)]) writes[groupKey(INBOX_ID)] = makeInbox()
    if (!all[KEY.settings]) writes[KEY.settings] = defaultSettings()
    if (!all[KEY.meta]) writes[KEY.meta] = { schemaVersion: SCHEMA_VERSION } satisfies Meta
    if (Object.keys(writes).length) await this.backend.set(writes)
  }

  /* notes */
  getNote(id: string): Promise<Note | undefined> {
    return this.backend.get<Note>(noteKey(id))
  }
  async putNote(note: Note): Promise<void> {
    await this.backend.set({ [noteKey(note.id)]: note })
  }
  async putNotes(notes: Note[]): Promise<void> {
    if (!notes.length) return
    await this.backend.set(Object.fromEntries(notes.map((n) => [noteKey(n.id), n])))
  }
  async removeNote(id: string): Promise<void> {
    await this.backend.remove(noteKey(id))
  }
  async removeNotes(ids: string[]): Promise<void> {
    if (!ids.length) return
    await this.backend.remove(ids.map(noteKey))
  }

  /* groups */
  getGroup(id: string): Promise<Group | undefined> {
    return this.backend.get<Group>(groupKey(id))
  }
  async putGroup(group: Group): Promise<void> {
    await this.backend.set({ [groupKey(group.id)]: group })
  }
  async removeGroup(id: string): Promise<void> {
    await this.backend.remove(groupKey(id))
  }

  /* settings + meta */
  async getSettings(): Promise<Settings> {
    return mergeSettings(await this.backend.get<Partial<Settings>>(KEY.settings))
  }
  async putSettings(settings: Settings): Promise<void> {
    await this.backend.set({ [KEY.settings]: settings })
  }
  getMeta(): Promise<Meta | undefined> {
    return this.backend.get<Meta>(KEY.meta)
  }
  async putMeta(meta: Meta): Promise<void> {
    await this.backend.set({ [KEY.meta]: meta })
  }

  /* attachments (roadmap: pasted images) */
  getAttachment(id: string): Promise<Attachment | undefined> {
    return this.backend.get<Attachment>(attachmentKey(id))
  }
  async putAttachment(att: Attachment): Promise<void> {
    await this.backend.set({ [attachmentKey(att.id)]: att })
  }
  async removeAttachments(ids: string[]): Promise<void> {
    if (!ids.length) return
    await this.backend.remove(ids.map(attachmentKey))
  }

  /* maintenance */
  /** Wipe everything and recreate Inbox / default settings / meta. */
  async clearAll(): Promise<void> {
    await this.backend.clear()
    await this.ensureBootstrap()
  }

  bytesInUse(): Promise<number> {
    return this.backend.bytesInUse(null)
  }
  get quotaBytes(): number {
    return this.backend.quotaBytes
  }
  subscribe(listener: Parameters<StorageBackend['subscribe']>[0]): () => void {
    return this.backend.subscribe(listener)
  }
}
