import type { MotionPref, ThemeMode } from './types'

export type ResolvedTheme = 'light' | 'dark'

const darkQuery = (): MediaQueryList | null =>
  typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: dark)') : null

const motionQuery = (): MediaQueryList | null =>
  typeof matchMedia !== 'undefined' ? matchMedia('(prefers-reduced-motion: reduce)') : null

export function systemPrefersDark(): boolean {
  return darkQuery()?.matches ?? false
}

/** 'auto' follows the OS via prefers-color-scheme (spec §5.5). */
export function resolveTheme(mode: ThemeMode): ResolvedTheme {
  if (mode === 'auto') return systemPrefersDark() ? 'dark' : 'light'
  return mode
}

export function watchSystemTheme(cb: (t: ResolvedTheme) => void): () => void {
  const mq = darkQuery()
  if (!mq) return () => {}
  const handler = () => cb(mq.matches ? 'dark' : 'light')
  mq.addEventListener('change', handler)
  return () => mq.removeEventListener('change', handler)
}

/** Whether motion should be reduced, honouring the user's explicit override. */
export function shouldReduceMotion(pref: MotionPref): boolean {
  if (pref === 'on') return false
  if (pref === 'off') return true
  return motionQuery()?.matches ?? false
}

export function watchReducedMotion(cb: (reduce: boolean) => void): () => void {
  const mq = motionQuery()
  if (!mq) return () => {}
  const handler = () => cb(mq.matches)
  mq.addEventListener('change', handler)
  return () => mq.removeEventListener('change', handler)
}
