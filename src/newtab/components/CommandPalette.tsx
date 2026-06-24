import type { JSX } from 'preact'
import { useMemo, useState } from 'preact/hooks'
import { displayTitle, liveNotes, sortedGroups } from '@shared/selectors'
import { fuzzyFilter, fuzzyScore, positionsToRanges } from '@shared/search'
import { store } from '@shared/store'
import type { Snapshot } from '@shared/types'
import { useAutoFocus, useFocusTrap } from '@/ui/hooks'
import { Highlight } from '@/ui/components/bits'
import { Icon, type IconName } from '@/ui/components/icons'

interface Command {
  id: string
  label: string
  hint?: string
  icon: IconName
  run: () => void
}

export interface PaletteActions {
  close: () => void
  openNote: (id: string) => void
  newNote: () => void
  newGroup: () => void
  quickAdd: () => void
  showArchive: () => void
}

/** ⌘K / Ctrl-K palette: jump to any note or run an action. */
export function CommandPalette({
  snap,
  resolvedTheme,
  actions,
}: {
  snap: Snapshot
  resolvedTheme: 'light' | 'dark'
  actions: PaletteActions
}): JSX.Element {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useAutoFocus<HTMLInputElement>()
  const trapRef = useFocusTrap<HTMLDivElement>(true)

  const commands = useMemo<Command[]>(() => {
    const cmds: Command[] = [
      { id: 'new', label: 'New note', icon: 'plus', hint: 'active group', run: actions.newNote },
      { id: 'capture', label: 'Quick capture', icon: 'edit', run: actions.quickAdd },
      { id: 'group', label: 'New group', icon: 'folder', run: actions.newGroup },
      { id: 'archive', label: 'Open archive', icon: 'archive', run: actions.showArchive },
      { id: 'settings', label: 'Open settings', icon: 'settings', run: () => chrome.runtime.openOptionsPage() },
      {
        id: 'theme',
        label: 'Toggle light / dark theme',
        icon: resolvedTheme === 'dark' ? 'sun' : 'moon',
        run: () => store.setTheme(resolvedTheme === 'dark' ? 'light' : 'dark'),
      },
    ]
    for (const g of sortedGroups(snap)) {
      cmds.push({
        id: `goto-${g.id}`,
        label: `Go to: ${g.name}`,
        icon: g.system ? 'inbox' : 'folder',
        run: () => {
          store.setActiveGroup(g.id)
          document.getElementById(`group-${g.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        },
      })
    }
    return cmds
  }, [snap, resolvedTheme, actions])

  const filteredCommands = fuzzyFilter(commands, query, (c) => c.label)
  const noteMatches = useMemo(() => {
    if (!query.trim()) return []
    return liveNotes(snap)
      .map((n) => ({ note: n, title: displayTitle(n), hit: fuzzyScore(query, displayTitle(n)) }))
      .filter((r) => r.hit !== null)
      .sort((a, b) => (b.hit?.score ?? 0) - (a.hit?.score ?? 0))
      .slice(0, 8)
  }, [snap, query])

  type Row =
    | { kind: 'command'; cmd: Command }
    | { kind: 'note'; noteId: string; title: string; ranges: Array<[number, number]> }
  const rows: Row[] = [
    ...filteredCommands.map((cmd) => ({ kind: 'command' as const, cmd })),
    ...noteMatches.map((m) => ({
      kind: 'note' as const,
      noteId: m.note.id,
      title: m.title,
      ranges: m.hit ? positionsToRanges(m.hit.positions) : [],
    })),
  ]
  const clamped = Math.min(active, Math.max(0, rows.length - 1))

  const execute = (row: Row) => {
    actions.close()
    if (row.kind === 'command') row.cmd.run()
    else actions.openNote(row.noteId)
  }

  return (
    <div
      class="nt-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) actions.close()
      }}
    >
      <div ref={trapRef} class="nt-palette" role="dialog" aria-label="Command palette" aria-modal="true">
        <div class="nt-palette-input">
          <Icon name="command" size={16} />
          <input
            ref={inputRef}
            placeholder="Jump to a note or run a command…"
            value={query}
            aria-label="Command palette"
            onInput={(e) => {
              setQuery((e.target as HTMLInputElement).value)
              setActive(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setActive((a) => Math.min(a + 1, rows.length - 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setActive((a) => Math.max(a - 1, 0))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                if (rows[clamped]) execute(rows[clamped])
              } else if (e.key === 'Escape') {
                e.preventDefault()
                actions.close()
              }
            }}
          />
        </div>
        <div class="nt-palette-list m-scroll" role="listbox">
          {rows.length === 0 && <div class="nt-palette-empty">No matches</div>}
          {rows.map((row, i) => (
            <button
              type="button"
              role="option"
              aria-selected={i === clamped}
              key={row.kind === 'note' ? `n-${row.noteId}` : `c-${row.cmd.id}`}
              class={`nt-palette-row ${i === clamped ? 'is-active' : ''}`}
              onMouseEnter={() => setActive(i)}
              onClick={() => execute(row)}
            >
              <Icon name={row.kind === 'command' ? row.cmd.icon : 'edit'} size={15} />
              <span class="nt-palette-label">
                {row.kind === 'command' ? row.cmd.label : <Highlight text={row.title} ranges={row.ranges} />}
              </span>
              {row.kind === 'command' && row.cmd.hint && <span class="nt-palette-hint">{row.cmd.hint}</span>}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
