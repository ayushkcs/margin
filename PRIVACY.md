# Margin — Privacy

Margin is **local-first and offline by design.**

- It collects **no analytics** and no telemetry.
- It makes **no network requests** in normal operation.
- It transmits **no note content** anywhere.

Your notes live in your browser's own `chrome.storage.local`, on your device.
The **only** data that ever leaves your device is what you explicitly choose to
export (JSON or Markdown), or — if you deliberately turn on the optional,
experimental encrypted-sync feature — end-to-end-encrypted ciphertext synced
through your browser's built-in sync storage.

## Permissions, and why each is needed

| Permission | Why |
| --- | --- |
| `storage` | Persist notes, groups, and settings locally (and ciphertext for optional sync). |
| `contextMenus` | The "Save selection to Margin" right-click action. |
| `commands` | The global quick-capture / open-dashboard keyboard shortcuts. |
| `activeTab` | Read the current tab's URL only when you explicitly save a selection via the context menu. |
| `alarms` | Fire note reminders at their due time. |
| `notifications` | Show a notification when a reminder is due. |

Margin requests **no host permissions** and injects **no scripts** into the
pages you browse. It only takes over the New Tab page. It never fetches from or
sends to any remote server — there is no backend.

## Encrypted sync (optional, off by default)

If you enable sync in the options page:

- You choose a passphrase. It is used to derive an AES-GCM key via PBKDF2
  (210,000 iterations, SHA-256) and is **never stored and never transmitted**.
- Each note and group is encrypted **on your device** before being written to
  `chrome.storage.sync`. Margin — and your browser vendor — only ever see
  ciphertext.
- Decryption happens only on a device that has your passphrase. Lose the
  passphrase and the synced data is unrecoverable by design.
- Attachments (pasted images) and device-local settings are **not** synced.

This feature is labelled experimental and is entirely opt-in.

## Your data is yours

Export a full JSON backup at any time from the options page; importing it
faithfully restores everything. You can also export your notes as Markdown
files, or wipe all Margin data from the options page's danger zone.
