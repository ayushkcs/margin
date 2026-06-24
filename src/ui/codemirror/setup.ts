import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { Annotation, type Extension } from '@codemirror/state'
import { EditorView, drawSelection, keymap, placeholder } from '@codemirror/view'
import { GFM } from '@lezer/markdown'
import { type AttachmentResolver, markdownLivePreview } from './livePreview'

/** Tags transactions that replace the document from an external source (another
 *  tab / sync) so the change listener doesn't treat them as user edits. */
export const ExternalSync = Annotation.define<boolean>()

const SAFE_LINK = /^(?:https?:|mailto:|tel:)/i

export interface MarkdownEditorOptions {
  /** Resolve `attachment://<id>` → data URL for inline image rendering. */
  resolveAttachment: AttachmentResolver
  /** Called on every *user* document change with the full new body. */
  onChange: (body: string) => void
  /** Handle an image paste; return true if it consumed the event. */
  onPasteImage: (event: ClipboardEvent, view: EditorView) => boolean
  placeholder: string
}

/** Structural theme — visual styling (headings, code, etc.) lives in components.css. */
const baseTheme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'transparent', color: 'var(--m-text)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--m-font)',
    fontSize: 'var(--m-fs-md)',
    lineHeight: '1.7',
    overflowY: 'auto',
    padding: '4px var(--m-s4) var(--m-s3)',
  },
  '.cm-content': { caretColor: 'var(--m-accent)', paddingBottom: '40vh' },
  '.cm-line': { padding: '0' },
  '&.cm-editor .cm-cursor': { borderLeftColor: 'var(--m-accent)', borderLeftWidth: '2px' },
  '.cm-selectionBackground': { backgroundColor: 'var(--m-accent-soft)' },
  '&.cm-focused .cm-selectionBackground, ::selection': { backgroundColor: 'var(--m-accent-soft)' },
})

export function markdownEditorExtensions(opts: MarkdownEditorOptions): Extension[] {
  return [
    history(),
    drawSelection(),
    EditorView.lineWrapping,
    keymap.of([...defaultKeymap, ...historyKeymap]),
    markdown({ base: markdownLanguage, extensions: [GFM] }),
    placeholder(opts.placeholder),
    markdownLivePreview(opts.resolveAttachment),
    baseTheme,
    EditorView.contentAttributes.of({ spellcheck: 'true', 'aria-label': 'Note body' }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged && !u.transactions.some((t) => t.annotation(ExternalSync))) {
        opts.onChange(u.state.doc.toString())
      }
    }),
    EditorView.domEventHandlers({
      paste: (event, view) => opts.onPasteImage(event, view),
      // ⌘/Ctrl-click follows a rendered link; a plain click just edits.
      mousedown: (event, _view) => {
        if (!(event.metaKey || event.ctrlKey)) return false
        const target = event.target as HTMLElement | null
        const href = target?.closest<HTMLElement>('.cm-md-link[data-href]')?.getAttribute('data-href')
        if (href && SAFE_LINK.test(href)) {
          window.open(href, '_blank', 'noopener,noreferrer')
          event.preventDefault()
          return true
        }
        return false
      },
    }),
  ]
}
