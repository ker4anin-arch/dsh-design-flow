import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { makeTools } from '../lib/tools.js'
import { GATES, STAGES } from '../lib/stages.js'
import { readProject, slugify } from '../lib/state.js'

import { picker, exec, references, variants, visualEvidence, finishStatic, legacyProject } from '../support/fixtures.mjs'

const ctx = picker()
const tools = Object.fromEntries(makeTools(ctx).map((t) => [t.name, t]))
const run = (name, args) => tools[name].execute(args, exec)

function workspace() {
  return mkdtempSync(join(tmpdir(), 'design-flow-test-'))
}

function writeEarlyArtifacts(root, slug) {
  const dir = join(root, 'design-flow', slug)
  writeFileSync(join(dir, '00-brief.md'), '# бриф\n')
  writeFileSync(join(dir, '01-audience.md'), '# ца\n')
  writeFileSync(join(dir, '02-flows.md'), '# пути\n')
}

test('nine stages and six gates', () => {
  assert.equal(STAGES.length, 9)
  assert.equal(Object.keys(GATES).length, 7)
  assert.deepEqual(STAGES.map((s) => s.gate), [null, null, null, 'g0-direction', 'g1-skeleton', 'g2-prototype', 'g3-visual', 'g4-wcag', 'g5-handoff'])
})

