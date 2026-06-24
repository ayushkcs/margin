import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { JSX } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { AUTOSAVE_MS, MAX_ATTACHMENT_BYTES, SAVED_INDICATOR_MS } from '@shared/constants'
import { groupById, sortedGroups } from '@shared/selectors'
import { store } from '@shared/store'
import type { Note, Snapshot } from '@shared/types'
import { debounce, formatBytes, prettyUrl } from '@shared/util'
import { refreshLivePreview } from '@/ui/codemirror/livePreview'
import { ExternalSync, markdownEditorExtensions } from '@/ui/codemirror/setup'
import { useAutoFocus } from '@/ui/hooks'
import { ColorDots, IconButton, Kbd } from './bits'
import { Icon } from './icons'

/** The minimal surface the editor needs from whatever hosts it (new tab / popup). */
export interface EditorHost {
  close(): void
  toast(input: { message: string; kind?: 'info' | 'danger' | 'warn' }): void
  undoToast(message: string, onUndo: () => void): void
}

type SaveStatus = 'idle' | 'saving' | 'saved'

const toLocalInput = (ts: number): string => {
  const d = new Date(ts - new Date(ts).getTimezoneOffset() * 60000)
  return d.toISOString().slice(0, 16)
}
const fromLocalInput = (s: string): number | null => {
  const t = new Date(s).getTime()
  return Number.isFinite(t) ? t : null
}

