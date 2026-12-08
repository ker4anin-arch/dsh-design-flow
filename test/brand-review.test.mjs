import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { makeTools } from '../lib/tools.js'
import { brandTopics, inspectBrandProfile, inspectBrandReview } from '../lib/brand-review.js'
import { gateRequirements, isApproved } from '../lib/stages.js'
import { createProject, readProject, writeProject } from '../lib/state.js'
import { exec, picker } from '../support/fixtures.mjs'

const source = (id, scope, extra = {}) => ({id, scope, level:scope === 'core' ? 1 : scope === 'invariant' ? 0 : 2,
  version:'fictional-2026', status:'current', path:`brand/sources/${id}.md`, ...extra})
const rule = (id, reference, extra = {}) => ({id, key:id, source:reference, topic:'logo',
  criterion:'Проверить, что знак не растянут на широком экране.',
  quote:'Знак масштабируется только с сохранением пропорций.', ...extra})

function fixture(t, brandRules = 'required') {
  const root=mkdtempSync(join(tmpdir(),'design-brand-audit-'))
  t.after(() => rmSync(root, {recursive:true,force:true}))
  const {project,dir}=createProject({title:'Учебный проект',root})
  project.stage='qc'
  if (brandRules) project.brandRules=brandRules
  writeProject(root, project)
  mkdirSync(join(dir,'brand/sources'),{recursive:true})
  mkdirSync(join(dir,'screens/home'),{recursive:true})
  writeFileSync(join(dir,'screens/home/index.html'),'<main><svg id="logo"></svg></main>')
  writeFileSync(join(dir,'qc/report.md'),'# WCAG\nДоступность проверена.')
  const writeProfile=(options={})=>{
    const p={schema:1,kind:'core',brand:'fictional',channel:'web',
      coverage:Object.fromEntries(brandTopics.map(topic=>[topic,topic==='logo'
        ? {status:'required'} : {status:'not-applicable',reason:'Этот носитель не использует материалы по теме.'}])),
      sources:[source('core-a','core')],rules:[rule('aspect-ratio','core-a')], ...options}
    writeFileSync(join(dir,'brand/profile.json'), JSON.stringify(p))
    return p
  }
  const doc=(id, text=rule('unused','unused').quote)=>writeFileSync(join(dir,`brand/sources/${id}.md`),text)
  const review=(results=[{rule:'aspect-ratio',status:'pass',evidence:'screens/home/index.html',locator:'#logo',observed:'Вектор сохраняет исходное отношение сторон.'}])=>
    writeFileSync(join(dir,'qc/brand-review.json'),JSON.stringify({results}))
  const args={root,slug:project.slug}
  const run=(name, params=args)=>makeTools(picker()).find(t=>t.name===name).execute(params,exec)
  return {root,project,dir,args,run,writeProfile,doc,review}
}

test('enabled profile blocks acceptance even when WCAG report exists; generic projects never inherit a brand', async t => {
  const {run,args,dir,project}=fixture(t)
  const gated=await run('design_gate',{...args,gate:'g4-wcag'})
  assert.equal(gated.status,'pending')
  assert.match(gated.next,/нет файла brand\/profile\.json/)
  assert.equal(gateRequirements(dir,'g4-wcag',project).ok,false)
  const unbranded=fixture(t,null)
  assert.equal((await unbranded.run('design_brand')).active,false)
  assert.equal((await unbranded.run('design_gate',{...unbranded.args,gate:'g4-wcag'})).status,'approved')
})

test('verified quote plus per-rule evidence allow approval; later source or evidence changes reopen it',async t=>{
  const {run,args,dir,root,project,writeProfile,doc,review}=fixture(t)
  writeProfile()
  doc('core-a','Каталог. Список названий, но без нормы.')
  review()
  assert.match((await run('design_brand')).errors.join(' '),/цитата не найдена/)
  doc('core-a')
  const ready=await run('design_brand');assert.equal(ready.ok,true)
  assert.equal(ready.checks[0].scope,'core')
  assert.equal((await run('design_gate',{...args,gate:'g4-wcag'})).status,'approved')
  const approved=readProject(root,project.slug)
  assert.equal(isApproved(approved,dir,'g4-wcag'),true)
  appendFileSync(join(dir,'brand/sources/core-a.md'),'\nНовая редакция.')
  assert.equal(isApproved(approved,dir,'g4-wcag'),false)
  assert.equal((await run('design_advance',args)).blocked,'gate')
})

