import '@/ui/tokens.css'
import '@/ui/components.css'
import './options.css'
import { render } from 'preact'
import type { ComponentChildren, JSX } from 'preact'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { liveNotes, sortedGroups } from '@shared/selectors'
import { sendToRuntime } from '@shared/messaging'
import {
  exportJSON,
  exportMarkdownZip,
  groupToMarkdown,
  importJSON,
  type ImportResult,
} from '@shared/portability'
import { store } from '@shared/store'
import type { CardSize, ImportMode, MotionPref, Snapshot, SyncReply, ThemeMode } from '@shared/types'
import { formatBytes } from '@shared/util'
import { useResolvedTheme, useStoreSnapshot } from '@/ui/hooks'
import { Icon } from '@/ui/components/icons'

function download(content: Blob | string, filename: string, type = 'application/json'): void {
  const blob = typeof content === 'string' ? new Blob([content], { type }) : content
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}
const stamp = () => new Date().toISOString().slice(0, 10)

function App(): JSX.Element {
  const snap = useStoreSnapshot()
  const resolved = useResolvedTheme(snap.settings.theme)

  useEffect(() => {
    document.body.classList.add('margin-app')
    document.body.dataset.theme = resolved
    document.body.dataset.motion = snap.settings.motion === 'off' ? 'reduce' : snap.settings.motion
  }, [resolved, snap.settings.motion])

  return (
    <div class="mo-page">
      <header class="mo-header">
        <span class="mo-brand">
          <span class="mo-brand-tab" aria-hidden="true" />
          Margin
        </span>
        <h1>Settings</h1>
        <p class="mo-privacy">
          Local-first &amp; offline — no analytics, no network requests. Your notes never leave this
          device except via the exports below.
        </p>
      </header>

      <Appearance snap={snap} />
      <Shortcuts />
      <DataSection snap={snap} />
      <SyncSection />
      <DangerZone />
      <Footer snap={snap} />
    </div>
  )
}

/* ----------------------------- primitives ------------------------------ */

