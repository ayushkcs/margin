/**
 * Lightweight Markdown helpers for note bodies. Full rendering is now handled
 * live by the CodeMirror editor (see src/ui/codemirror/); these pure helpers
 * power the card grid — a task-list counter and a plain-text flatten for
 * snippets. No Markdown library is pulled into the bundle.
 */

const ATTACHMENT_REF = /attachment:\/\/([a-zA-Z0-9-]+)/g

// A list item checkbox: the bracket must be followed by whitespace or end of
// line (matching how GFM actually renders a task), so `- [ ]nospace` isn't
// miscounted.
const TASK_LINE = /^(\s*(?:[-*+]|\d+\.)\s+)\[([ xX])\](\s.*)?$/
const FENCE = /^\s{0,3}(`{3,}|~{3,})/
const INDENTED_CODE = /^(?: {4,}|\t)/

/**
 * Yield the indices of body lines that render as task checkboxes — skipping
 * fenced and indented code blocks, so a `- [ ]` *inside* a code sample is not
 * counted.
 */
function* taskLineIndices(lines: string[]): Generator<number> {
  let fence: string | null = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fenceMatch = FENCE.exec(line)
    if (fence) {
      if (fenceMatch && line.trim().startsWith(fence)) fence = null
      continue
    }
    if (fenceMatch) {
      fence = fenceMatch[1]
      continue
    }
    if (INDENTED_CODE.test(line)) continue
    if (TASK_LINE.test(line)) yield i
  }
}

/** Count task-list items in a body (in render order). */
export function countTasks(body: string): { total: number; done: number } {
  const lines = body.split('\n')
  let total = 0
  let done = 0
  for (const i of taskLineIndices(lines)) {
    total++
    if ((TASK_LINE.exec(lines[i])?.[2] ?? ' ').toLowerCase() === 'x') done++
  }
  return { total, done }
}

/** Plain-text flatten (used for card previews/snippets where markup is noise). */
export function toPlainText(body: string): string {
  return body
    .replace(ATTACHMENT_REF, '')
    .replace(/[*_`>#~]/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}
