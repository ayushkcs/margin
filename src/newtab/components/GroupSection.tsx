import type { JSX } from 'preact'
import { useState } from 'preact/hooks'
import { NOTE_COLORS, accentForId } from '@shared/constants'
import { countTasks, toPlainText } from '@shared/markdown'
import { store } from '@shared/store'
import type { CardSize, Group, Note } from '@shared/types'
import { hostOf, truncate } from '@shared/util'
import { reorderNeighbors } from '@/ui/dnd'
import { ColorDots, IconButton, RelativeTime } from '@/ui/components/bits'
import { Icon } from '@/ui/components/icons'

interface SectionProps {
  group: Group
  notes: Note[]
  collapsed: boolean
  cardSize: CardSize
  onOpenNote: (id: string) => void
  onNewNote: (groupId: string) => void
  undoToast: (message: string, onUndo: () => void) => void
  /** Search results aren't reorderable and hide the "new note" affordances. */
  reorderable?: boolean
  showAdd?: boolean
}

export function GroupSection({
  group,
  notes,
  collapsed,
  cardSize,
  onOpenNote,
  onNewNote,
  undoToast,
  reorderable = true,
  showAdd = true,
}: SectionProps): JSX.Element {
  const [menuOpen, setMenuOpen] = useState(false)
  const [dropId, setDropId] = useState<string | null>(null)
  const ids = notes.map((n) => n.id)
  const accent = group.color ? NOTE_COLORS[group.color] : accentForId(group.id)

  const onDrop = (targetId: string, e: DragEvent) => {
    e.preventDefault()
    setDropId(null)
    const draggedId = e.dataTransfer?.getData('text/note')
    const fromGroup = e.dataTransfer?.getData('text/group')
    if (!draggedId) return
    if (fromGroup && fromGroup !== group.id) {
      // Dragged in from another section — move it here, above the target.
      store.moveNoteToGroup(draggedId, group.id)
      return
    }
    const n = reorderNeighbors(ids, draggedId, targetId)
    if (n) store.reorderNote(draggedId, n.prevId, n.nextId)
  }

  return (
    <section class="nt-section" id={`group-${group.id}`} style={{ '--accent': accent } as JSX.CSSProperties}>
      <header class="nt-section-head">
        <button
          type="button"
          class="nt-section-toggle"
          aria-expanded={!collapsed}
          aria-label={collapsed ? `Expand ${group.name}` : `Collapse ${group.name}`}
          onClick={() => store.toggleGroupCollapsed(group.id, !collapsed)}
        >
          <Icon name="chevronDown" size={16} class={collapsed ? 'nt-chev-collapsed' : ''} />
        </button>
        <span class="nt-section-chip" style={{ background: accent }} aria-hidden="true">
          {group.system && <Icon name="inbox" size={11} />}
        </span>
        <h2 class="nt-section-name">{group.name}</h2>
        <span class="nt-section-count">{notes.length}</span>
        <div class="nt-section-actions">
          {showAdd && (
            <IconButton icon="plus" label={`New note in ${group.name}`} size={16} onClick={() => onNewNote(group.id)} />
          )}
          {!group.system && (
            <div class="m-pop-anchor">
              <IconButton icon="more" label={`Manage ${group.name}`} size={16} active={menuOpen} onClick={() => setMenuOpen((m) => !m)} />
              {menuOpen && <GroupMenu group={group} count={notes.length} onClose={() => setMenuOpen(false)} />}
            </div>
          )}
        </div>
      </header>

      {!collapsed && (
        <div
          class={`nt-cards nt-cards-${cardSize}`}
          onDragOver={reorderable ? (e) => e.preventDefault() : undefined}
          onDrop={
            reorderable
              ? (e) => {
                  // A drop on the container (empty group, or the space below the
                  // last card) that wasn't handled by a specific card.
                  e.preventDefault()
                  setDropId(null)
                  const draggedId = e.dataTransfer?.getData('text/note')
                  const fromGroup = e.dataTransfer?.getData('text/group')
                  if (!draggedId) return
                  if (fromGroup && fromGroup !== group.id) {
                    store.moveNoteToGroup(draggedId, group.id)
                  } else {
                    const last = ids[ids.length - 1]
                    if (last && last !== draggedId) store.reorderNote(draggedId, last, null)
                  }
                }
              : undefined
          }
        >
          {notes.map((note) => (
            <NoteCard
              key={note.id}
              note={note}
              accent={accent}
              draggable={reorderable}
              dropActive={dropId === note.id}
              onOpen={() => onOpenNote(note.id)}
              onArchive={() => {
                store.archiveNote(note.id)
                undoToast('Note archived', () => store.restoreNote(note.id))
              }}
              onDelete={() => {
                const deleted = store.deleteNote(note.id)
                if (deleted) undoToast('Note deleted', () => store.restoreDeletedNote(deleted))
              }}
              onDragStart={
                reorderable
                  ? (e) => {
                      e.dataTransfer?.setData('text/note', note.id)
                      e.dataTransfer?.setData('text/group', group.id)
                    }
                  : undefined
              }
              onDragOver={
                reorderable
                  ? (e) => {
                      e.preventDefault()
                      setDropId(note.id)
                    }
                  : undefined
              }
              onDragLeave={reorderable ? () => setDropId((d) => (d === note.id ? null : d)) : undefined}
              onDrop={
                reorderable
                  ? (e) => {
                      e.stopPropagation() // a precise card drop shouldn't also hit the container
                      onDrop(note.id, e)
                    }
                  : undefined
              }
            />
          ))}
          {showAdd && (
            <button type="button" class="nt-card nt-card-add" onClick={() => onNewNote(group.id)}>
              <Icon name="plus" size={20} />
              <span>New note</span>
            </button>
          )}
        </div>
      )}
    </section>
  )
}

