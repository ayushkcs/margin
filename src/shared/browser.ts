/**
 * Thin WebExtension API shim. Chrome/Edge expose `chrome`; Firefox exposes a
 * promise-based `browser`. The MV3 promise APIs are compatible enough that a
 * single alias gets us 95% of the way to a Firefox/Edge port (roadmap), and it
 * keeps every other module from reaching for the global directly.
 */
const globalApi: typeof chrome =
  (globalThis as unknown as { browser?: typeof chrome }).browser ??
  (globalThis as unknown as { chrome: typeof chrome }).chrome

export const browser = globalApi

/** True when the extension runtime is present (guards content-script edge cases). */
export const hasRuntime = (): boolean =>
  typeof browser !== 'undefined' && !!browser?.runtime?.id

/**
 * Contexts where we must NOT mount the widget (spec §8): the Web Store, the
 * browser's own internal pages, view-source, and the built-in PDF viewer.
 * Most of these never run content scripts at all, but a couple (Web Store) can
 * be reached, so we self-guard defensively.
 */
export function isRestrictedUrl(href: string): boolean {
  let u: URL
  try {
    u = new URL(href)
  } catch {
    return true
  }
  const proto = u.protocol
  if (
    proto === 'chrome:' ||
    proto === 'chrome-extension:' ||
    proto === 'edge:' ||
    proto === 'about:' ||
    proto === 'moz-extension:' ||
    proto === 'view-source:' ||
    proto === 'devtools:'
  ) {
    return true
  }
  const host = u.hostname
  if (
    host === 'chromewebstore.google.com' ||
    host === 'chrome.google.com' ||
    host === 'microsoftedge.microsoft.com' ||
    host === 'addons.mozilla.org'
  ) {
    return true
  }
  // The embedded PDF viewer renders application/pdf at a normal URL ending .pdf.
  if (u.pathname.toLowerCase().endsWith('.pdf')) return true
  return false
}

/** Last `chrome.runtime.lastError` as a thrown-safe value (used in callbacks). */
export function lastError(): string | undefined {
  return browser.runtime?.lastError?.message
}
