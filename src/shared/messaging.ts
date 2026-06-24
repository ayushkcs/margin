import { browser } from './browser'
import type { Message } from './types'

/**
 * Typed message bus over chrome.runtime. Sends are best-effort — a missing
 * receiver (no content script on the page, or a torn-down context) resolves to
 * `undefined` instead of throwing, so callers never need try/catch.
 */

export type MessageHandler = (
  msg: Message,
  sender: chrome.runtime.MessageSender,
) => unknown | Promise<unknown>

/** content/popup/options → service worker (or any listener). */
export async function sendToRuntime<R = unknown>(msg: Message): Promise<R | undefined> {
  try {
    return (await browser.runtime.sendMessage(msg)) as R
  } catch {
    return undefined
  }
}

/** service worker → a specific tab's content script. */
export async function sendToTab<R = unknown>(tabId: number, msg: Message): Promise<R | undefined> {
  try {
    return (await browser.tabs.sendMessage(tabId, msg)) as R
  } catch {
    return undefined
  }
}

/** service worker → the focused tab. */
export async function sendToActiveTab(msg: Message): Promise<void> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
  if (tab?.id != null) await sendToTab(tab.id, msg)
}

/** service worker → every tab that has our content script (best-effort). */
export async function broadcastToTabs(msg: Message): Promise<void> {
  const tabs = await browser.tabs.query({})
  await Promise.all(
    tabs.map((tab) => (tab.id != null ? sendToTab(tab.id, msg) : Promise.resolve())),
  )
}

/** Register a handler. Return value (sync or async) becomes the reply. */
export function onMessage(handler: MessageHandler): () => void {
  const listener = (
    msg: unknown,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void,
  ): boolean => {
    const result = handler(msg as Message, sender)
    if (result instanceof Promise) {
      result.then(sendResponse, () => sendResponse(undefined))
      return true // keep the channel open for the async reply
    }
    if (result !== undefined) sendResponse(result)
    return false
  }
  browser.runtime.onMessage.addListener(listener)
  return () => browser.runtime.onMessage.removeListener(listener)
}
