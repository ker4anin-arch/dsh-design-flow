import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeTools } from '../lib/tools.js'
import { readProject } from '../lib/state.js'
import { exec, picker, prepareVisual, references, variants, visualEvidence } from '../support/fixtures.mjs'

const runAs = (ctx, execution = exec) => (name, args) => makeTools(ctx).find(t => t.name === name).execute(args, execution)
const run = runAs(picker())

async function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'design-review-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const { slug, path: dir } = await run('design_start', { title: 'Review', screens: 'home', root })
  return { args: { slug, root }, dir }
}

test('the model cannot self-approve; no live user, skipped question, or provider failure leaves the gate pending', async t => {
  const { args, dir } = await fixture(t)
  for (const path of ['00-brief.md', '01-audience.md', '02-flows.md']) {
    writeFileSync(join(dir, path), 'ready')
    await run('design_advance', args)
  }
  references(dir)
  const gate = { ...args, gate: 'g0-direction' }
  let asked = false
  const provider = { get: () => ({ ask: () => { asked = true } }) }
  await assert.rejects(() => runAs(provider)('design_gate', { ...gate, decision: 'approved' }), /unknown parameter decision/)
  assert.equal(asked, false)
  for (const blocked of [
    runAs(provider, { agent: null }), runAs(picker(null)),
    runAs({ get: () => ({ ask: async () => { throw new Error('NO_PROVIDER') } }) }),
  ]) assert.equal((await blocked('design_gate', gate)).status, 'pending')
  assert.equal((await run('design_advance', args)).blocked, 'gate')
  assert.equal(readProject(args.root, args.slug).gates[gate.gate].status, 'pending')
  assert.equal((await run('design_scaffold', { ...args, screen: 'home', kind: 'prototype' })).ok, false)
  assert.equal((await run('design_gate', gate)).status, 'approved')
  appendFileSync(join(dir, 'references/selection.json'), '\n ')
  assert.equal((await run('design_status', args)).gates[gate.gate], 'pending')
  assert.equal((await run('design_advance', args)).blocked, 'gate')
})

test('approval rejects screen-only shortcuts and files changed while a question is open', async t => {
  const { args, dir } = await fixture(t)
  await prepareVisual(run, args.root, args.slug)
  assert.equal((await run('design_scaffold', { ...args, screen: 'home', kind: 'visual' })).ok, false)
  variants(dir)
  assert.equal((await runAs(picker(null))('design_direction', args)).status, 'pending')
  assert.equal((await runAs(picker('Нужны другие варианты'))('design_direction', args)).status, 'changes')
  const racing = runAs({
    get: () => ({
      ask: async ({ questions: [q] }) => {
        appendFileSync(join(dir, 'visual/b.html'), '<p>Variant changed</p>')
        return { answers: [{ id: q.id, selected: ['B'] }] }
      },
    }),
  })
  assert.match((await racing('design_direction', args)).next, /изменились/)
  assert.equal((await runAs(picker('B'))('design_direction', args)).status, 'approved')
  await run('design_palette', { ...args, brand: '#163A30' })
  const visual = { ...args, screen: 'home', kind: 'visual' }
  assert.equal((await run('design_scaffold', visual)).ok, true)
  assert.equal(existsSync(join(dir, 'screens/home/index.html')), false)
  assert.equal((await run('design_gate', { ...args, gate: 'g3-visual' })).status, 'pending')
  visualEvidence(dir, 'home')
  writeFileSync(join(dir, 'visual/mobile.png'), 'not png')
  assert.equal((await run('design_gate', { ...args, gate: 'g3-visual' })).status, 'pending')
  visualEvidence(dir, 'home')
  const html = readFileSync(join(dir, 'screens/home/index.html'), 'utf8')
  await run('design_scaffold', visual)
  assert.equal(readFileSync(join(dir, 'screens/home/index.html'), 'utf8'), html)
  assert.equal((await run('design_gate', { ...args, gate: 'g3-visual' })).status, 'approved')
  appendFileSync(join(dir, 'visual/b.html'), '<p>Different direction revision</p>')
  assert.equal((await run('design_advance', args)).blocked, 'direction')
})

test('visual variants cannot be identical or reuse the same layout in the review brief', async t => {
  const { args, dir } = await fixture(t)
  await prepareVisual(run, args.root, args.slug)
  variants(dir)
  const file = join(dir, 'visual/directions.json')
  const choices = JSON.parse(readFileSync(file, 'utf8'))
  choices[1].layout = choices[0].layout
  writeFileSync(file, JSON.stringify(choices))
  let asked = false
  const blocked = await runAs({ get: () => ({ ask: async () => { asked = true } }) })('design_direction', args)
  assert.equal(blocked.ok, false)
  assert.match(blocked.next, /не только по цвету/)
  assert.equal(asked, false)
})

test('explicit sources cannot be replaced by catalog sources and changed evidence reopens the gate', async t => {
  const root = mkdtempSync(join(tmpdir(), 'design-sources-review-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const { slug, path: dir } = await run('design_start', {
    title: 'Предоставленные ссылки', root,
    referenceUrls: 'https://superdesign.dev/design-systems\nhttps://magicui.design/docs/components/magic-card',
  })
  const args = { slug, root }
  for (const path of ['00-brief.md', '01-audience.md', '02-flows.md']) {
    writeFileSync(join(dir, path), 'ready')
    await run('design_advance', args)
  }
  const listed = await run('design_sources', { ...args, live: 'no' })
  assert.deepEqual(listed.preferred, ['https://superdesign.dev/design-systems', 'https://magicui.design/docs/components/magic-card'])
  references(dir)
  const gate = { ...args, gate: 'g0-direction' }
  assert.match((await run('design_gate', gate)).next, /нет разобранного примера/)
  const refs = references(dir, ['https://superdesign.dev/design-systems/editorial', 'https://magicui.design/docs/components/magic-card'])
  assert.equal((await run('design_gate', gate)).status, 'approved')
  appendFileSync(join(dir, refs[1].screenshot), Buffer.from([1]))
  assert.equal((await run('design_advance', args)).blocked, 'gate')
})

test('visual directions must link to reviewed examples, not an invented source id', async t => {
  const { args, dir } = await fixture(t)
  await prepareVisual(run, args.root, args.slug)
  variants(dir)
  const file = join(dir, 'visual/directions.json')
  const choices = JSON.parse(readFileSync(file, 'utf8'))
  choices[0].uses[0].ref = 'unreviewed'
  writeFileSync(file, JSON.stringify(choices))
  const result = await run('design_direction', args)
  assert.equal(result.ok, false)
  assert.match(result.next, /A\.uses/)
})
