import '@/ui/tokens.css'
import '@/ui/components.css'
import './newtab.css'
import { render } from 'preact'
import type { JSX } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { INBOX_ID } from '@shared/constants'
import { archivedNotes, liveNotes, notesForGroup, sortedGroups } from '@shared/selectors'
import { searchNotes } from '@shared/search'
import { store } from '@shared/store'
import type { Note, Snapshot } from '@shared/types'
import { truncate } from '@shared/util'
import {
  useAutoFocus,
  useFocusTrap,
  useReducedMotion,
  useResolvedTheme,
  useStoreSnapshot,
} from '@/ui/hooks'
import { EmptyState, IconButton } from '@/ui/components/bits'
import { Icon } from '@/ui/components/icons'
import { NoteEditor, type EditorHost } from '@/ui/components/NoteEditor'
import { Toasts, useToasts } from '@/ui/components/Toasts'
import { GroupSection } from './components/GroupSection'
import { CommandPalette } from './components/CommandPalette'

function App(): JSX.Element {
  const snap = useStoreSnapshot()
  const resolved = useResolvedTheme(snap.settings.theme)
  const reduceMotion = useReducedMotion(snap.settings.motion)
  const { toasts, toast, undoToast, dismiss } = useToasts()

  const [editingId, setEditingId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [palette, setPalette] = useState(false)
  const [quickAdd, setQuickAdd] = useState(false)
  const [archiveOpen, setArchiveOpen] = useState(false)

  // Theme + motion on the page root.
  useEffect(() => {
    document.body.classList.add('margin-app')
    document.body.dataset.theme = resolved
    document.body.dataset.motion = reduceMotion ? 'reduce' : 'on'
  }, [resolved, reduceMotion])

  // Honour deep-links from the service worker (quick-capture command, reminder click).
  useEffect(() => {
    const hash = location.hash
    if (/(^|#)capture\b/.test(hash)) setQuickAdd(true)
    const m = /#note=([\w-]+)/.exec(hash)
    if (m) setEditingId(m[1])
    if (hash) history.replaceState(null, '', location.pathname + location.search)
  }, [])

  // Global command palette shortcut (safe here — it's our own page).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPalette(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const host: EditorHost = useMemo(
    () => ({ close: () => setEditingId(null), toast, undoToast }),
    [toast, undoToast],
  )

  const editingNote = editingId ? snap.notes.find((n) => n.id === editingId) ?? null : null
  const groups = sortedGroups(snap)
  const searching = search.trim().length > 0

  const matchedByGroup = useMemo(() => {
    const map = new Map<string, Note[]>()
    if (!searching) return map
    for (const r of searchNotes(liveNotes(snap), search)) {
      const arr = map.get(r.note.groupId) ?? []
      arr.push(r.note)
      map.set(r.note.groupId, arr)
    }
    return map
  }, [snap, search, searching])

  const totalLive = liveNotes(snap).length

  const newNoteIn = (groupId: string) => {
    const n = store.createNote({ groupId })
    setEditingId(n.id)
  }

  return (
    <div class="nt-shell">
      <Header
        snap={snap}
        resolved={resolved}
        search={search}
        onSearch={setSearch}
        onNewNote={() => newNoteIn(snap.settings.activeGroupId || INBOX_ID)}
        onQuickAdd={() => setQuickAdd(true)}
        onPalette={() => setPalette(true)}
        onArchive={() => setArchiveOpen(true)}
      />

      <main class="nt-main">
        {searching ? (
          matchedByGroup.size === 0 ? (
            <EmptyState icon="search" title="No matches" hint={`Nothing matches “${truncate(search, 32)}”.`} />
          ) : (
            groups
              .filter((g) => matchedByGroup.has(g.id))
              .map((g) => (
                <GroupSection
                  key={g.id}
                  group={g}
                  notes={matchedByGroup.get(g.id) ?? []}
                  collapsed={false}
                  cardSize={snap.settings.cardSize}
                  reorderable={false}
                  showAdd={false}
                  onOpenNote={setEditingId}
                  onNewNote={newNoteIn}
                  undoToast={undoToast}
                />
              ))
          )
        ) : totalLive === 0 ? (
          <div class="nt-hero">
            <div class="nt-hero-mark">
              <Icon name="edit" size={30} />
            </div>
            <h2>Your notes live here</h2>
            <p>Capture a thought and it appears on every new tab — organised into groups.</p>
            <button type="button" class="m-btn is-primary" onClick={() => newNoteIn(INBOX_ID)}>
              <Icon name="plus" size={15} /> Create your first note
            </button>
          </div>
        ) : (
          <>
            {groups.map((g) => (
              <GroupSection
                key={g.id}
                group={g}
                notes={notesForGroup(snap, g.id)}
                collapsed={snap.settings.collapsedGroups.includes(g.id)}
                cardSize={snap.settings.cardSize}
                onOpenNote={setEditingId}
                onNewNote={newNoteIn}
                undoToast={undoToast}
              />
            ))}
            <AddGroup />
          </>
        )}
      </main>

      {editingNote && (
        <Modal label="Edit note" onClose={() => setEditingId(null)} variant="editor">
          <NoteEditor note={editingNote} snap={snap} host={host} />
        </Modal>
      )}
      {quickAdd && <QuickAdd onClose={() => setQuickAdd(false)} toast={toast} defaultGroup={snap.settings.activeGroupId} />}
      {archiveOpen && <ArchiveModal snap={snap} onClose={() => setArchiveOpen(false)} onOpenNote={setEditingId} />}
      {palette && (
        <CommandPalette
          snap={snap}
          resolvedTheme={resolved}
          actions={{
            close: () => setPalette(false),
            openNote: setEditingId,
            newNote: () => newNoteIn(snap.settings.activeGroupId || INBOX_ID),
            newGroup: () => document.getElementById('nt-add-group-btn')?.click(),
            quickAdd: () => setQuickAdd(true),
            showArchive: () => setArchiveOpen(true),
          }}
        />
      )}
      <Toasts toasts={toasts} onDismiss={dismiss} />
    </div>
  )
}

/* ------------------------------- header -------------------------------- */

function Header({
  snap,
  resolved,
  search,
  onSearch,
  onNewNote,
  onQuickAdd,
  onPalette,
  onArchive,
}: {
  snap: Snapshot
  resolved: 'light' | 'dark'
  search: string
  onSearch: (q: string) => void
  onNewNote: () => void
  onQuickAdd: () => void
  onPalette: () => void
  onArchive: () => void
}): JSX.Element {
  return (
    <header class="nt-header">
      <div class="nt-topbar">
        <span class="nt-brand">
          <span class="nt-brand-tab" aria-hidden="true" />
          Margin
        </span>
        <div class="nt-actions">
          <button type="button" class="m-btn is-primary nt-newbtn" onClick={onNewNote}>
            <Icon name="plus" size={15} /> New note
          </button>
          <IconButton icon="command" label="Command palette (⌘K)" size={18} onClick={onPalette} />
          <IconButton icon="archive" label="Archive" size={18} onClick={onArchive} />
          <IconButton
            icon={resolved === 'dark' ? 'sun' : 'moon'}
            label="Toggle theme"
            size={18}
            onClick={() => store.setTheme(resolved === 'dark' ? 'light' : 'dark')}
          />
          <IconButton icon="settings" label="Settings" size={18} onClick={() => chrome.runtime.openOptionsPage()} />
        </div>
      </div>

      {snap.settings.showClock && (
        <Masthead noteCount={liveNotes(snap).length} groupCount={sortedGroups(snap).length} />
      )}

      <div class="nt-searchwrap">
        <Icon name="search" size={17} />
        <input
          class="nt-search"
          type="search"
          placeholder="Search all notes…"
          aria-label="Search notes"
          value={search}
          onInput={(e) => onSearch((e.target as HTMLInputElement).value)}
        />
        <button type="button" class="nt-quickadd-btn" onClick={onQuickAdd} title="Quick capture to Inbox">
          <Icon name="edit" size={15} /> Quick capture
        </button>
      </div>
    </header>
  )
}

function Masthead({ noteCount, groupCount }: { noteCount: number; groupCount: number }): JSX.Element {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(id)
  }, [])
  const h = now.getHours()
  const greeting = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
  const meta =
    now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }) +
    ' · ' +
    now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return (
    <div class="nt-masthead">
      <div>
        <h1 class="nt-greeting">
          {greeting}
          <span class="nt-greeting-dot">.</span>
        </h1>
        <p class="nt-meta">{meta}</p>
      </div>
      <div class="nt-stat">
        <div class="nt-stat-item">
          <span class="nt-stat-num">{noteCount}</span>
          <span class="nt-stat-label">{noteCount === 1 ? 'Note' : 'Notes'}</span>
        </div>
        <div class="nt-stat-item">
          <span class="nt-stat-num">{groupCount}</span>
          <span class="nt-stat-label">{groupCount === 1 ? 'Group' : 'Groups'}</span>
        </div>
      </div>
    </div>
  )
}

