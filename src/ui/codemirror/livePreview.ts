import { syntaxTree } from '@codemirror/language'
import { type Range, StateEffect } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view'

/**
 * Obsidian-style "live preview" for a Markdown CodeMirror buffer. The document
 * stays plain Markdown (so sync / export / checklist parsing are untouched); we
 * only *style* it: headings render large, emphasis renders bold/italic, links
 * collapse to their text, and images / task checkboxes / bullets / rules render
 * as inline widgets.
 *
 * The raw Markdown punctuation (`#`, `**`, `](url)`, `- [ ]`) is revealed only on
 * the line the cursor is on — and only while the editor is focused — so you edit
 * source but read formatted text everywhere else.
 */

export type AttachmentResolver = (id: string) => string | undefined

/** Dispatch this (with no value) to force a decoration rebuild — used when a
 *  lazily-loaded image attachment becomes available. */
export const refreshLivePreview = StateEffect.define<null>()

/* ------------------------------- widgets -------------------------------- */

class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
  ) {
    super()
  }
  eq(other: ImageWidget): boolean {
    return other.src === this.src && other.alt === this.alt
  }
  toDOM(): HTMLElement {
    const img = document.createElement('img')
    img.className = 'cm-md-img'
    img.src = this.src
    img.alt = this.alt
    img.loading = 'lazy'
    return img
  }
}

class ImagePendingWidget extends WidgetType {
  constructor(readonly alt: string) {
    super()
  }
  eq(other: ImagePendingWidget): boolean {
    return other.alt === this.alt
  }
  toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.className = 'cm-md-img-pending'
    span.textContent = this.alt ? `🖼 ${this.alt}` : '🖼 image…'
    return span
  }
}

class TaskWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly markFrom: number,
  ) {
    super()
  }
  eq(other: TaskWidget): boolean {
    return other.checked === this.checked && other.markFrom === this.markFrom
  }
  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.className = 'cm-md-task'
    box.checked = this.checked
    // Flip the single char inside `[ ]` at the source position. preventDefault so
    // the click doesn't move the cursor onto the line (which would reveal raw).
    box.addEventListener('mousedown', (e) => {
      e.preventDefault()
      const at = this.markFrom + 1
      view.dispatch({ changes: { from: at, to: at + 1, insert: this.checked ? ' ' : 'x' } })
    })
    return box
  }
  ignoreEvent(): boolean {
    return true
  }
}

class BulletWidget extends WidgetType {
  eq(): boolean {
    return true
  }
  toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.className = 'cm-md-bullet'
    span.textContent = '•'
    return span
  }
}

class RuleWidget extends WidgetType {
  eq(): boolean {
    return true
  }
  toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.className = 'cm-md-hr'
    return span
  }
}

/* ----------------------------- url helpers ------------------------------ */

const ATTACHMENT = /^attachment:\/\/([a-zA-Z0-9-]+)$/
const SAFE_IMG = /^(?:https?:\/\/|data:image\/)/i
const SAFE_LINK = /^(?:https?:|mailto:|tel:)/i

function resolveImageSrc(raw: string, resolve: AttachmentResolver): string | null | undefined {
  const att = ATTACHMENT.exec(raw)
  if (att) return resolve(att[1]) ?? undefined // undefined ⇒ not loaded yet (pending)
  if (SAFE_IMG.test(raw)) return raw
  return null // unsupported scheme ⇒ leave as raw markdown
}

/* --------------------------- decoration build --------------------------- */