function Card({ title, desc, children }: { title: string; desc?: string; children: ComponentChildren }): JSX.Element {
  return (
    <section class="mo-card">
      <div class="mo-card-head">
        <h2>{title}</h2>
        {desc && <p>{desc}</p>}
      </div>
      <div class="mo-card-body">{children}</div>
    </section>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ComponentChildren }): JSX.Element {
  return (
    <div class="mo-row">
      <div class="mo-row-label">
        <span>{label}</span>
        {hint && <small>{hint}</small>}
      </div>
      <div class="mo-row-control">{children}</div>
    </div>
  )
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (v: T) => void
}): JSX.Element {
  return (
    <div class="mo-segmented" role="group">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          class={`mo-seg ${value === o.value ? 'is-active' : ''}`}
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }): JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      class={`mo-toggle ${checked ? 'is-on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span class="mo-toggle-knob" />
    </button>
  )
}

/* ------------------------------ sections ------------------------------- */

function Appearance({ snap }: { snap: Snapshot }): JSX.Element {
  const s = snap.settings
  return (
    <Card title="Appearance">
      <Row label="Theme">
        <Segmented<ThemeMode>
          value={s.theme}
          options={[
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
            { value: 'auto', label: 'Auto' },
          ]}
          onChange={(v) => store.setTheme(v)}
        />
      </Row>
      <Row label="Motion" hint="Reduce animations">
        <Segmented<MotionPref>
          value={s.motion}
          options={[
            { value: 'system', label: 'System' },
            { value: 'on', label: 'Full' },
            { value: 'off', label: 'Reduced' },
          ]}
          onChange={(v) => store.patchSettings({ motion: v })}
        />
      </Row>
      <Row label="Card size" hint="New-tab grid density">
        <Segmented<CardSize>
          value={s.cardSize}
          options={[
            { value: 'compact', label: 'Compact' },
            { value: 'cozy', label: 'Cozy' },
            { value: 'comfortable', label: 'Comfortable' },
          ]}
          onChange={(v) => store.patchSettings({ cardSize: v })}
        />
      </Row>
      <Row label="Clock & greeting" hint="Show the time on the new-tab page">
        <Toggle checked={s.showClock} onChange={(v) => store.patchSettings({ showClock: v })} label="Show clock" />
      </Row>
    </Card>
  )
}

function Shortcuts(): JSX.Element {
  const [cmds, setCmds] = useState<chrome.commands.Command[]>([])
  useEffect(() => {
    void chrome.commands.getAll().then(setCmds)
  }, [])
  return (
    <Card title="Keyboard shortcuts" desc="Edit these at chrome://extensions/shortcuts.">
      <div class="mo-shortcuts">
        {cmds
          .filter((c) => c.description)
          .map((c) => (
            <div key={c.name} class="mo-shortcut">
              <span>{c.description}</span>
              <kbd class="m-kbd">{c.shortcut || 'unset'}</kbd>
            </div>
          ))}
      </div>
      <button type="button" class="m-btn" onClick={() => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })}>
        Edit shortcuts
      </button>
    </Card>
  )
}

function DataSection({ snap }: { snap: Snapshot }): JSX.Element {
  const [mode, setMode] = useState<ImportMode>('merge')
  const [status, setStatus] = useState<string>('')
  const [confirmReplace, setConfirmReplace] = useState(false)
  const [groupId, setGroupId] = useState(snap.settings.activeGroupId)
  const groups = sortedGroups(snap)

  const onFile = async (e: Event, replace: boolean) => {
    const input = e.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    setConfirmReplace(false)
    if (!file) return
    try {
      const text = await file.text()
      const r: ImportResult = await importJSON(text, replace ? 'replace' : 'merge')
      setStatus(`Imported ${r.notes} notes, ${r.groups} groups${r.attachments ? `, ${r.attachments} images` : ''}.`)
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Import failed.')
    }
  }

  return (
    <Card title="Your data" desc="A JSON export is your safety net — import restores everything faithfully.">
      <Row label="Export everything" hint="JSON backup">
        <button type="button" class="m-btn" onClick={async () => download(await exportJSON(), `margin-backup-${stamp()}.json`)}>
          <Icon name="download" size={15} /> Export JSON
        </button>
      </Row>

      <Row label="Import" hint="Merge keeps existing notes; Replace wipes first">
        <div class="mo-import">
          <Segmented<ImportMode>
            value={mode}
            options={[
              { value: 'merge', label: 'Merge' },
              { value: 'replace', label: 'Replace' },
            ]}
            onChange={setMode}
          />
          {mode === 'merge' ? (
            <label class="m-btn">
              <Icon name="upload" size={15} /> Choose file
              <input type="file" accept="application/json,.json" hidden onChange={(e) => onFile(e, false)} />
            </label>
          ) : confirmReplace ? (
            <label class="m-btn is-danger">
              Pick file to replace all
              <input type="file" accept="application/json,.json" hidden onChange={(e) => onFile(e, true)} />
            </label>
          ) : (
            <button type="button" class="m-btn is-danger-text" onClick={() => setConfirmReplace(true)}>
              Replace all…
            </button>
          )}
        </div>
      </Row>

      <Row label="Export as Markdown" hint="All groups, as .md files in a zip">
        <button
          type="button"
          class="m-btn"
          onClick={async () => download(await exportMarkdownZip(store.getSnapshot()), `margin-markdown-${stamp()}.zip`, 'application/zip')}
        >
          <Icon name="download" size={15} /> Export .zip
        </button>
      </Row>

      <Row label="Export one group">
        <div class="mo-import">
          <select class="m-input mo-select" value={groupId} onChange={(e) => setGroupId((e.target as HTMLSelectElement).value)}>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            class="m-btn"
            onClick={() => {
              const g = groups.find((x) => x.id === groupId)
              download(groupToMarkdown(store.getSnapshot(), groupId), `${(g?.name ?? 'notes').replace(/[^\w-]+/g, '_')}.md`, 'text/markdown')
            }}
          >
            <Icon name="download" size={15} /> .md
          </button>
        </div>
      </Row>

      {status && <p class="mo-status">{status}</p>}
    </Card>
  )
}

function SyncSection(): JSX.Element {
  const [enabled, setEnabled] = useState(false)
  const [passphrase, setPassphrase] = useState('')
  const [wipe, setWipe] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const refresh = () => sendToRuntime<SyncReply>({ type: 'sync-status' }).then((r) => setEnabled(!!r?.enabled))
  useEffect(() => {
    void refresh()
  }, [])

  const run = async (msg: Parameters<typeof sendToRuntime>[0]) => {
    setBusy(true)
    setError('')
    const r = await sendToRuntime<SyncReply>(msg)
    setBusy(false)
    if (r && !r.ok) setError(r.error ?? 'Failed')
    else {
      setPassphrase('')
      await refresh()
    }
  }

  return (
    <Card
      title="Encrypted sync"
      desc="Experimental. End-to-end encrypted sync across your own devices via your browser's storage sync. Your passphrase never leaves this device — only ciphertext is synced."
    >
      {enabled ? (
        <>
          <p class="mo-sync-on">
            <Icon name="lock" size={15} /> Sync is on for this browser session.
          </p>
          <label class="mo-check">
            <input type="checkbox" checked={wipe} onChange={(e) => setWipe((e.target as HTMLInputElement).checked)} />
            Also clear data already synced
          </label>
          <button type="button" class="m-btn is-danger-text" disabled={busy} onClick={() => run({ type: 'sync-disable', wipe })}>
            Turn off sync
          </button>
        </>
      ) : (
        <>
          <input
            type="password"
            class="m-input"
            placeholder="Sync passphrase (min 8 characters)"
            value={passphrase}
            onInput={(e) => setPassphrase((e.target as HTMLInputElement).value)}
          />
          <div class="mo-import">
            <button
              type="button"
              class="m-btn is-primary"
              disabled={busy || passphrase.length < 8}
              onClick={() => run({ type: 'sync-enable', passphrase })}
            >
              <Icon name="cloud" size={15} /> Enable on this device
            </button>
            <button
              type="button"
              class="m-btn"
              disabled={busy || passphrase.length < 8}
              onClick={() => run({ type: 'sync-unlock', passphrase })}
            >
              Unlock existing
            </button>
          </div>
          {error && <p class="mo-status is-error">{error}</p>}
        </>
      )}
    </Card>
  )
}

function DangerZone(): JSX.Element {
  const [confirming, setConfirming] = useState(false)
  const [done, setDone] = useState(false)
  return (
    <Card title="Danger zone">
      {done ? (
        <p class="mo-status">All Margin data was deleted.</p>
      ) : confirming ? (
        <div class="mo-import">
          <button
            type="button"
            class="m-btn is-danger"
            onClick={async () => {
              await store.resetAll()
              setConfirming(false)
              setDone(true)
            }}
          >
            <Icon name="trash" size={15} /> Yes, delete everything
          </button>
          <button type="button" class="m-btn is-ghost" onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </div>
      ) : (
        <Row label="Delete all data" hint="Removes every note, group, and setting. Cannot be undone.">
          <button type="button" class="m-btn is-danger-text" onClick={() => setConfirming(true)}>
            Delete all Margin data
          </button>
        </Row>
      )}
    </Card>
  )
}

function Footer({ snap }: { snap: Snapshot }): JSX.Element {
  const [usage, setUsage] = useState<{ used: number; quota: number } | null>(null)
  useEffect(() => {
    void store.usage().then(setUsage)
  }, [snap.notes.length])
  const version = useMemo(() => chrome.runtime.getManifest().version, [])
  return (
    <footer class="mo-footer">
      <span>Margin v{version}</span>
      <span>{liveNotes(snap).length} notes</span>
      {usage && (
        <span>
          {formatBytes(usage.used)} of {formatBytes(usage.quota)} used
        </span>
      )}
    </footer>
  )
}

store.init().then(() => {
  const el = document.getElementById('app')
  if (el) render(<App />, el)
})