test('advance is blocked until the gate is approved and artifacts exist', async () => {
  const root = workspace()
  const slug = slugify('Проверка гейтов')
  try {
    await run('design_start', { title: 'Проверка гейтов', root })
    writeEarlyArtifacts(root, slug)
    for (let i = 0; i < 3; i += 1) {
      const r = await run('design_advance', { slug, root })
      assert.equal(r.ok, true, `advance ${i} should pass before the first gate`)
    }
    const blocked = await run('design_advance', { slug, root })
    assert.equal(blocked.ok, false)
    assert.equal(blocked.blocked, 'artifacts', 'references must exist before the gate')
    assert.deepEqual(blocked.missing, ['references/selection.json'])

    const early = await run('design_gate', { slug, gate: 'g0-direction', root })
    assert.equal(early.ok, false, 'gate must refuse without artifacts')

    const refs = join(root, 'design-flow', slug, 'references')
    writeFileSync(join(refs, 'a.md'), '# ref a\n')
    writeFileSync(join(refs, 'b.md'), '# ref b\n')
    references(join(root, 'design-flow', slug))

    const gateBlocked = await run('design_advance', { slug, root })
    assert.equal(gateBlocked.ok, false)
    assert.equal(gateBlocked.blocked, 'gate')

    const approved = await run('design_gate', { slug, gate: 'g0-direction', root })
    assert.equal(approved.ok, true)

    const moved = await run('design_advance', { slug, root })
    assert.equal(moved.ok, true)
    assert.equal(readProject(root, slug).stage, 'skeleton')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('human requests changes and the project stays at the stage', async () => {
  const root = workspace()
  const slug = slugify('Правки')
  try {
    await run('design_start', { title: 'Правки', root })
    writeEarlyArtifacts(root, slug)
    for (let i = 0; i < 3; i += 1) await run('design_advance', { slug, root })
    await assert.rejects(() => run('design_gate', { slug, gate: 'g0-direction', decision: 'changes', root }))
    const dir = join(root, 'design-flow', slug, 'references')
    writeFileSync(join(dir, 'a.md'), 'a')
    writeFileSync(join(dir, 'b.md'), 'b')
    references(join(root, "design-flow", slug))
    const changes = makeTools(picker('Вернуть на правки')).find((t) => t.name === 'design_gate')
    const r = await changes.execute({ slug, gate: 'g0-direction', root }, exec)
    assert.equal(r.ok, true)
    assert.equal(readProject(root, slug).stage, 'references')
    assert.equal(readProject(root, slug).gates['g0-direction'].status, 'changes')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('full pipeline reaches a complete handoff', async () => {
  const root = workspace()
  const slug = slugify('Полный цикл')
  try {
    const started = await run('design_start', { title: 'Полный цикл', screens: 'checkout', root })
    writeEarlyArtifacts(root, slug)
    assert.equal(started.slug, slug)

    for (let i = 0; i < 3; i += 1) await run('design_advance', { slug, root })
    const refs = join(root, 'design-flow', slug, 'references')
    writeFileSync(join(refs, 'a.md'), 'a')
    writeFileSync(join(refs, 'b.md'), 'b')
    references(join(root, 'design-flow', slug))
    assert.equal((await run('design_gate', { slug, gate: 'g0-direction', root })).ok, true)
    await run('design_advance', { slug, root })

    await run('design_scaffold', { slug, screen: 'checkout', kind: 'skeleton', root })
    assert.equal((await run('design_gate', { slug, gate: 'g1-skeleton', root })).ok, true)
    await run('design_advance', { slug, root })

    await run('design_scaffold', { slug, screen: 'checkout', kind: 'prototype', root })
    assert.equal((await run('design_gate', { slug, gate: 'g2-prototype', root })).ok, true)
    await run('design_advance', { slug, root })

    const resolved = await run('design_resolve', { query: 'финтех дашборд', slug, root })
    assert.equal(resolved.ok, true)
    assert.equal(resolved.applied, true)

    const projectDir = join(root, 'design-flow', slug)
    legacyProject(root, slug)
    variants(projectDir)
    await run('design_direction', { slug, root })
    await run('design_scaffold', { slug, screen: 'checkout', kind: 'visual', root })
    await finishStatic(run, { slug, root }, projectDir, 'checkout')
    visualEvidence(projectDir, 'checkout')
    assert.equal((await run('design_gate', { slug, gate: 'g3-visual', root })).ok, true)
    await run('design_advance', { slug, root })

    writeFileSync(join(root, 'design-flow', slug, 'qc', 'report.md'), '# WCAG AA\nКонтраст проверен.\n')
    assert.equal((await run('design_gate', { slug, gate: 'g4-wcag', root })).ok, true)
    await run('design_advance', { slug, root })

    const handoff = await run('design_handoff', { slug, root })
    assert.equal(handoff.ok, true)
    assert.deepEqual(handoff.files.sort(), ['HANDOFF.md', 'QA-CHECKLIST.md', 'tokens.css', 'tokens.json', 'vuetify-theme.js'])
    assert.equal((await run('design_gate', { slug, gate: 'g5-handoff', root })).ok, true)
    const done = await run('design_advance', { slug, root })
    assert.equal(done.ok, true)
    assert.equal(done.status, 'complete')
    assert.equal(readProject(root, slug).status, 'complete')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('gate of another stage is rejected', async () => {
  const root = workspace()
  const slug = slugify('Чужой гейт')
  try {
    await run('design_start', { title: 'Чужой гейт', root })
    await assert.rejects(() => run('design_gate', { slug, gate: 'g1-skeleton', root }))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('doctor reports the vendored skill count and a healthy corpus', async () => {
  const root = workspace()
  try {
    const r = await run('design_doctor', { root })
    assert.equal(r.ok, true)
    assert.equal(r.skills, 20)
    assert.equal(r.stats.products, 194)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a fresh project does not mark stages done prematurely', async () => {
  const root = workspace()
  const slug = slugify('Свежий проект')
  try {
    await run('design_start', { title: 'Свежий проект', root })
    const status = await run('design_status', { slug, root })
    assert.equal(status.stage, 'brief')
    assert.equal(status.stages.filter((s) => s.done).length, 0)
    assert.equal(status.next.kind, 'artifacts')

    const blocked = await run('design_advance', { slug, root })
    assert.equal(blocked.ok, false)
    assert.equal(blocked.blocked, 'artifacts')
    assert.deepEqual(blocked.missing, ['00-brief.md'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
