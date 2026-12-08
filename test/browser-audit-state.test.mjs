import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { auditPlanFile, auditReport, previewPath, readAuditPlan, sha, verifyAudit } from '../lib/audit-state.js'
import { makeTools } from '../lib/tools.js'
import { exec, picker, prepareVisual, variants } from '../support/fixtures.mjs'
import { readProject, writeProject } from '../lib/state.js'
import { gateRequirements } from '../lib/stages.js'

async function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'design-browser-audit-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const runAs=(ctx,name,args,execution=exec)=>makeTools(ctx).find(x=>x.name===name).execute(args,execution)
  const run=(name,args)=>runAs(picker(),name,args)
  const {slug,path:dir}=await run('design_start',{title:'Fictional quality checks',screens:'home',root})
  const args={slug,root}
  await prepareVisual(run,root,slug)
  variants(dir)
  const project=readProject(root,slug)
  project.visualAuditVersion=1
  writeProject(root,project)
  const entry=id=>({id,action:'#submit',expect:{kind:'hash',value:'#reply'}})
  const plan={schema:1,screens:[entry('home')],directions:[entry('a'),entry('b')]}
  const writePlan=(value=plan)=>writeFileSync(join(dir,auditPlanFile),JSON.stringify(value))
  writePlan()
  return {root,dir,slug,args,run,runAs,plan,writePlan}
}

test('dummy screenshots cannot close direction gate without a browser receipt',async t=>{
  const {args,run}=await fixture(t)
  assert.match((await run('design_direction',args)).next,/design_visual_check phase=directions/)
})

test('plan paths are limited to local preview files and action conditions are constrained',async t=>{
  const {dir,root,slug,plan,writePlan}=await fixture(t)
  const project=readProject(root,slug)
  assert.equal(readAuditPlan(dir,project,'static').screens[0].file,'screens/home/static.html')
  plan.directions[0].expect={kind:'path',value:'../project.json'}
  writePlan()
  assert.throws(()=>readAuditPlan(dir,project,'directions'),/результат действия/)
  assert.equal(previewPath('screens/home/index.html'),true)
  assert.equal(previewPath('brand/sources/private.md'),false)
  assert.equal(previewPath('screens/../project.json'),false)
})

test('modified inputs and modified report invalidate the browser receipt',async t=>{
  const {root,dir,slug}=await fixture(t)
  const state=readProject(root,slug)
  const paths=['visual/a.html',auditPlanFile,'visual/a-desktop.png','visual/b-desktop.png']
  const h=path=>({path,hash:sha(Buffer.from(path))})
  for(const path of paths) writeFileSync(join(dir,path),path)
  mkdirSync(join(dir,'visual/audit'),{recursive:true})
  const report=JSON.stringify({phase:'directions',inputs:paths.slice(0,2).map(h),captures:paths.slice(2).map(h)})
  writeFileSync(join(dir,auditReport('directions')),report)
  state.browserAudit={directions:{ok:true,reportHash:sha(report)}}
  assert.equal(verifyAudit(dir,state,'directions').ok,true)
  appendFileSync(join(dir,'visual/a.html'),'content changed')
  assert.match(verifyAudit(dir,state,'directions').error,/изменился visual\/a\.html/)
  appendFileSync(join(dir,auditReport('directions')),' ')
  assert.match(verifyAudit(dir,state,'directions').error,/отчёт изменился/)
})

test('QC and handoff do not accept outdated upstream approvals on new projects',async t=>{
  const {root,dir,slug}=await fixture(t)
  const state=readProject(root,slug)
  writeFileSync(join(dir,'qc/report.md'),'# WCAG')
  state.stage='qc'
  assert.match(gateRequirements(dir,'g4-wcag',state).missing.map(x=>x.pattern).join(' '),/Визуальная приёмка больше не актуальна/)
  state.stage='handoff'
  assert.match(gateRequirements(dir,'g5-handoff',state).missing.map(x=>x.pattern).join(' '),/Браузерный QA/)
})

test('reopen honors human choice and preserves files',async t=>{
  const {dir,root,slug,args,runAs}=await fixture(t)
  const state=readProject(root,slug);state.stage='qc';writeProject(root,state)
  const decline=await runAs(picker('Оставить как есть'),'design_visual_check',{...args,phase:'reopen'})
  assert.equal(decline.ok,false)
  const agree=await runAs(picker('Вернуть на визуал'),'design_visual_check',{...args,phase:'reopen'})
  assert.equal(agree.status,'reopened')
  assert.equal(readProject(root,slug).stage,'visual')
  assert.equal(readAuditPlan(dir,state,'directions').screens.length,2)
})