export function NoteEditor({
  note,
  snap,
  host,
}: {
  note: Note
  snap: Snapshot
  host: EditorHost
}): JSX.Element {
  const [title, setTitle] = useState(note.title)
  const [bodyLen, setBodyLen] = useState(note.body.length)
  const [status, setStatus] = useState<SaveStatus>('idle')
  const [popover, setPopover] = useState<'color' | 'reminder' | null>(null)
  const [attTick, setAttTick] = useState(0)

  const dirtyRef = useRef(false)
  const titleRef = useRef(note.title)
  const bodyRef = useRef(note.body)
  const viewRef = useRef<EditorView | null>(null)
  const mountRef = useRef<HTMLDivElement | null>(null)
  const savedTimer = useRef<number | undefined>(undefined)
  // Live refs so the editor's long-lived callbacks always see current values.
  const hostRef = useRef(host)
  hostRef.current = host
  const noteIdRef = useRef(note.id)
  noteIdRef.current = note.id
  const titleInputRef = useAutoFocus<HTMLInputElement>(!note.body && !note.title)

  // Debounced autosave. Captures the target id at schedule time and reads the
  // latest title/body from refs at flush time, so it stays correct across note
  // switches and never clobbers the other field (updateNote merges patches).
  const save = useMemo(
    () =>
      debounce<[string]>((id) => {
        store.updateNote(id, { title: titleRef.current, body: bodyRef.current })
        // The editor instance is reused across note switches; only touch this
        // editor's save indicator if we're still showing the note we just saved.
        if (noteIdRef.current !== id) return
        dirtyRef.current = false
        setStatus('saved')
        window.clearTimeout(savedTimer.current)
        savedTimer.current = window.setTimeout(() => setStatus((s) => (s === 'saved' ? 'idle' : s)), SAVED_INDICATOR_MS)
      }, AUTOSAVE_MS),
    [],
  )
  useEffect(
    () => () => {
      save.flush()
      window.clearTimeout(savedTimer.current)
    },
    [save],
  )

  const scheduleSave = () => {
    dirtyRef.current = true
    setStatus('saving')
    save(noteIdRef.current)
  }

  const onTitle = (e: Event) => {
    const value = (e.target as HTMLInputElement).value
    setTitle(value)
    titleRef.current = value
    scheduleSave()
  }

  const onBodyChange = (body: string) => {
    bodyRef.current = body
    setBodyLen(body.length)
    scheduleSave()
  }

  const onPasteImage = (event: ClipboardEvent, view: EditorView): boolean => {
    const file = Array.from(event.clipboardData?.items ?? [])
      .find((it) => it.type.startsWith('image/'))
      ?.getAsFile()
    if (!file) return false
    event.preventDefault()
    if (file.size > MAX_ATTACHMENT_BYTES) {
      hostRef.current.toast({ message: `Image too large (max ${formatBytes(MAX_ATTACHMENT_BYTES)}).`, kind: 'warn' })
      return true
    }
    const targetId = noteIdRef.current
    void (async () => {
      try {
        const dataUrl = await fileToDataUrl(file)
        const dims = await imageDims(dataUrl).catch(() => undefined)
        const att = await store.addAttachment(targetId, file.type, dataUrl, dims)
        // If the editor moved to another note (or closed) while we were reading
        // the file, reclaim the attachment — it was recorded on the note but its
        // markdown reference never got inserted, so it would leak otherwise.
        if (viewRef.current !== view || noteIdRef.current !== targetId) {
          void store.removeAttachment(targetId, att.id)
          return
        }
        const at = view.state.selection.main.head
        const insert = `\n![pasted image](attachment://${att.id})\n`
        view.dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length } })
        hostRef.current.toast({ message: 'Image attached', kind: 'info' })
      } catch {
        hostRef.current.toast({ message: 'Could not attach image — storage may be full.', kind: 'warn' })
      }
    })()
    return true
  }

  // Reset local state when switching notes; flush any pending save first so the
  // prior edits land on the right note (the debounce captured its id).
  useEffect(() => {
    save.flush()
    setTitle(note.title)
    titleRef.current = note.title
    bodyRef.current = note.body
    setBodyLen(note.body.length)
    dirtyRef.current = false
    setPopover(null)
    setStatus('idle')
    window.clearTimeout(savedTimer.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id])

  // Create the CodeMirror editor per note. Recreated on note switch so the doc,
  // history and live-preview state all start clean.
  useEffect(() => {
    const parent = mountRef.current
    if (!parent) return
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: note.body,
        extensions: markdownEditorExtensions({
          resolveAttachment: (id) => store.getCachedAttachment(id)?.dataUrl,
          onChange: onBodyChange,
          onPasteImage,
          placeholder: 'Start typing… Markdown supported. Paste an image to attach it.',
        }),
      }),
    })
    viewRef.current = view
    return () => {
      view.destroy()
      viewRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id])

  // Cursor-safe reconciliation: adopt external edits (other tabs, sync, reminder
  // clears, checkbox toggles elsewhere) only when we aren't mid-edit here.
  useEffect(() => {
    if (dirtyRef.current) return
    if (note.title !== titleRef.current) {
      setTitle(note.title)
      titleRef.current = note.title
    }
    const view = viewRef.current
    if (view) {
      const cur = view.state.doc.toString()
      const next = note.body
      if (cur !== next) {
        // Replace only the changed region (keep the common prefix/suffix) so
        // CodeMirror maps the caret/selection through the edit instead of
        // snapping it to the document start.
        const max = Math.min(cur.length, next.length)
        let pre = 0
        while (pre < max && cur.charCodeAt(pre) === next.charCodeAt(pre)) pre++
        let suf = 0
        while (suf < max - pre && cur.charCodeAt(cur.length - 1 - suf) === next.charCodeAt(next.length - 1 - suf)) suf++
        view.dispatch({
          changes: { from: pre, to: cur.length - suf, insert: next.slice(pre, next.length - suf) },
          annotations: ExternalSync.of(true),
        })
        bodyRef.current = next
        setBodyLen(next.length)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.updatedAt])

  // Load any image attachments, then nudge the editor to re-render them inline.
  const attKey = note.attachments.join(',')
  useEffect(() => {
    if (!note.attachments.length) return
    let cancelled = false
    void store.ensureAttachments(note.attachments).then(() => {
      if (!cancelled) setAttTick((n) => n + 1)
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attKey])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: refreshLivePreview.of(null) })
  }, [attTick])

  const archive = () => {
    store.archiveNote(note.id)
    host.close()
    host.undoToast('Note archived', () => store.restoreNote(note.id))
  }
  const del = () => {
    const deleted = store.deleteNote(note.id)
    host.close()
    if (deleted) host.undoToast('Note deleted', () => store.restoreDeletedNote(deleted))
  }

  const group = groupById(snap, note.groupId)
  const allGroups = sortedGroups(snap)

  return (
    <div class="m-editor">
      <header class="m-editor-head">
        <IconButton icon="back" label="Back to notes" onClick={() => host.close()} />

        <div class="m-editor-headmid">
          <label class="m-visually-hidden" for="m-move-group">
            Move to group
          </label>
          <select
            id="m-move-group"
            class="m-groupselect"
            value={note.groupId}
            onChange={(e) => store.moveNoteToGroup(note.id, (e.target as HTMLSelectElement).value)}
          >
            {allGroups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <span class={`m-saved m-saved-${status}`} aria-live="polite">
            {status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved' : ''}
          </span>
        </div>

        <div class="m-editor-tools">
          <IconButton
            icon="pin"
            label={note.pinned ? 'Unpin' : 'Pin'}
            active={note.pinned}
            onClick={() => store.togglePin(note.id)}
          />
          <div class="m-pop-anchor">
            <IconButton
              icon="palette"
              label="Note colour"
              active={popover === 'color'}
              onClick={() => setPopover((p) => (p === 'color' ? null : 'color'))}
            />
            {popover === 'color' && (
              <div class="m-popover">
                <ColorDots value={note.color} onChange={(c) => store.setNoteColor(note.id, c)} />
              </div>
            )}
          </div>
          <div class="m-pop-anchor">
            <IconButton
              icon="bell"
              label="Set reminder"
              active={popover === 'reminder' || note.remindAt != null}
              onClick={() => setPopover((p) => (p === 'reminder' ? null : 'reminder'))}
            />
            {popover === 'reminder' && (
              <div class="m-popover">
                <label class="m-popover-label">Remind me at</label>
                <input
                  type="datetime-local"
                  class="m-input"
                  value={note.remindAt ? toLocalInput(note.remindAt) : ''}
                  onChange={(e) => {
                    const ts = fromLocalInput((e.target as HTMLInputElement).value)
                    store.setReminder(note.id, ts)
                  }}
                />
                {note.remindAt != null && (
                  <button type="button" class="m-btn m-btn-block is-ghost" onClick={() => store.setReminder(note.id, null)}>
                    Clear reminder
                  </button>
                )}
              </div>
            )}
          </div>
          <IconButton icon="archive" label="Archive note" onClick={archive} />
          <IconButton icon="trash" label="Delete note" danger onClick={del} />
        </div>
      </header>

      <input
        ref={titleInputRef}
        class="m-editor-title"
        placeholder="Title (optional)"
        value={title}
        onInput={onTitle}
      />

      <div class="m-editor-body">
        <div class="m-editor-cm" ref={mountRef} />
      </div>

      <footer class="m-editor-foot">
        <span class="m-foot-left">
          {group && <span class="m-chip">{group.name}</span>}
          {note.sourceUrl && (
            <a class="m-chip m-chip-host" href={note.sourceUrl} target="_blank" rel="noopener noreferrer" title={note.sourceUrl}>
              <Icon name="globe" size={11} />
              {prettyUrl(note.sourceUrl).slice(0, 30)}
            </a>
          )}
        </span>
        <span class="m-foot-right">
          {bodyLen} chars · <Kbd>Esc</Kbd> back
        </span>
      </footer>
    </div>
  )
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader()
    fr.onload = () => resolve(fr.result as string)
    fr.onerror = () => reject(fr.error)
    fr.readAsDataURL(file)
  })
}

function imageDims(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight })
    img.onerror = reject
    img.src = dataUrl
  })
}