function buildDecorations(
  view: EditorView,
  resolve: AttachmentResolver,
): { all: DecorationSet; atomic: DecorationSet } {
  const { state } = view
  const { doc } = state
  const all: Range<Decoration>[] = []
  const atomic: Range<Decoration>[] = []
  // Reveal raw markup only on the cursor's line, and only while editing.
  const editing = view.hasFocus

  const revealed = (from: number, to: number): boolean => {
    if (!editing) return false
    const lineFrom = doc.lineAt(from).from
    const lineTo = doc.lineAt(to).to
    return state.selection.ranges.some((r) => r.from <= lineTo && r.to >= lineFrom)
  }
  const hide = (from: number, to: number): void => {
    if (from >= to) return
    const d = Decoration.replace({})
    all.push(d.range(from, to))
    atomic.push(d.range(from, to))
  }
  const mark = (from: number, to: number, cls: string): void => {
    if (from < to) all.push(Decoration.mark({ class: cls }).range(from, to))
  }
  const line = (pos: number, cls: string): void => {
    all.push(Decoration.line({ class: cls }).range(doc.lineAt(pos).from))
  }
  const widget = (from: number, to: number, w: WidgetType): void => {
    const d = Decoration.replace({ widget: w })
    all.push(d.range(from, to))
    atomic.push(d.range(from, to))
  }
  const eatTrailingSpace = (pos: number): number => (doc.sliceString(pos, pos + 1) === ' ' ? pos + 1 : pos)

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        const name = node.name
        const nf = node.from
        const nt = node.to

        const heading = /^ATXHeading([1-6])$/.exec(name)
        if (heading) {
          line(nf, `cm-md-h cm-md-h${heading[1]}`)
          return
        }
        if (name === 'SetextHeading1' || name === 'SetextHeading2') {
          line(nf, `cm-md-h cm-md-h${name.endsWith('1') ? '1' : '2'}`)
          return
        }
        if (name === 'HeaderMark') {
          if (revealed(nf, nt)) mark(nf, nt, 'cm-md-mark')
          else hide(nf, eatTrailingSpace(nt))
          return
        }
        if (name === 'StrongEmphasis') return void mark(nf, nt, 'cm-md-strong')
        if (name === 'Emphasis') return void mark(nf, nt, 'cm-md-em')
        if (name === 'Strikethrough') return void mark(nf, nt, 'cm-md-strike')
        if (name === 'InlineCode') return void mark(nf, nt, 'cm-md-code')
        if (name === 'EmphasisMark' || name === 'StrikethroughMark') {
          if (revealed(nf, nt)) mark(nf, nt, 'cm-md-mark')
          else hide(nf, nt)
          return
        }
        if (name === 'CodeMark') {
          const parent = node.node.parent?.name
          if (parent === 'InlineCode') {
            if (revealed(nf, nt)) mark(nf, nt, 'cm-md-mark')
            else hide(nf, nt)
          } else {
            mark(nf, nt, 'cm-md-mark') // fenced-code fence — dim but keep visible
          }
          return
        }
        if (name === 'Blockquote') {
          for (let n = doc.lineAt(nf).number; n <= doc.lineAt(nt).number; n++) {
            line(doc.line(n).from, 'cm-md-quote')
          }
          return
        }
        if (name === 'QuoteMark') {
          if (revealed(nf, nt)) mark(nf, nt, 'cm-md-mark')
          else hide(nf, Math.min(eatTrailingSpace(nt), doc.lineAt(nf).to))
          return
        }
        if (name === 'FencedCode') {
          for (let n = doc.lineAt(nf).number; n <= doc.lineAt(nt).number; n++) {
            line(doc.line(n).from, 'cm-md-fence')
          }
          return
        }
        if (name === 'HorizontalRule') {
          if (!revealed(nf, nt)) widget(nf, nt, new RuleWidget())
          return
        }
        if (name === 'Link') {
          handleLink(node.node, revealed(nf, nt), doc, hide, mark, all)
          return false
        }
        if (name === 'Image') {
          handleImage(node.node, revealed(nf, nt), doc, resolve, widget)
          return false
        }
        if (name === 'ListMark') {
          const text = doc.sliceString(nf, nt)
          if (/\d/.test(text)) return // ordered list — keep the number
          const isTask = node.node.parent?.getChild('Task') != null
          if (revealed(nf, nt)) return
          if (isTask) hide(nf, eatTrailingSpace(nt))
          else widget(nf, nt, new BulletWidget())
          return
        }
        if (name === 'TaskMarker') {
          if (revealed(nf, nt)) return
          const checked = doc.sliceString(nf + 1, nt - 1).toLowerCase().includes('x')
          widget(nf, nt, new TaskWidget(checked, nf))
          return
        }
        return
      },
    })
  }

  return { all: Decoration.set(all, true), atomic: Decoration.set(atomic, true) }
}

