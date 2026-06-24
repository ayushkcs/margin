# 🗒️ Margin

**Your notes, on every new tab.**

<p align="center"><img src="public/icons/icon-128.png" width="96" alt="Margin icon"></p>

Here is the problem I kept running into. I spend a lot of my work day inside a browser, and every time a thought showed up, a task, a link to read later, something someone said on a call, I would open some separate notes app, jot it down, and then basically never see it again. The note would drift into a pile somewhere and get lost.

One day it reminded me of school. We used to write the important bits in the margins of our notebooks, right next to the actual work, where you could not miss them. That is the whole idea behind Margin. Your notes live on the one page you open all day long, your new tab. Open a tab and yesterday's thought is sitting right there in front of you, grouped into sections and laid out as cards.

It runs fully on your device. No account, no sign in, no analytics, no servers. Nothing leaves your machine unless you export it yourself.



## ✨ Features

**The board**
- Each group is a collapsible section, and each note is a card with its title, a short preview, and small bits of context like the last edit time, checklist progress, a reminder, or the site it came from.
- Drag a card to reorder it inside a section, or drop it onto another section to move it.
- Color dots per group, rename in place, and a delete that asks first (move the notes to Inbox, or remove them along with the group).
- An Inbox you cannot delete catches anything you capture without picking a group.
- Choose the card density you like (Compact, Cozy, Comfortable) and turn the clock and greeting on or off.

**The editor**
- Click a card to open it. The body is Markdown with live preview, so headings, bold, lists, quotes, and code render as you type. There is no preview button to flip back and forth, you just write.
- Checklists are tappable and write straight back into the note. Links collapse to their text and open on Ctrl click or Cmd click.
- Paste an image and it shows up inline, right where your cursor is. Images are kept separately so the note text stays small.
- Pin a note, give it a color, or set a reminder. Autosave runs about twice a second with a small "Saved" marker, so a closed tab or a crash never costs you anything.
- Archive is reversible from the Archive view, and both archive and delete give you a few seconds to undo.

**Capture and Search**
- Quick capture with `Alt+Shift+N` drops a thought straight into your Inbox.
- `Alt+Shift+M` opens the board from anywhere.
- Select text on any page, right click, and "Save selection to Margin" keeps both the text and the link it came from.
- Search runs live across every note as you type.
- A command palette (`Ctrl+K` or `Cmd+K`) jumps to any note or runs any action.
- A small toolbar popup lets you read or edit without opening a full tab.

**Everything stays in sync, on your machine**
- `chrome.storage.local` is the single source of truth, and every open tab plus the popup listen for changes.
- A note you make in one tab shows up in your other open tabs within about a second, and edits use last-write-wins per record so two tabs never stomp on each other.

**Your data, your call**
- Export everything to JSON and import it back with merge or replace. Export to Markdown as a zip with one file per note foldered by group, or a single group as one file.
- Optional end-to-end encrypted sync across your own devices. It uses AES-GCM with a key derived from your passphrase, over `chrome.storage.sync`, and the passphrase never leaves your device. This part is experimental.
- Light, dark, or auto theme, and it respects reduced motion if you have that turned on.

## 📦 Install & Setup

You will need Node and npm. Then clone the repo and run:

```bash
npm install
npm run build
```

That type checks the code and builds it into the `dist/` folder.

Now load it into Chrome:

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the `dist/` folder.
4. Open a new tab.

To go back to your normal new tab page, just disable or remove the extension.

### 🛠️ Development

```bash
npm run dev        # Vite dev server with @crxjs
npm run typecheck  # tsc --noEmit
npm run build      # production build into dist/
npm run zip        # package dist/ into margin-<version>.zip
```

## ⌨️ Keyboard Shortcuts

| Action | Shortcut |
| --- | --- |
| Quick capture a note | `Alt+Shift+N` |
| Open the notes board | `Alt+Shift+M` |
| Command palette | `Ctrl+K` or `Cmd+K` |

## 🧱 Architecture

The new tab page is a Preact app that renders from a small reactive store sitting on top of `chrome.storage.local`. The store talks to storage through a swappable `StorageBackend`, which is the seam that lets a real cloud backend drop in later without rewriting the UI.

The note editor is built on CodeMirror 6, with a custom live preview layer that styles the Markdown in place while keeping the plain Markdown as the actual saved content.

A background service worker handles the keyboard commands, the right click menu, data migrations, reminders, and the optional encrypted sync. A thin WebExtension shim keeps a Firefox or Edge port within reach.

## 🔒 Privacy

Margin is local-first and works offline. No analytics, no network calls, and no note content sent anywhere. 

- It asks for no host permissions and never injects scripts into the pages you browse. 

- It only takes over the new tab page, and it reads selected text only when you use the right click menu yourself. More detail lives in [PRIVACY.md](PRIVACY.md).

## 📄 License

MIT. Do what you like with it.

## 🤝 Contributing

Contributions are welcome! Whether it's a bug fix, feature request, or documentation improvement, feel free to open an issue or submit a pull request.

1. **Fork** this repository.
2. **Create a branch**: `git checkout -b feature/my-awesome-feature`
3. **Commit your changes**: `git commit -m "feat: add my awesome feature"`
4. **Push**: `git push origin feature/my-awesome-feature`
5. **Open a Pull Request** and describe your changes.

Please keep your PRs focused and follow the existing code style.

---

<p align="center">
  Built by <strong><a href="https://ayushk.blog">Ayush</a></strong> ✦ <a href="https://www.linkedin.com/in/ayushkcs/">LinkedIn</a> ✦ <a href="https://x.com/ayushkcs/">X</a> ✦ <a href="mailto:kayush2k02@gmail.com">Email</a>
</p>