function NoteCard({
  note,
  accent,
  draggable,
  dropActive,
  onOpen,
  onArchive,
  onDelete,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
}: {
  note: Note
  accent: string
  draggable: boolean
  dropActive: boolean
  onOpen: () => void
  onArchive: () => void
  onDelete: () => void
  onDragStart?: (e: DragEvent) => void
  onDragOver?: (e: DragEvent) => void
  onDragLeave?: (e: DragEvent) => void
  onDrop?: (e: DragEvent) => void
}): JSX.Element {
  const title = note.title.trim() || firstLine(note.body)
  const snippet = toPlainText(note.body)
  const tasks = countTasks(note.body)
  const host = hostOf(note.sourceUrl)

  return (
    <article
      class={`nt-card ${note.pinned ? 'is-pinned' : ''} ${dropActive ? 'is-droptarget' : ''}`}
      style={{ '--note-accent': note.color ? NOTE_COLORS[note.color] : accent } as JSX.CSSProperties}
      tabIndex={0}
      role="button"
      aria-label={`Open note: ${title || 'Untitled'}`}
      draggable={draggable}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onOpen()
      }}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div class="nt-card-actions">
        <IconButton
          icon="pin"
          label={note.pinned ? 'Unpin' : 'Pin'}
          size={14}
          active={note.pinned}
          onClick={(e) => {
            e.stopPropagation()
            store.togglePin(note.id)
          }}
        />
        <IconButton
          icon="archive"
          label="Archive"
          size={14}
          onClick={(e) => {
            e.stopPropagation()
            onArchive()
          }}
        />
        <IconButton
          icon="trash"
          label="Delete"
          size={14}
          danger
          onClick={(e) => {
            e.stopPropagation()
            onDelete()
          }}
        />
      </div>

      {note.pinned && <Icon name="pin" size={12} class="nt-card-pin" />}
      {title ? <h3 class="nt-card-title">{truncate(title, 80)}</h3> : <h3 class="nt-card-title is-untitled">Untitled</h3>}
      {snippet && <p class="nt-card-body">{truncate(snippet, 280)}</p>}

      <div class="nt-card-meta">
        <RelativeTime ts={note.updatedAt} />
        {tasks.total > 0 && (
          <span class="m-chip">
            <Icon name="check" size={11} />
            {tasks.done}/{tasks.total}
          </span>
        )}
        {note.remindAt != null && (
          <span class={`m-chip ${note.remindAt < Date.now() ? 'is-due' : ''}`}>
            <Icon name="bell" size={11} />
            {note.remindAt < Date.now() ? 'due' : new Date(note.remindAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
          </span>
        )}
        {host && (
          <span class="m-chip m-chip-host" title={note.sourceUrl ?? undefined}>
            <Icon name="globe" size={11} />
            {host}
          </span>
        )}
      </div>
    </article>
  )
}

function GroupMenu({ group, count, onClose }: { group: Group; count: number; onClose: () => void }): JSX.Element {
  const [name, setName] = useState(group.name)
  const [confirming, setConfirming] = useState(false)

  const rename = () => {
    if (name.trim() && name.trim() !== group.name) store.renameGroup(group.id, name.trim())
  }

  if (confirming) {
    return (
      <div class="m-popover" role="menu">
        {count > 0 ? (
          <>
            <p class="m-popover-title">
              Delete “{group.name}”? It has {count} {count === 1 ? 'note' : 'notes'}.
            </p>
            <button type="button" class="m-btn m-btn-block" onClick={() => { store.deleteGroup(group.id, 'move'); onClose() }}>
              Move notes to Inbox & delete
            </button>
            <button type="button" class="m-btn m-btn-block is-danger" onClick={() => { store.deleteGroup(group.id, 'delete'); onClose() }}>
              Delete group & its notes
            </button>
          </>
        ) : (
          <>
            <p class="m-popover-title">Delete “{group.name}”?</p>
            <button type="button" class="m-btn m-btn-block is-danger" onClick={() => { store.deleteGroup(group.id, 'delete'); onClose() }}>
              Delete group
            </button>
          </>
        )}
        <button type="button" class="m-btn m-btn-block is-ghost" onClick={() => setConfirming(false)}>
          Cancel
        </button>
      </div>
    )
  }

  return (
    <div class="m-popover" role="menu">
      <label class="m-popover-label">Name</label>
      <input
        class="m-input"
        value={name}
        aria-label="Group name"
        onInput={(e) => setName((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            rename()
            onClose()
          }
        }}
        onBlur={rename}
      />
      <label class="m-popover-label">Colour</label>
      <ColorDots value={group.color} onChange={(c) => store.setGroupColor(group.id, c)} />
      <button type="button" class="m-btn m-btn-block is-danger-text" onClick={() => setConfirming(true)}>
        <Icon name="trash" size={14} /> Delete group
      </button>
    </div>
  )
}

function firstLine(body: string): string {
  const line = body
    .split('\n')
    .map((l) => l.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|>\s+|\d+\.\s+)/, '').trim())
    .find((l) => l.length > 0)
  return line ?? ''
}
