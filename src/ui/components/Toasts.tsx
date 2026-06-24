import type { JSX } from 'preact'
import { useCallback, useRef, useState } from 'preact/hooks'
import { TOAST_MS, UNDO_MS } from '@shared/constants'
import { uid } from '@shared/util'
import { Icon } from './icons'

export interface Toast {
  id: string
  message: string
  kind: 'info' | 'danger' | 'warn'
  actionLabel?: string
  action?: () => void
}

/** Self-contained toast state: info/warn/danger plus an undo affordance. */
export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([])
  const timers = useRef(new Map<string, number>())

  const dismiss = useCallback((id: string) => {
    const t = timers.current.get(id)
    if (t) clearTimeout(t)
    timers.current.delete(id)
    setToasts((ts) => ts.filter((x) => x.id !== id))
  }, [])

  const push = useCallback(
    (t: Omit<Toast, 'id'>, ttl = TOAST_MS) => {
      const id = uid()
      setToasts((ts) => [...ts, { ...t, id }])
      timers.current.set(id, window.setTimeout(() => dismiss(id), ttl))
      return id
    },
    [dismiss],
  )

  const toast = useCallback(
    (input: { message: string; kind?: Toast['kind'] }) => push({ message: input.message, kind: input.kind ?? 'info' }),
    [push],
  )
  const undoToast = useCallback(
    (message: string, onUndo: () => void) =>
      push({ message, kind: 'info', actionLabel: 'Undo', action: onUndo }, UNDO_MS),
    [push],
  )

  return { toasts, toast, undoToast, dismiss }
}

export function Toasts({
  toasts,
  onDismiss,
}: {
  toasts: Toast[]
  onDismiss: (id: string) => void
}): JSX.Element | null {
  if (!toasts.length) return null
  return (
    <div class="m-toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} class={`m-toast m-toast-${t.kind}`}>
          {(t.kind === 'warn' || t.kind === 'danger') && <Icon name="alert" size={15} />}
          <span class="m-toast-msg">{t.message}</span>
          {t.action && t.actionLabel && (
            <button
              type="button"
              class="m-toast-action"
              onClick={() => {
                t.action?.()
                onDismiss(t.id)
              }}
            >
              <Icon name="undo" size={13} />
              {t.actionLabel}
            </button>
          )}
          <button type="button" class="m-toast-close" aria-label="Dismiss" onClick={() => onDismiss(t.id)}>
            <Icon name="close" size={13} />
          </button>
        </div>
      ))}
    </div>
  )
}
