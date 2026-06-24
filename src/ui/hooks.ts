import { useEffect, useRef, useState } from 'preact/hooks'
import { store as defaultStore, Store } from '@shared/store'
import type { MotionPref, Snapshot, ThemeMode } from '@shared/types'
import {
  ResolvedTheme,
  resolveTheme,
  shouldReduceMotion,
  watchReducedMotion,
  watchSystemTheme,
} from '@shared/theme'

/** Subscribe a component to the reactive store snapshot. */
export function useStoreSnapshot(s: Store = defaultStore): Snapshot {
  const [snap, setSnap] = useState<Snapshot>(() => s.getSnapshot())
  useEffect(() => {
    setSnap(s.getSnapshot()) // catch changes between render and effect
    return s.subscribe(() => setSnap(s.getSnapshot()))
  }, [s])
  return snap
}

/** Resolve theme mode to a concrete light/dark, following the OS for 'auto'. */
export function useResolvedTheme(mode: ThemeMode): ResolvedTheme {
  const [t, setT] = useState<ResolvedTheme>(() => resolveTheme(mode))
  useEffect(() => {
    setT(resolveTheme(mode))
    if (mode === 'auto') return watchSystemTheme(setT)
    return undefined
  }, [mode])
  return t
}

export function useReducedMotion(pref: MotionPref): boolean {
  const [r, setR] = useState<boolean>(() => shouldReduceMotion(pref))
  useEffect(() => {
    setR(shouldReduceMotion(pref))
    if (pref === 'system') return watchReducedMotion(() => setR(shouldReduceMotion(pref)))
    return undefined
  }, [pref])
  return r
}

/** Latest value in a ref, for stable access inside event handlers/effects. */
export function useLatest<T>(value: T): { current: T } {
  const ref = useRef(value)
  ref.current = value
  return ref
}

/** Run a callback when Escape is pressed (capture phase, stops propagation). */
export function useEscape(enabled: boolean, onEscape: () => void): void {
  const cb = useLatest(onEscape)
  useEffect(() => {
    if (!enabled) return
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        e.preventDefault()
        cb.current()
      }
    }
    window.addEventListener('keydown', handler, true)
    return () => window.removeEventListener('keydown', handler, true)
  }, [enabled])
}

/** Auto-focus an element on mount (next frame, so transitions settle). */
export function useAutoFocus<T extends HTMLElement>(active = true) {
  const ref = useRef<T | null>(null)
  useEffect(() => {
    if (!active) return
    const id = requestAnimationFrame(() => ref.current?.focus())
    return () => cancelAnimationFrame(id)
  }, [active])
  return ref
}

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Trap Tab focus within `ref` while `active`, and restore focus to the
 * previously-focused element on teardown (spec a11y: focus trapping + restore).
 */
export function useFocusTrap<T extends HTMLElement>(active: boolean) {
  const ref = useRef<T | null>(null)
  useEffect(() => {
    if (!active || !ref.current) return
    const container = ref.current
    const previouslyFocused = (container.getRootNode() as ShadowRoot | Document)
      .activeElement as HTMLElement | null

    const focusables = () =>
      Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      )

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      const items = focusables()
      if (items.length === 0) return
      const first = items[0]
      const last = items[items.length - 1]
      const root = container.getRootNode() as ShadowRoot | Document
      const current = root.activeElement as HTMLElement | null
      if (e.shiftKey && current === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && current === last) {
        e.preventDefault()
        first.focus()
      }
    }
    container.addEventListener('keydown', onKeyDown)
    return () => {
      container.removeEventListener('keydown', onKeyDown)
      previouslyFocused?.focus?.()
    }
  }, [active])
  return ref
}
