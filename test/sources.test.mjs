import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { makeTools } from '../lib/tools.js'
import { slugify } from '../lib/state.js'
import { gateRequirements } from '../lib/stages.js'

const ctx = { get: () => null }
const tools = Object.fromEntries(makeTools(ctx).map((t) => [t.name, t]))
const run = (name, args) => tools[name].execute(args, { agent: null, signal: null })

test('design_sources live=no never calls the network', async () => {
  const root = mkdtempSync(join(tmpdir(), 'design-flow-sources-off-'))
  const slug = slugify('Офлайн референсы')
  const original = globalThis.fetch
  globalThis.fetch = async () => {
    throw new Error('network should not be used')
  }
  try {
    await run('design_start', { title: 'Офлайн референсы', root })
    const result = await run('design_sources', { slug, live: 'no', root })
    assert.equal(result.ok, true)
    assert.equal(result.live, null)
    assert.equal(result.catalog.length, 6)
  } finally {
    globalThis.fetch = original
    rmSync(root, { recursive: true, force: true })
  }
})

test('design_sources fetches the six sources by default and caches them', async () => {
  const root = mkdtempSync(join(tmpdir(), 'design-flow-sources-live-'))
  const slug = slugify('Живые референсы')
  const original = globalThis.fetch
  globalThis.fetch = async (url) =>
    new Response(`<html><head><title>${url}</title><meta name="description" content="Снимок"></head><body><h1>Заголовок</h1><a href="/x">Ссылка</a></body></html>`, {
      status: 200,
      headers: { 'content-type': 'text/html' },
    })
  try {
    await run('design_start', { title: 'Живые референсы', root })
    const result = await run('design_sources', { slug, root })
    assert.equal(result.ok, true)
    assert.equal(result.live.results.length, 6)
    assert.ok(result.live.results.every((r) => r.ok), JSON.stringify(result.live.results.filter((r) => !r.ok)))
    assert.ok(result.cached.files.includes('index.json'))
    const dir = join(root, 'design-flow', slug, 'references', 'live')
    assert.ok(existsSync(join(dir, 'index.json')))
    assert.ok(existsSync(join(dir, 'superdesign.json')))
    assert.ok(existsSync(join(dir, 'superdesign.html')))
    const gate = gateRequirements(join(root, 'design-flow', slug), 'g0-direction')
    assert.equal(gate.ok, true, 'live cache must satisfy the references gate')
  } finally {
    globalThis.fetch = original
    rmSync(root, { recursive: true, force: true })
  }
})
