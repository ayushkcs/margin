import '@/ui/tokens.css'
import '@/ui/components.css'
import './popup.css'
import { render } from 'preact'
import type { JSX } from 'preact'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { AUTOSAVE_MS, NOTE_COLORS, SAVED_INDICATOR_MS } from '@shared/constants'
import {
  displayTitle,
  liveNotes,
  noteCountByGroup,
  notesForGroup,
  sortedGroups,
} from '@shared/selectors'
import { searchNotes } from '@shared/search'
import { store } from '@shared/store'
import type { Note, Snapshot } from '@shared/types'
import { debounce, prettyUrl } from '@shared/util'
import { useAutoFocus, useResolvedTheme, useStoreSnapshot } from '@/ui/hooks'
import { EmptyState, Highlight, IconButton, RelativeTime } from '@/ui/components/bits'
import { Icon } from '@/ui/components/icons'

/** Plain-text snippet without pulling the markdown libs into the popup bundle. */
function plainSnippet(body: string): string {
  return body
    .replace(/^\s*(#{1,6}|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[`*_>~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160)
}

function App(): JSX.Element {
  const snap = useStoreSnapshot()
  const resolved = useResolvedTheme(snap.settings.theme)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [query, setQuery] = useState('')

  useEffect(() => {
    document.body.classList.add('margin-app')
    document.body.setAttribute('data-theme', resolved)
    document.body.setAttribute('data-motion', snap.settings.motion)
  }, [resolved, snap.settings.motion])

  const editing = editingId ? snap.notes.find((n) => n.id === editingId) : null
  useEffect(() => {
    if (editingId && !snap.notes.some((n) => n.id === editingId)) setEditingId(null)
  }, [editingId, snap.notes])

  if (editing) {
    return <Editor note={editing} snap={snap} onBack={() => setEditingId(null)} />
  }
  return <ListView snap={snap} query={query} setQuery={setQuery} onOpen={setEditingId} resolved={resolved} />
}

function ListView({
  snap,
  query,
  setQuery,
  onOpen,
  resolved,
}: {
  snap: Snapshot
  query: string
  setQuery: (q: string) => void
  onOpen: (id: string) => void
  resolved: 'light' | 'dark'
}): JSX.Element {
  const groups = sortedGroups(snap)
  const counts = noteCountByGroup(snap)
  const searching = query.trim().length > 0
  const results = searching ? searchNotes(liveNotes(snap), query) : []
  const groupNotes = notesForGroup(snap, snap.settings.activeGroupId)

  return (
    <div class="mp-root">
      <header class="mp-head">
        <span class="mp-brand">
          <span class="mp-brand-tab" aria-hidden="true" />
          Margin
        </span>
        <div class="mp-head-actions">
          <IconButton
            icon={resolved === 'dark' ? 'sun' : 'moon'}
            label="Toggle theme"
            size={16}
            onClick={() => store.setTheme(resolved === 'dark' ? 'light' : 'dark')}
          />
          <IconButton icon="settings" label="Open settings" size={16} onClick={() => chrome.runtime.openOptionsPage()} />
        </div>
      </header>

      <div class="mp-groups" role="tablist" aria-label="Groups">
        {groups.map((g) => (
          <button
            key={g.id}
            type="button"
            role="tab"
            aria-selected={g.id === snap.settings.activeGroupId}
            class={`mp-group ${g.id === snap.settings.activeGroupId ? 'is-active' : ''}`}
            onClick={() => store.setActiveGroup(g.id)}
          >
            {g.system ? (
              <Icon name="inbox" size={13} />
            ) : (
              <span class="mp-dot" style={{ background: g.color ? NOTE_COLORS[g.color] : 'var(--m-border-strong)' }} />
            )}
            {g.name}
            {counts.get(g.id) ? <span class="mp-group-count">{counts.get(g.id)}</span> : null}
          </button>
        ))}
      </div>

      <div class="mp-toolrow">
        <div class="mp-search">
          <Icon name="search" size={14} />
          <input
            class="mp-search-input"
            type="search"
            placeholder="Search all notes…"
            aria-label="Search notes"
            value={query}
            onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
          />
        </div>
        <button
          type="button"
          class="mp-new"
          onClick={() => {
            const n = store.createNote()
            onOpen(n.id)
          }}
        >
          <Icon name="plus" size={14} />
          New
        </button>
      </div>

      <div class="mp-list">
        {searching ? (
          results.length ? (
            results.map((r) => (
              <Row key={r.note.id} note={r.note} onOpen={onOpen} title={r.title} ranges={r.titleRanges} snippet={r.snippet} />
            ))
          ) : (
            <EmptyState icon="search" title="No matches" />
          )
        ) : groupNotes.length ? (
          groupNotes.map((n) => <Row key={n.id} note={n} onOpen={onOpen} />)
        ) : (
          <EmptyState icon="edit" title="No notes here" hint="Press + to jot something down." />
        )}
      </div>

      <footer class="mp-foot">
        <span>{liveNotes(snap).length} notes</span>
        <span class="mp-foot-hint">Margin works on every page · ⌘/Ctrl-click the bubble to drag</span>
      </footer>
    </div>
  )
}

function Row({
  note,
  onOpen,
  title,
  ranges,
  snippet,
}: {
  note: Note
  onOpen: (id: string) => void
  title?: string
  ranges?: Array<[number, number]>
  snippet?: string
}): JSX.Element {
  const displayed = title ?? displayTitle(note)
  const text = snippet ?? plainSnippet(note.body)
  return (
    <article
      class={`mp-note ${note.pinned ? 'is-pinned' : ''}`}
      style={note.color ? ({ '--note-accent': NOTE_COLORS[note.color] } as JSX.CSSProperties) : undefined}
      tabIndex={0}
      role="button"
      onClick={() => onOpen(note.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onOpen(note.id)
      }}
    >
      <div class="mp-note-main">
        <div class="mp-note-title">
          {note.pinned && <Icon name="pin" size={12} class="mp-note-pin" />}
          {ranges ? <Highlight text={displayed} ranges={ranges} /> : displayed}
        </div>
        {text && <p class="mp-note-snippet">{text}</p>}
        <div class="mp-note-meta">
          <RelativeTime ts={note.updatedAt} />
        </div>
      </div>
      <div class="mp-note-actions">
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
            store.archiveNote(note.id)
          }}
        />
        <IconButton
          icon="trash"
          label="Delete"
          size={14}
          danger
          onClick={(e) => {
            e.stopPropagation()
            store.deleteNote(note.id)
          }}
        />
      </div>
    </article>
  )
}

