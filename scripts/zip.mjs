// Package the built extension (dist/) into a distributable zip.
// Usage: npm run build && npm run zip
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

async function walk(dir) {
  const out = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await walk(full)))
    else out.push(full)
  }
  return out
}

let files
try {
  files = await walk(dist)
} catch {
  console.error('No dist/ found — run `npm run build` first.')
  process.exit(1)
}

const zip = new JSZip()
for (const f of files) zip.file(relative(dist, f).split('\\').join('/'), await readFile(f))

const name = `margin-${pkg.version}.zip`
await writeFile(name, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
console.log(`Wrote ${name} (${files.length} files)`)
