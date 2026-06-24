import type { ComponentChildren, JSX } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { NOTE_COLORS, type NoteColorKey } from '@shared/constants'
import { formatRelative } from '@shared/util'
import { Icon, type IconName } from './icons'

/** Compact icon button used across the panel chrome. */
export function IconButton({
  icon,
  label,
  onClick,
  active = false,
  danger = false,
  size = 18,
  class: cls = '',
  disabled = false,
}: {
  icon: IconName
  label: string
  onClick?: (e: MouseEvent) => void
  active?: boolean
  danger?: boolean
  size?: number
  class?: string
  disabled?: boolean
}): JSX.Element {
  return (
    <button
      type="button"
      class={`m-iconbtn ${active ? 'is-active' : ''} ${danger ? 'is-danger' : ''} ${cls}`}
      aria-label={label}
      aria-pressed={active ? 'true' : undefined}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} size={size} />
    </button>
  )
}

/** Render `text` with <mark> highlights over the given [start,end) ranges. */
export function Highlight({
  text,
  ranges,
}: {
  text: string
  ranges: Array<[number, number]>
}): JSX.Element {
  if (!ranges.length) return <>{text}</>
  const out: ComponentChildren[] = []
  let cursor = 0
  ranges.forEach(([start, end], i) => {
    if (start > cursor) out.push(text.slice(cursor, start))
    out.push(<mark key={i}>{text.slice(start, end)}</mark>)
    cursor = end
  })
  if (cursor < text.length) out.push(text.slice(cursor))
  return <>{out}</>
}

/** Live-updating relative timestamp. */
export function RelativeTime({ ts }: { ts: number }): JSX.Element {
  const [, force] = useState(0)
  useEffect(() => {
    const id = setInterval(() => force((n) => n + 1), 60_000)
    return () => clearInterval(id)
  }, [])
  return <time title={new Date(ts).toLocaleString()}>{formatRelative(ts)}</time>
}

/** A row of selectable accent swatches (note/group colour). */
export function ColorDots({
  value,
  onChange,
}: {
  value: NoteColorKey | null
  onChange: (c: NoteColorKey | null) => void
}): JSX.Element {
  return (
    <div class="m-colordots" role="group" aria-label="Accent colour">
      <button
        type="button"
        class={`m-colordot is-none ${value === null ? 'is-selected' : ''}`}
        aria-label="No colour"
        aria-pressed={value === null}
        onClick={() => onChange(null)}
      >
        <Icon name="close" size={12} />
      </button>
      {(Object.keys(NOTE_COLORS) as NoteColorKey[]).map((key) => (
        <button
          key={key}
          type="button"
          class={`m-colordot ${value === key ? 'is-selected' : ''}`}
          style={{ '--dot': NOTE_COLORS[key] } as JSX.CSSProperties}
          aria-label={key}
          aria-pressed={value === key}
          onClick={() => onChange(key)}
        />
      ))}
    </div>
  )
}

export function Kbd({ children }: { children: ComponentChildren }): JSX.Element {
  return <kbd class="m-kbd">{children}</kbd>
}

/** Empty-state block with an icon, headline, and optional hint. */
export function EmptyState({
  icon,
  title,
  hint,
}: {
  icon: IconName
  title: string
  hint?: ComponentChildren
}): JSX.Element {
  return (
    <div class="m-empty">
      <div class="m-empty-icon">
        <Icon name={icon} size={26} />
      </div>
      <p class="m-empty-title">{title}</p>
      {hint && <p class="m-empty-hint">{hint}</p>}
    </div>
  )
}