function handleLink(
  node: import('@lezer/common').SyntaxNode,
  isRevealed: boolean,
  doc: import('@codemirror/state').Text,
  hide: (from: number, to: number) => void,
  mark: (from: number, to: number, cls: string) => void,
  all: Range<Decoration>[],
): void {
  const marks: { from: number; to: number }[] = []
  let url: { from: number; to: number } | null = null
  for (let c = node.firstChild; c; c = c.nextSibling) {
    if (c.name === 'LinkMark') marks.push({ from: c.from, to: c.to })
    else if (c.name === 'URL') url = { from: c.from, to: c.to }
  }
  // Expect [ text ] ( url ): at least the open `[` and close `]` marks + a URL.
  if (marks.length < 4 || !url) {
    if (url && isRevealed) mark(url.from, url.to, 'cm-md-mark')
    return
  }
  const open = marks[0]
  const close = marks[1]
  if (isRevealed) {
    mark(url.from, url.to, 'cm-md-mark')
    return
  }
  hide(open.from, open.to) // `[`
  if (open.to < close.from) {
    const href = doc.sliceString(url.from, url.to)
    all.push(
      Decoration.mark({
        class: 'cm-md-link',
        attributes: SAFE_LINK.test(href) ? { 'data-href': href, title: `⌘/Ctrl-click → ${href}` } : {},
      }).range(open.to, close.from),
    )
  }
  hide(close.from, node.to) // `](url)`
}

function handleImage(
  node: import('@lezer/common').SyntaxNode,
  isRevealed: boolean,
  doc: import('@codemirror/state').Text,
  resolve: AttachmentResolver,
  widget: (from: number, to: number, w: WidgetType) => void,
): void {
  if (isRevealed) return
  const marks: { from: number; to: number }[] = []
  let url: { from: number; to: number } | null = null
  for (let c = node.firstChild; c; c = c.nextSibling) {
    if (c.name === 'LinkMark') marks.push({ from: c.from, to: c.to })
    else if (c.name === 'URL') url = { from: c.from, to: c.to }
  }
  if (!url || marks.length < 2) return
  const alt = doc.sliceString(marks[0].to, marks[1].from)
  const raw = doc.sliceString(url.from, url.to)
  const src = resolveImageSrc(raw, resolve)
  if (src === null) return // unsupported scheme — show raw markdown
  if (src === undefined) widget(node.from, node.to, new ImagePendingWidget(alt))
  else widget(node.from, node.to, new ImageWidget(src, alt))
}

/* ------------------------------- plugin --------------------------------- */

export function markdownLivePreview(resolve: AttachmentResolver) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet
      atomic: DecorationSet
      constructor(view: EditorView) {
        const built = buildDecorations(view, resolve)
        this.decorations = built.all
        this.atomic = built.atomic
      }
      update(u: ViewUpdate): void {
        if (
          u.docChanged ||
          u.viewportChanged ||
          u.selectionSet ||
          u.focusChanged ||
          u.transactions.some((t) => t.effects.some((e) => e.is(refreshLivePreview)))
        ) {
          const built = buildDecorations(u.view, resolve)
          this.decorations = built.all
          this.atomic = built.atomic
        }
      }
    },
    {
      decorations: (v) => v.decorations,
      provide: (plugin) =>
        EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atomic ?? Decoration.none),
    },
  )
}
