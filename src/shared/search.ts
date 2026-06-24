import type { Note } from './types'
import { displayTitle } from './selectors'

/**
 * Tiny, dependency-free fuzzy matcher (fzf-flavoured). Returns a score and the
 * matched character positions for highlighting, or null if `query` is not a
 * subsequence of `text`. Higher score = better.
 */
export interface FuzzyHit {
  score: number
  positions: number[]
}

export function fuzzyScore(query: string, text: string): FuzzyHit | null {
  if (!query) return { score: 0, positions: [] }
  const q = query.toLowerCase()
  const t = text.toLowerCase()

  // Fast path: exact substring scores highest, with a big bonus at word starts.
  const idx = t.indexOf(q)
  if (idx !== -1) {
    const atStart = idx === 0 || /[\s\-_/.,:]/.test(t[idx - 1] ?? '')
    const positions = Array.from({ length: q.length }, (_, i) => idx + i)
    return { score: 1000 - idx + (atStart ? 200 : 0) + q.length * 4, positions }
  }

  // Subsequence match with consecutive + boundary bonuses.
  let qi = 0
  let score = 0
  let prevMatch = -2
  const positions: number[] = []
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      const consecutive = ti === prevMatch + 1
      const boundary = ti === 0 || /[\s\-_/.,:]/.test(t[ti - 1] ?? '')
      score += 10 + (consecutive ? 15 : 0) + (boundary ? 10 : 0)
      positions.push(ti)
      prevMatch = ti
      qi++
    }
  }
  if (qi < q.length) return null
  // Prefer shorter haystacks (tighter matches).
  score -= Math.min(text.length, 200) * 0.05
  return { score, positions }
}

/** Collapse sorted match positions into contiguous [start, end) ranges. */
export function positionsToRanges(positions: number[]): Array<[number, number]> {
  const ranges: Array<[number, number]> = []
  for (const p of positions) {
    const last = ranges[ranges.length - 1]
    if (last && p === last[1]) last[1] = p + 1
    else ranges.push([p, p + 1])
  }
  return ranges
}

export interface NoteSearchResult {
  note: Note
  score: number
  title: string
  titleRanges: Array<[number, number]>
  snippet: string
}

const SNIPPET_RADIUS = 48

function buildSnippet(body: string, hit: FuzzyHit | null): string {
  const flat = body.replace(/\s+/g, ' ').trim()
  if (!hit || hit.positions.length === 0) return flat.slice(0, SNIPPET_RADIUS * 2)
  // positions are indexes into the lowercased original body; approximate on flat.
  const first = hit.positions[0]
  const start = Math.max(0, first - SNIPPET_RADIUS)
  const end = Math.min(body.length, first + SNIPPET_RADIUS)
  const slice = body.slice(start, end).replace(/\s+/g, ' ').trim()
  return (start > 0 ? '…' : '') + slice + (end < body.length ? '…' : '')
}

/** Live search across notes by title + body. Empty query returns []. */
export function searchNotes(notes: Note[], query: string): NoteSearchResult[] {
  const q = query.trim()
  if (!q) return []
  const results: NoteSearchResult[] = []
  for (const note of notes) {
    const title = displayTitle(note)
    const titleHit = fuzzyScore(q, title)
    const bodyHit = fuzzyScore(q, note.body)
    if (!titleHit && !bodyHit) continue
    const score =
      (titleHit ? titleHit.score * 1.8 + 80 : 0) +
      (bodyHit ? bodyHit.score : 0) +
      (note.pinned ? 25 : 0)
    results.push({
      note,
      score,
      title,
      titleRanges: titleHit ? positionsToRanges(titleHit.positions) : [],
      snippet: buildSnippet(note.body, bodyHit),
    })
  }
  return results.sort((a, b) => b.score - a.score)
}

/** Generic fuzzy filter used by the command palette. */
export function fuzzyFilter<T>(items: T[], query: string, getText: (item: T) => string): T[] {
  const q = query.trim()
  if (!q) return items
  return items
    .map((item) => ({ item, hit: fuzzyScore(q, getText(item)) }))
    .filter((r): r is { item: T; hit: FuzzyHit } => r.hit !== null)
    .sort((a, b) => b.hit.score - a.hit.score)
    .map((r) => r.item)
}
