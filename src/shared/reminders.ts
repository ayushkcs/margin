import { browser } from './browser'
import { REMINDER_ALARM_PREFIX, reminderAlarmName } from './constants'
import type { Note } from './types'

/**
 * Reminders (roadmap): reconcile chrome.alarms against notes' `remindAt`. Runs
 * in the service worker on install/startup and whenever notes change, so alarms
 * always reflect the current state without the UI having to message the worker.
 */
export async function reconcileReminders(notes: Note[]): Promise<void> {
  const now = Date.now()
  const existing = await browser.alarms.getAll()
  const wanted = new Set<string>()

  for (const n of notes) {
    if (n.archivedAt === null && n.remindAt != null) {
      const name = reminderAlarmName(n.id)
      wanted.add(name)
      const match = existing.find((a) => a.name === name)
      if (!match) {
        // A past-due `when` (e.g. a reminder that came due while Chrome was
        // closed, or arrived via sync already overdue) fires almost immediately
        // rather than being silently dropped.
        browser.alarms.create(name, { when: Math.max(n.remindAt, now + 1000) })
      } else if (n.remindAt > now && match.scheduledTime !== n.remindAt) {
        // The reminder was re-timed to a new future time — reschedule it
        // (create() overwrites an alarm of the same name). Overdue reminders
        // already have a pending alarm that fires imminently, so leave those.
        browser.alarms.create(name, { when: n.remindAt })
      }
    }
  }

  for (const a of existing) {
    if (a.name.startsWith(REMINDER_ALARM_PREFIX) && !wanted.has(a.name)) {
      void browser.alarms.clear(a.name)
    }
  }
}

export function noteIdFromAlarm(name: string): string | null {
  return name.startsWith(REMINDER_ALARM_PREFIX) ? name.slice(REMINDER_ALARM_PREFIX.length) : null
}
