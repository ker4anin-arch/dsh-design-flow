import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeTools } from '../lib/tools.js'
import { readProject } from '../lib/state.js'
import { exec, picker, prepareVisual, variants, staticEvidence, motionEvidence, visualEvidence, finishStatic } from '../support/fixtures.mjs'

async function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'design-flow-static-motion-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const runAs = (ctx, name, args) => makeTools(ctx).find(tool => tool.name === name).execute(args, exec)
  const run = (name, args) => runAs(picker(), name, args)
  const {slug, path: dir} = await run('design_start', { title: 'Проверка состояний', screens: 'home', root })
  const args = { slug, root }
  await prepareVisual(run, root, slug)
  variants(dir)
  await run('design_direction', args)
  await run('design_palette', { ...args, brand: '#234536' })
  await run('design_scaffold', { ...args, screen: 'home', kind: 'visual' })
  return { root, dir, slug, args, run, runAs }
}

test('motion and advance are blocked until static approval; direction approval alone is not enough', async t => {
  const {args, dir, run} = await fixture(t)
  assert.equal((await run('design_status', args)).next.kind, 'static-review')
  assert.equal((await run('design_motion', args)).status, 'pending')
  assert.equal(existsSync(join(dir, 'screens/home/index.html')), false)
  assert.equal((await run('design_advance', args)).blocked, 'static')
  staticEvidence(dir, 'home')
  assert.match((await run('design_gate', {...args, gate: 'g3-visual'})).next, /g3-static|index\.html/)
  assert.equal((await run('design_gate', {...args, gate: 'g3-static'})).status, 'approved')
  assert.equal((await run('design_status', args)).next.kind, 'motion')
})

test('static review rejects decorative motion and a reference anchored to an invented block', async t => {
  const {args, dir, run} = await fixture(t)
  staticEvidence(dir, 'home')
  const staticFile = join(dir, 'screens/home/static.html')
  appendFileSync(staticFile, '<style>#agenda { animation: sparkle 2s infinite; }</style>')
  assert.match((await run('design_gate', {...args, gate: 'g3-static'})).next, /не должен включать анимацию/)
  staticEvidence(dir, 'home')
  const manifest = join(dir, 'visual/static.json')
  const data = JSON.parse(readFileSync(manifest, 'utf8'))
  data.screens[0].uses[0].target = 'not-on-screen'
  writeFileSync(manifest, JSON.stringify(data))
  assert.match((await run('design_gate', {...args, gate: 'g3-static'})).next, /id видимого блока/)
})

test('approval is bound to the static files; a changed file during or after approval cannot authorize motion', async t => {
  const {args, dir, root, slug, run, runAs} = await fixture(t)
  staticEvidence(dir, 'home')
  const staticFile = join(dir, 'screens/home/static.html')
  const runRace = await runAs({userQuestions:{ask: async ({questions:[q]}) => {
    appendFileSync(staticFile, '<!-- changed while approving -->')
    return {answers:[{id:q.id,selected:['Утвердить']}]}
  }}}, 'design_gate', {...args,gate:'g3-static'})
  assert.equal(runRace.status, 'pending')
  staticEvidence(dir, 'home')
  assert.equal((await run('design_gate', {...args, gate: 'g3-static'})).status, 'approved')
  assert.equal(readProject(root, slug).visualProtocol, 2)
  appendFileSync(join(dir, 'tokens.css'), '\n/* updated */\n')
  assert.equal((await run('design_motion', args)).status, 'pending')
})

test('does not replace a prior draft; no-motion path preserves the approved HTML byte for byte', async t => {
  const {args, dir, run} = await fixture(t)
  staticEvidence(dir, 'home')
  assert.equal((await run('design_gate', {...args, gate:'g3-static'})).status,'approved')
  const dest=join(dir, 'screens/home/index.html')
  writeFileSync(dest, '<p>Старый черновик</p>')
  writeFileSync(join(dir,'visual/motion.json'),JSON.stringify({mode:'none',reason:'Основному действию движение не помогает на этом экране.'}))
  assert.match((await run('design_motion',args)).next,/существующий index\.html не тронут/)
  assert.match(readFileSync(dest,'utf8'),/Старый черновик/)
  rmSync(dest)
  await finishStatic(run,args,dir,'home')
  assert.deepEqual(readFileSync(dest),readFileSync(join(dir,'screens/home/static.html')))
  visualEvidence(dir,'home')
  assert.equal((await run('design_gate',{...args,gate:'g3-visual'})).status,'approved')
})

test('motion layer requires reduced motion, browser evidence and preserves signed HTML', async t => {
  const {args, dir, run} = await fixture(t)
  staticEvidence(dir,'home')
  await run('design_gate',{...args,gate:'g3-static'})
  motionEvidence(dir,'home')
  assert.equal((await run('design_motion',args)).status,'ready')
  visualEvidence(dir,'home')
  const motionCSS=join(dir,'screens/home/motion.css')
  const dest=join(dir,'screens/home/index.html')
  assert.match(readFileSync(dest,'utf8'),/href="motion.css"/)
  const style=readFileSync(motionCSS)
  writeFileSync(motionCSS,'#agenda { transition: opacity .18s; }')
  assert.match((await run('design_gate',{...args,gate:'g3-visual'})).next,/reduced motion/)
  writeFileSync(motionCSS,Buffer.concat([style,Buffer.from(' #agenda { padding: 80px; }')]))
  assert.match((await run('design_gate',{...args,gate:'g3-visual'})).next,/нельзя менять сетку/)
  writeFileSync(motionCSS,style)
  rmSync(join(dir,'visual/motion/agenda-switch.webm'))
  assert.match((await run('design_gate',{...args,gate:'g3-visual'})).next,/\.webm/)
  motionEvidence(dir,'home')
  appendFileSync(dest,'<p>Новый блок без согласования</p>')
  assert.match((await run('design_gate',{...args,gate:'g3-visual'})).next,/совпадать с согласованным static\.html/)
  rmSync(dest)
  assert.equal((await run('design_motion',args)).ok,true)
  assert.equal((await run('design_gate',{...args,gate:'g3-visual'})).status,'approved')
  assert.equal((await run('design_advance',args)).ok,true)
})
