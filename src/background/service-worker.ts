import { browser } from '@shared/browser'
import { COMMAND, CONTEXT_MENU_SAVE_SELECTION, INBOX_ID, KEY } from '@shared/constants'
import { onMessage } from '@shared/messaging'
import { runMigrations } from '@shared/migrations'
import { reconcileReminders, noteIdFromAlarm } from '@shared/reminders'
import { Repository } from '@shared/repository'
import { displayTitle } from '@shared/selectors'
import { localBackend } from '@shared/storage'
import { store } from '@shared/store'
import { syncManager } from '@shared/sync'
import type { Message, SyncReply } from '@shared/types'
import { debounce, truncate } from '@shared/util'

/**
 * Margin service worker — owns schema migrations, the global commands, the
 * "Save selection to Margin" context menu, reminders, and the optional
 * encrypted-sync orchestration (spec §7). Notes are surfaced on the New Tab
 * page; the worker just feeds and deep-links into it.
 */
const repo = new Repository(localBackend)
const NEWTAB_PATH = 'src/newtab/newtab.html'

let readyPromise: Promise<void> | null = null
function ensureSetup(): Promise<void> {
  if (!readyPromise) readyPromise = setup()
  return readyPromise
}
async function setup(): Promise<void> {
  await runMigrations(repo)
  await store.init()
  await reconcileReminders(store.getSnapshot().notes)
  await syncManager.init()
}
void ensureSetup()

function openDashboard(hash = ''): void {
  void browser.tabs.create({ url: browser.runtime.getURL(NEWTAB_PATH + hash) })
}

/* ------------------------------ lifecycle ------------------------------ */

browser.runtime.onInstalled.addListener(() => {
  void ensureSetup()
  browser.contextMenus.removeAll(() => {
    browser.contextMenus.create({
      id: CONTEXT_MENU_SAVE_SELECTION,
      title: 'Save selection to Margin',
      contexts: ['selection'],
    })
  })
})

browser.runtime.onStartup?.addListener(() => void ensureSetup())

/* ------------------------------- commands ------------------------------ */

browser.commands.onCommand.addListener((command) => {
  if (command === COMMAND.quickCapture) openDashboard('#capture')
  else if (command === COMMAND.openNotes) openDashboard()
})

/* ----------------------------- context menu ---------------------------- */

browser.contextMenus.onClicked.addListener(async (info) => {
  if (info.menuItemId !== CONTEXT_MENU_SAVE_SELECTION) return
  const text = (info.selectionText ?? '').trim()
  if (!text) return
  await ensureSetup()
  store.createNote({ groupId: INBOX_ID, body: text, sourceUrl: info.pageUrl ?? null })
  showNotification('Saved to Margin', truncate(text, 80), 'margin-saved')
})

/* ------------------------------- messages ------------------------------ */

onMessage(async (msg: Message): Promise<unknown> => {
  switch (msg.type) {
    case 'sync-status':
      await ensureSetup()
      return { ok: true, enabled: syncManager.unlocked } satisfies SyncReply

    case 'sync-enable':
      await ensureSetup()
      try {
        await syncManager.enable(msg.passphrase)
        markSyncEnabled(true)
        return { ok: true, enabled: true } satisfies SyncReply
      } catch (e) {
        return { ok: false, error: errMessage(e) } satisfies SyncReply
      }

    case 'sync-unlock': {
      await ensureSetup()
      const ok = await syncManager.unlock(msg.passphrase)
      if (ok) markSyncEnabled(true)
      return { ok, error: ok ? undefined : syncManager.status().lastError ?? 'Unlock failed' } satisfies SyncReply
    }

    case 'sync-disable':
      await ensureSetup()
      await syncManager.disable(msg.wipe)
      markSyncEnabled(false)
      return { ok: true, enabled: false } satisfies SyncReply

    default:
      return undefined
  }
})

function markSyncEnabled(enabled: boolean): void {
  const cur = store.getSnapshot().settings.sync
  store.patchSettings({ sync: { ...cur, enabled, lastSyncAt: enabled ? Date.now() : cur.lastSyncAt } })
}

/* ----------------------- reminders + sync reactions -------------------- */

const reconcile = debounce(() => void reconcileReminders(store.getSnapshot().notes), 400)

browser.storage.onChanged.addListener((changes, area) => {
  const list = Object.entries(changes).map(([key, c]) => ({
    key,
    oldValue: c.oldValue,
    newValue: c.newValue,
  }))
  if (area === 'local') {
    if (list.some((c) => c.key.startsWith(KEY.notePrefix))) reconcile()
    void syncManager.onLocalChange(list)
  } else if (area === 'sync') {
    void syncManager.onSyncChange(list)
  }
})

/* ------------------------------- alarms -------------------------------- */

browser.alarms.onAlarm.addListener(async (alarm) => {
  const noteId = noteIdFromAlarm(alarm.name)
  if (!noteId) return
  await ensureSetup()
  const note = store.getSnapshot().notes.find((n) => n.id === noteId)
  if (!note) return
  showNotification('Margin reminder', displayTitle(note), `margin-remind-${noteId}`)
  // Clear the due time with an AWAITED write so the worker can't suspend before
  // it lands and re-fire the reminder on next startup. storage.onChanged then
  // reconciles the in-memory store.
  await repo.putNote({ ...note, remindAt: null, updatedAt: Date.now() })
})

browser.notifications.onClicked.addListener((id) => {
  if (id.startsWith('margin-remind-')) {
    openDashboard(`#note=${id.slice('margin-remind-'.length)}`)
  } else if (id === 'margin-saved') {
    openDashboard()
  }
  browser.notifications.clear(id)
})

/* ------------------------------- helpers ------------------------------- */

function showNotification(title: string, message: string, id: string): void {
  const iconPath = browser.runtime.getManifest().icons?.['128'] ?? ''
  browser.notifications.create(id, {
    type: 'basic',
    iconUrl: browser.runtime.getURL(iconPath),
    title,
    message,
    priority: 1,
  })
}

function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : 'Something went wrong'
}
