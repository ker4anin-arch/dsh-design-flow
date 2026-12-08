import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { join, sep } from 'node:path'

export const auditPlanFile = 'visual/audit-plan.json'
export const phases = ['directions', 'static', 'final', 'qc']
export const auditReport = phase => `visual/audit/${phase}.json`
const safeSegment = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/
const identifier = /^[a-z][a-z0-9_-]{0,59}$/i
const locator = /^(?:#[a-zA-Z][\w-]{0,58}|\[data-[a-z][\w-]{1,48}\])$/
const supported = /\.(?:html|css|m?js|json|png|jpe?g|gif|webp|svg|ico|woff2?|ttf)$/i
export const sha = bytes => createHash('sha256').update(bytes).digest('hex')

function safeRelative(path) {
  return typeof path === 'string' && path.length <= 420 &&
    path.split('/').every(part => safeSegment.test(part) && !part.endsWith('.'))
}

export function previewPath(path) {
  return safeRelative(path) && supported.test(path) && (
    path === 'tokens.css' || /^(?:screens|assets)\//.test(path) ||
    /^visual\/(?:[ab]\.html|assets\/)/.test(path)
  )
}

export function safeFile(dir, path, max = 12 * 1024 * 1024) {
  if (!safeRelative(path)) throw new Error('недопустимый путь артефакта')
  const target = join(dir, path)
  if (!existsSync(target)) throw new Error(`нет файла ${path}`)
  const stat = lstatSync(target)
  if (!stat.isFile() || !realpathSync(target).startsWith(realpathSync(dir) + sep) || stat.size > max) {
    throw new Error(`неподдерживаемый артефакт: ${path}`)
  }
  return readFileSync(target)
}

export function readAuditPlan(dir, project, phase) {
  const plan = JSON.parse(safeFile(dir, auditPlanFile, 96 * 1024).toString('utf8'))
  if (plan.schema !== 1 || !Array.isArray(plan.screens)) throw new Error('visual/audit-plan.json: нужны schema=1 и screens')
  const required = phase === 'directions' ? ['a', 'b'] : (project.screens || []).map(x => x.id)
  const entries = phase === 'directions' ? plan.directions : plan.screens
  if (!required.length || required.length > 12 || !Array.isArray(entries) || entries.length !== required.length ||
    new Set(required).size !== required.length || !required.every(id => identifier.test(id))) {
    throw new Error('План должен покрывать 1–12 экранов или оба варианта a/b.')
  }
  const screens = required.map(id => {
    const screen = entries.find(s => s?.id === id)
    if (!screen || !locator.test(screen.action || '')) throw new Error(`${id}: укажите id или data-* селектор основного действия`)
    const expect = screen.expect
    if (!expect || !['visible', 'text', 'hash', 'path'].includes(expect.kind) ||
      (expect.kind === 'visible' && !locator.test(expect.value || '')) ||
      (expect.kind === 'hash' && !/^#[a-zA-Z][\w-]{0,58}$/.test(expect.value || '')) ||
      (expect.kind === 'path' && (!previewPath(expect.value) || !expect.value.endsWith('.html'))) ||
      (expect.kind === 'text' && (!locator.test(expect.selector || '') || typeof expect.value !== 'string' ||
        !expect.value.trim() || expect.value.length > 180))) throw new Error(`${id}: задайте измеримый результат действия: visible, text, hash или path`)
    const file = phase === 'directions' ? `visual/${id}.html` :
      `screens/${id}/${phase === 'static' ? 'static' : 'index'}.html`
    return { id, action: screen.action, expect, file }
  })
  return { screens }
}

export function verifyAudit(dir, project, phase, {allowIssues=false}={}) {
  const mark = project?.browserAudit?.[phase]
  if (!mark || (!mark.ok && !allowIssues)) return { ok:false, error: `Запустите design_visual_check phase=${phase} и исправьте блокеры.`, files:[] }
  try {
    const path = auditReport(phase)
    const raw = safeFile(dir, path, 1024 * 1024)
    if (sha(raw) !== mark.reportHash) throw new Error('отчёт изменился после браузерной проверки')
    const report = JSON.parse(raw.toString('utf8'))
    if (report.phase !== phase || !Array.isArray(report.inputs) || !Array.isArray(report.captures) ||
      report.inputs.length < 2 || report.inputs.length > 250 || report.captures.length < 2 || report.captures.length > 60) throw new Error('некорректная запись браузерной проверки')
    const files = [path]
    for (const { path, hash } of [...report.inputs, ...report.captures]) {
      if (!(path === auditPlanFile || previewPath(path) || /^visual\/(?:static\/|audit\/captures\/|(?:[ab]-)?(?:desktop|mobile)\.png$)/.test(path))) {
        throw new Error('отчёт ссылается на неподдерживаемый артефакт')
      }
      if (sha(safeFile(dir, path)) !== hash) throw new Error(`изменился ${path}`)
      files.push(path)
    }
    return { ok:true, files, report }
  } catch (error) {
    return { ok:false, error:`${error.message}; повторите design_visual_check phase=${phase}.`, files:[] }
  }
}