test('partner does not inherit core or level zero; only its own brand and selected channel apply',async t=>{
  const {dir,writeProfile,doc,review,project}=fixture(t)
  writeProfile({kind:'partner',brand:'guest',channel:'web',
    sources:[
      source('general','invariant'),
      source('main','core'),
      source('partner','brand',{brand:'guest'}),
      source('print','channel',{brand:'guest',channel:'print'}),
      source('other','brand',{brand:'not-guest'}),
    ],
    rules:['general','main','partner','print','other'].map(s=>rule('logo-'+s,s)),
  })
  doc('partner')
  const plan=inspectBrandProfile(dir)
  assert.equal(plan.ok,true)
  assert.deepEqual(plan.checks.map(r=>r.id),['logo-partner'])
  assert.deepEqual(plan.files,['brand/profile.json','brand/sources/partner.md'])
  review()
  assert.equal(inspectBrandReview(dir,project).ok,false)
})

test('competing active versions require an explicit choice; a channel cannot override an invariant',async t=>{
  const {dir,writeProfile,doc}=fixture(t)
  const sources=[
    source('older','core',{version:'2021'}),
    source('newer','core',{version:'2024'}),
  ]
  doc('older');doc('newer');doc('invariant')
  const rules=[rule('old-rule','older',{key:'ratio'}),rule('new-rule','newer',{key:'ratio'})]
  writeProfile({sources,rules})
  assert.match(inspectBrandProfile(dir).errors.join(' '),/Конфликт ratio/)
  const decisions={ratio:{use:'new-rule',reason:'Владелец подтвердил версию для этой задачи.'}}
  writeProfile({sources,rules,decisions})
  assert.equal(inspectBrandProfile(dir).checks[0].id,'new-rule')
  writeProfile({sources:[...sources,source('invariant','invariant')],rules:[...rules,rule('fixed-rule','invariant',{key:'ratio'})],decisions})
  assert.match(inspectBrandProfile(dir).errors.join(' '),/инвариант нельзя заменить/)
})

test('reports cannot pass themselves, skip a selected rule, or hide failed checks',async t=>{
  const {run,writeProfile,doc,review}=fixture(t)
  writeProfile();doc('core-a')
  const base={rule:'aspect-ratio',locator:'#logo',observed:'Отношение сторон не совпало с оригиналом.'}
  review([{...base,status:'fail',evidence:'screens/home/index.html'}])
  assert.match((await run('design_brand')).errors.join(' '),/fail/)
  review([{...base,status:'pass',evidence:'qc/brand-review.json'}])
  assert.match((await run('design_brand')).errors.join(' '),/нужен файл результата/)
  review([{...base,status:'not-applicable',evidence:'screens/home/index.html'}])
  assert.equal((await run('design_brand')).ok,false)
})

test('auto token mismatch blocks G4 even if the manual review says pass', async t => {
  const {run,dir,project,writeProfile,doc,review}=fixture(t)
  writeProfile({ rules:[rule('aspect-ratio','core-a',{quote:'Основной цвет знака: #112233.',auto:{kind:'css-token',theme:'light',variable:'--color-mark',expected:'#112233'}})] })
  doc('core-a')
  review()
  doc('core-a', 'Основной цвет знака: #112233.')
  writeFileSync(join(dir,'tokens.css'),':root { --color-mark: #332211; }')
  assert.match((await run('design_brand')).errors.join(' '),/не совпадает/)
  writeFileSync(join(dir,'tokens.css'),':root { --color-mark: #112233; }')
  assert.equal((await run('design_brand')).ok,true)
  assert.ok(inspectBrandReview(dir,project).files.includes('tokens.css'))
})