function Editor({
  note,
  snap,
  onBack,
}: {
  note: Note
  snap: Snapshot
  onBack: () => void
}): JSX.Element {
  const [draft, setDraft] = useState({ title: note.title, body: note.body })
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved'>('idle')
  const dirty = useMemo(() => ({ current: false }), [])
  const titleRef = useAutoFocus<HTMLInputElement>(!note.title && !note.body)

  const save = useMemo(
    () =>
      debounce<[string, Partial<Note>]>((id, patch) => {
        store.updateNote(id, patch)
        dirty.current = false
        setStatus('saved')
        window.setTimeout(() => setStatus((s) => (s === 'saved' ? 'idle' : s)), SAVED_INDICATOR_MS)
      }, AUTOSAVE_MS),
    [],
  )
  // A Chrome action popup is torn down (not unmounted) when dismissed — clicking
  // away, Esc, tab switch — so Preact's unmount cleanup may never run. Flush the
  // pending autosave on visibility loss / pagehide so the last edits aren't lost.
  useEffect(() => {
    const flush = () => save.flush()
    const onVis = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [save])
  useEffect(() => {
    setDraft({ title: note.title, body: note.body })
    dirty.current = false
  }, [note.id])
  useEffect(() => {
    if (!dirty.current) setDraft({ title: note.title, body: note.body })
  }, [note.updatedAt])

  const schedule = (next: { title: string; body: string }) => {
    dirty.current = true
    setStatus('saving')
    setDraft(next)
    save(note.id, next)
  }

  return (
    <div class="mp-root mp-editor">
      <header class="mp-ed-head">
        <IconButton icon="back" label="Back" onClick={onBack} />
        <select
          class="mp-groupselect"
          aria-label="Move to group"
          value={note.groupId}
          onChange={(e) => store.moveNoteToGroup(note.id, (e.target as HTMLSelectElement).value)}
        >
          {sortedGroups(snap).map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
        <span class={`mp-saved mp-saved-${status}`}>{status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved' : ''}</span>
        <div class="mp-ed-tools">
          <IconButton icon="pin" label={note.pinned ? 'Unpin' : 'Pin'} active={note.pinned} onClick={() => store.togglePin(note.id)} />
          <IconButton
            icon="trash"
            label="Delete"
            danger
            onClick={() => {
              store.deleteNote(note.id)
              onBack()
            }}
          />
        </div>
      </header>
      <input
        ref={titleRef}
        class="mp-ed-title"
        placeholder="Title (optional)"
        value={draft.title}
        onInput={(e) => schedule({ ...draft, title: (e.target as HTMLInputElement).value })}
      />
      <textarea
        class="mp-ed-body"
        placeholder="Start typing… Markdown supported."
        value={draft.body}
        onInput={(e) => schedule({ ...draft, body: (e.target as HTMLTextAreaElement).value })}
      />
      <footer class="mp-ed-foot">
        {note.sourceUrl ? (
          <a class="mp-chip" href={note.sourceUrl} target="_blank" rel="noopener noreferrer">
            <Icon name="globe" size={11} />
            {prettyUrl(note.sourceUrl).slice(0, 32)}
          </a>
        ) : (
          <span />
        )}
        <span>{draft.body.length} chars</span>
      </footer>
    </div>
  )
}

store.init().then(() => {
  const el = document.getElementById('app')
  if (el) render(<App />, el)
})
