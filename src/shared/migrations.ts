import { SCHEMA_VERSION } from './constants'
import type { Repository } from './repository'

/**
 * Schema migration runner, keyed on `meta.schemaVersion` (spec §4, §9).
 *
 * Each migration upgrades storage from the version below it to `to`. They run
 * in order in the service worker on install/update. There are none yet (v1),
 * but the runner exists from day one so future shape changes are a one-liner:
 *
 *   { to: 2, run: async (repo) => { ...rewrite records... } }
 */
interface Migration {
  to: number
  run: (repo: Repository) => Promise<void>
}

const MIGRATIONS: Migration[] = []

export interface MigrationResult {
  from: number
  to: number
  ran: number[]
}

export async function runMigrations(repo: Repository): Promise<MigrationResult> {
  // Always make sure Inbox / settings / meta exist first.
  await repo.ensureBootstrap()

  const meta = await repo.getMeta()
  let current = meta?.schemaVersion ?? 0
  const from = current
  const ran: number[] = []

  for (const m of [...MIGRATIONS].sort((a, b) => a.to - b.to)) {
    if (m.to > current) {
      await m.run(repo)
      current = m.to
      await repo.putMeta({ schemaVersion: current })
      ran.push(m.to)
    }
  }

  // Close any gap (e.g. fresh install, or a version bump with no data change).
  if (current !== SCHEMA_VERSION) {
    current = SCHEMA_VERSION
    await repo.putMeta({ schemaVersion: current })
  }

  return { from, to: current, ran }
}