/* ----------------------------- new group ------------------------------- */

function AddGroup(): JSX.Element {
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const ref = useAutoFocus<HTMLInputElement>(adding)
  // Guard against the Enter-then-unmount-blur double submit: commit() can be
  // invoked twice (keydown + the blur fired when the focused input unmounts),
  // and store.createGroup isn't idempotent.
  const committed = useRef(false)
  const open = () => {
    committed.current = false
    setName('')
    setAdding(true)
  }
  const commit = () => {
    if (committed.current) return
    committed.current = true
    if (name.trim()) store.createGroup(name.trim())
    setName('')
    setAdding(false)
  }
  if (!adding) {
    return (
      <button type="button" id="nt-add-group-btn" class="nt-addgroup" onClick={open}>
        <Icon name="plus" size={15} /> New group
      </button>
    )
  }
  return (
    <div class="nt-addgroup-input">
      <Icon name="folder" size={15} />
      <input
        ref={ref}
        class="m-input"
        placeholder="Group name…"
        value={name}
        aria-label="New group name"
        onInput={(e) => setName((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
          if (e.key === 'Escape') {
            committed.current = true // cancel: suppress the unmount-blur commit
            setAdding(false)
          }
        }}
        onBlur={commit}
      />
    </div>
  )
}

/* ------------------------------- modals -------------------------------- */

function Modal({
  label,
  onClose,
  variant,
  children,
}: {
  label: string
  onClose: () => void
  variant: 'editor' | 'compact'
  children: JSX.Element
}): JSX.Element {
  const trapRef = useFocusTrap<HTMLDivElement>(true)
  return (
    <div class="nt-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={trapRef}
        class={`nt-modal nt-modal-${variant}`}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            onClose()
          }
        }}
      >
        {children}
      </div>
    </div>
  )
}

function QuickAdd({
  onClose,
  toast,
  defaultGroup,
}: {
  onClose: () => void
  toast: (input: { message: string; kind?: 'info' | 'warn' | 'danger' }) => void
  defaultGroup: string
}): JSX.Element {
  const [text, setText] = useState('')
  const ref = useAutoFocus<HTMLTextAreaElement>()
  const trapRef = useFocusTrap<HTMLDivElement>(true)
  const save = () => {
    const body = text.trim()
    if (body) {
      store.createNote({ groupId: defaultGroup || INBOX_ID, body })
      toast({ message: 'Note saved' })
    }
    onClose()
  }
  return (
    <div class="nt-overlay nt-overlay-top" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={trapRef} class="nt-quickcap" role="dialog" aria-modal="true" aria-label="Quick capture">
        <div class="nt-quickcap-head">
          <Icon name="plus" size={15} />
          <span>Quick capture</span>
        </div>
        <textarea
          ref={ref}
          class="nt-quickcap-input"
          placeholder="Jot it down…"
          value={text}
          onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              save()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              onClose()
            }
          }}
        />
        <div class="nt-quickcap-foot">
          <span>
            <kbd class="m-kbd">Enter</kbd> save
          </span>
          <span>
            <kbd class="m-kbd">⇧ Enter</kbd> newline
          </span>
          <span>
            <kbd class="m-kbd">Esc</kbd> cancel
          </span>
        </div>
      </div>
    </div>
  )
}

function ArchiveModal({
  snap,
  onClose,
  onOpenNote,
}: {
  snap: Snapshot
  onClose: () => void
  onOpenNote: (id: string) => void
}): JSX.Element {
  const archived = archivedNotes(snap)
  return (
    <Modal label="Archive" onClose={onClose} variant="compact">
      <div class="nt-archive">
        <header class="nt-archive-head">
          <Icon name="archive" size={16} />
          <h2>Archive</h2>
          <span class="nt-section-count">{archived.length}</span>
          <IconButton icon="close" label="Close" size={16} onClick={onClose} />
        </header>
        <div class="nt-archive-list m-scroll">
          {archived.length === 0 ? (
            <EmptyState icon="archive" title="Archive is empty" hint="Archived notes stay recoverable here." />
          ) : (
            archived.map((n) => (
              <div key={n.id} class="nt-archive-row">
                <button type="button" class="nt-archive-open" onClick={() => onOpenNote(n.id)}>
                  <span class="nt-archive-title">{n.title.trim() || truncate(n.body, 60) || 'Untitled'}</span>
                  <span class="nt-archive-when">archived {n.archivedAt ? new Date(n.archivedAt).toLocaleDateString() : ''}</span>
                </button>
                <IconButton icon="restore" label="Restore" size={15} onClick={() => store.restoreNote(n.id)} />
                <IconButton icon="trash" label="Delete permanently" size={15} danger onClick={() => store.deleteNote(n.id)} />
              </div>
            ))
          )}
        </div>
      </div>
    </Modal>
  )
}

store.init().then(() => {
  const el = document.getElementById('app')
  if (el) render(<App />, el)
})
