// Инструменты плагина. Они исполняются в Host-процессе и работают с реальным
// рабочим пространством сессии: гейты и артефакты проверяются по файлам.
import { existsSync, lstatSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { designSystem, stats } from './search.js'
import { SOURCE_CATALOG, cacheLive, publicLive, sourcesFor } from './sources.js'
import { collectLive } from './net.js'
import { GATES, STAGE_ORDER, gateRequirements, isApproved, matchingFiles, nextAction, projectSummary, stageById } from './stages.js'
import { createProject, listProjects, projectDir, resolveProject, slugify, writeProject } from './state.js'
import { hasDesignSystem, tokensCss, writeHandoff } from './handoff.js'
import { templateFor } from './templates.js'
import { KINDS, readSkills } from './skills.js'
import { generatePalette, failedPairs } from './palette.js'
import { approveLabel, askHuman, changesLabel, chooseAgain, selectedDirection, visualDirections } from './review.js'
import { expectedVisualHtml, inspectMotion, inspectStatic, motionReport } from './visual-policy.js'
import { auditReport, phases, safeFile, verifyAudit } from './audit-state.js'
import { collectBrowserAudit } from './browser-audit.js'
import { brandReviewFile, inspectBrandReview } from './brand-review.js'
import { comparisonFile, writeComparison } from './comparison.js'
import { elementSource, importElements } from './elements.js'
import { referenceReview, referenceUrls } from './reference-review.js'
import { bestOn, ensureContrast } from './color.js'

const str = (description, extra = {}) => ({ type: 'string', description, ...extra })
const text = (value) => [{ type: 'text', text: value }]

function check(args, schema) {
  const errs = []
  for (const k of schema.required || []) if (args?.[k] === undefined || args[k] === '') errs.push(`missing ${k}`)
  for (const [k, v] of Object.entries(args || {})) {
    const p = schema.properties[k]
    if (!p) errs.push(`unknown parameter ${k}`)
    else if (typeof v !== 'string') errs.push(`${k} should be a string`)
    else if (p.enum && !p.enum.includes(v)) errs.push(`${k} must be one of ${p.enum.join(' / ')}`)
  }
  if (errs.length) throw new Error(errs.join('; '))
}

async function rootOf(ctx, exec, explicit) {
  if (explicit) return explicit
  const wd = typeof ctx.get === 'function' ? ctx.get('workingDirectory') : null
  if (wd && exec?.agent) {
    try {
      return await wd.ensure(exec.agent, exec.signal)
    } catch {
      // ниже — запасные варианты
    }
  }
  if (wd?.defaultDirectory) return wd.defaultDirectory
  return process.cwd()
}

function projectAt(root, slug) {
  return resolveProject(root, slug)
}

function dirOf(root, project) {
  return projectDir(root, project.slug)
}

function refreshTokens(root, project) {
  const file = join(dirOf(root, project), 'tokens.css')
  if (existsSync(file)) writeFileSync(file, tokensCss(project, { includeFontImport: false }), 'utf8')
}

function normalizeApplied(ds) {
  const p = ds.palette || {}
  const t = ds.typography || {}
  const applied = {
    query: ds.query,
    productType: ds.product?.['Product Type'] || null,
    style: ds.style?.['Style Category'] || null,
    styleId: ds.style?.['Style ID'] || null,
    palette: p.Primary
      ? {
          primary: p.Primary, onPrimary: p['On Primary'], secondary: p.Secondary, onSecondary: p['On Secondary'],
          accent: p.Accent, onAccent: p['On Accent'], background: p.Background, foreground: p.Foreground,
          card: p.Card, cardForeground: p['Card Foreground'], muted: p.Muted, mutedForeground: p['Muted Foreground'],
          border: p.Border, destructive: p.Destructive, onDestructive: p['On Destructive'], ring: p.Ring,
        }
      : null,
    fonts: t['Heading Font'] ? { heading: t['Heading Font'], body: t['Body Font'], url: t['Google Fonts URL'], import: t['CSS Import'] } : null,
    typographyName: t['Font Pairing Name'] || null,
    landing: ds.landing?.['Pattern Name'] || null,
    motion: (ds.motion || []).map((m) => ({ category: m.Category, duration: m.Duration, easing: m.Easing, do: m.Do })),
    antiPatterns: ds.reasoning?.['Anti_Patterns'] || null,
    ux: (ds.ux || []).map((u) => ({ issue: u.Issue, severity: u.Severity, do: u.Do, dont: u["Don't"] })),
    updatedAt: new Date().toISOString(),
  }
  if (applied.palette) {
    const bg = applied.palette.background || '#FFFFFF'
    applied.palette.link = ensureContrast(applied.palette.primary, bg, 4.5)
    applied.palette.success = ensureContrast('#15803D', bg, 4.5)
    applied.palette.warning = ensureContrast('#B45309', bg, 4.5)
    applied.palette.onSuccess = bestOn(applied.palette.success)
    applied.palette.onWarning = bestOn(applied.palette.warning)
  }
  return applied
}

const SLUG = str('Slug проекта. Если не указан и проект один — он и будет выбран.')
const ROOT = str('Рабочая папка проекта. По умолчанию — рабочее пространство текущей сессии.')

const startParams = {
  type: 'object',
  additionalProperties: false,
  required: ['title'],
  properties: {
    title: str('Название проекта, например «Оформление заказа в маркетплейсе».'),
    slug: str('Короткий латинский идентификатор; по умолчанию транслитерируется из title.'),
    root: ROOT,
    framework: str('Целевой стек для handoff', { enum: ['vue3-vuetify', 'react19-motion', 'html-css'] }),
    screens: str('Список экранов через запятую: checkout, cart, success.'),
    referenceUrls: str('Явно указанные заказчиком URL сервисов или примеров, через пробел или новую строку. Перенесите все из запроса; не заменяйте каталогом.'),
    brandRules: str('required только если заказчик задал бренд-правила; профили проверяются из brand/profile.json.', { enum: ['required', 'none'] }),
    notes: str('Ограничения и контекст, которые важно не потерять.'),
  },
}

export const startTool = {
  name: 'design_start',
  description: 'Создать проект дизайн-пайплайна: папка design-flow/<slug> с project.json, README и подпапками. Возвращает путь и первый шаг.',
  parameters: startParams,
  timeoutMs: 60_000,
  output: {
    schema: {
      type: 'object', additionalProperties: false,
      required: ['slug', 'path', 'stage'],
      properties: { slug: { type: 'string' }, path: { type: 'string' }, stage: { type: 'string' }, next: { type: 'string' } },
    },
    render: (_a, v) => text(`Проект создан: ${v.path}\nШаг 1: ${v.stage}. ${v.next}`),
  },
  async execute(args, exec, ctx) {
    check(args, startParams)
    const requiredReferences = referenceUrls(args.referenceUrls)
    const root = await rootOf(ctx, exec, args.root)
    const { project, dir } = createProject({ root, title: args.title, slug: args.slug, framework: args.framework || 'vue3-vuetify' })
    project.visualAuditVersion = 1
    writeProject(root, project)
    if (args.screens) {
      project.screens = args.screens.split(',').map((s) => ({ id: slugify(s.trim()), title: s.trim() })).filter((s) => s.id)
      writeProject(root, project)
    }
    if (requiredReferences.length) {
      project.referenceUrls = requiredReferences
      writeProject(root, project)
    }
    if (args.brandRules === 'required') {
      project.brandRules = 'required'
      writeProject(root, project)
    }
    if (args.notes) {
      project.stack.notes = args.notes
      writeProject(root, project)
    }
    return { slug: project.slug, path: dir, stage: stageById(project.stage).title, next: nextAction(project, dir).text }
  },
}

const listParams = { type: 'object', additionalProperties: false, properties: { root: ROOT } }

export const listTool = {
  name: 'design_list',
  description: 'Показать проекты design-flow в рабочем пространстве: стадия, открытый гейт, следующий шаг.',
  parameters: listParams,
  output: {
    schema: {
      type: 'object', additionalProperties: false, required: ['projects', 'root'],
      properties: { projects: { type: 'array', items: { type: 'object' } }, root: { type: 'string' } },
    },
    render: (_a, v) => text(v.projects.length ? v.projects.map((p) => `${p.slug} — ${p.stage} (${p.status})${p.gate ? `, гейт ${p.gate}: ${p.gateStatus}` : ''}\n  ${p.next}`).join('\n') : 'Проектов нет. Создайте через design_start.'),
  },
  async execute(args, exec, ctx) {
    check(args, listParams)
    const root = await rootOf(ctx, exec, args.root)
    const projects = listProjects(root).map((p) => {
      const summary = projectSummary(p, projectDir(root, p.slug))
      const gate = stageById(p.stage)?.gate || null
      return { slug: p.slug, title: p.title, stage: summary.stage, stageNo: summary.stageNo, status: p.status, gate, gateStatus: gate ? summary.gates[gate] : null, next: summary.next.text }
    })
    return { projects, root }
  },
}

const statusParams = { type: 'object', additionalProperties: false, required: ['slug'], properties: { slug: SLUG, root: ROOT } }

export const statusTool = {
  name: 'design_status',
  description: 'Состояние проекта: стадия, гейты, готовность артефактов и точный следующий шаг.',
  parameters: statusParams,
  output: {
    schema: {
      type: 'object', additionalProperties: false,
      required: ['slug', 'title', 'stage', 'stageNo', 'status', 'gates', 'stages', 'next', 'updatedAt'],
      properties: {
        slug: { type: 'string' }, title: { type: 'string' }, stage: { type: 'string' }, stageNo: { type: 'integer' },
        status: { type: 'string' }, gates: { type: 'object' }, stages: { type: 'array' }, next: { type: 'object' },
        updatedAt: { type: 'string' }, path: { type: 'string' },
      },
    },
    render: (_a, v) => text([
      `${v.slug} — шаг ${v.stageNo}: ${v.stage} (${v.status})`,
      ...v.stages.map((s) => `${s.done ? '[x]' : '[ ]'} ${s.no}. ${s.title}${s.gate ? ` — гейт ${s.gate}: ${s.gateStatus}` : ''}`),
      '',
      `Дальше: ${v.next.text}`,
      v.next.feedback ? `Комментарий заказчика: ${v.next.feedback}` : '',
    ].join('\n')),
  },
  async execute(args, exec, ctx) {
    check(args, statusParams)
    const root = await rootOf(ctx, exec, args.root)
    const project = projectAt(root, args.slug)
    const dir = dirOf(root, project)
    return { ...projectSummary(project, dir), path: dir }
  },
}

const advanceParams = {
  type: 'object', additionalProperties: false, required: ['slug'],
  properties: { slug: SLUG, root: ROOT, note: str('Что сделано на этом шаге; попадёт в историю.') },
}

export const advanceTool = {
  name: 'design_advance',
  description: 'Перейти к следующему шагу. Не пройдёт, пока гейт текущего шага не approved и артефакты гейта не на месте.',
  parameters: advanceParams,
  output: {
    schema: {
      type: 'object', additionalProperties: false,
      required: ['ok'],
      properties: {
        ok: { type: 'boolean' }, blocked: { type: 'string' }, message: { type: 'string' },
        gate: { type: 'string' }, missing: { type: 'array' }, stage: { type: 'string' }, status: { type: 'string' }, next: { type: 'string' },
      },
    },
    render: (_a, v) => text(v.ok ? `Переход выполнен: ${v.stage}${v.status === 'complete' ? ' — проект завершён' : ''}. Дальше: ${v.next}` : `Заблокировано: ${v.message}`),
  },
  async execute(args, exec, ctx) {
    check(args, advanceParams)
    const root = await rootOf(ctx, exec, args.root)
    const project = projectAt(root, args.slug)
    const dir = dirOf(root, project)
    if (project.status === 'complete') return { ok: false, blocked: 'complete', message: 'проект уже завершён' }
    const stage = stageById(project.stage)
    if (stage.id === 'visual' && !selectedDirection(project, dir)) return { ok: false, blocked: 'direction', message: 'Сначала выберите одно из двух визуальных направлений через design_direction.' }
    if (stage.id === 'visual' && !isApproved(project, dir, 'g3-static')) {
      return { ok: false, blocked: 'static', gate: 'g3-static', message: 'Сначала согласуйте текущую статику. Моушн и итоговая приёмка пока закрыты.' }
    }
    const missingArtifacts = stage.artifacts.filter((pattern) => matchingFiles(dir, pattern).length === 0)
    if (missingArtifacts.length) {
      return { ok: false, blocked: 'artifacts', missing: missingArtifacts, message: `шаг ${stage.no} ждёт артефакты: ${missingArtifacts.join(', ')}` }
    }
    const gate = stage.gate ? GATES[stage.gate] : null
    if (gate) {
      if (!isApproved(project, dir, gate.id)) {
        const req = gateRequirements(dir, gate.id, project)
        return {
          ok: false, blocked: 'gate', gate: gate.id,
          missing: req.missing,
          message: req.ok
            ? `гейт «${gate.title}» ждёт решения заказчика: покажите артефакты и вызовите design_gate без решения от имени заказчика`
            : `гейт «${gate.title}» ждёт артефакты: ${req.missing.map((m) => m.pattern).join(', ')}`,
        }
      }
      const req = gateRequirements(dir, gate.id, project)
      if (!req.ok) return { ok: false, blocked: 'artifacts', gate: gate.id, missing: req.missing, message: `артефакты гейта исчезли: ${req.missing.map((m) => m.pattern).join(', ')}` }
    }
    const idx = STAGE_ORDER.indexOf(project.stage)
    const now = new Date().toISOString()
    if (idx >= STAGE_ORDER.length - 1) {
      project.status = 'complete'
      project.history.push({ at: now, event: 'complete', stage: project.stage, note: args.note || null })
      writeProject(root, project)
      return { ok: true, stage: stage.title, status: project.status, next: 'Проект завершён.' }
    }
    const nextId = STAGE_ORDER[idx + 1]
    project.stage = nextId
    project.history.push({ at: now, event: 'advance', from: stage.id, to: nextId, note: args.note || null })
    writeProject(root, project)
    return { ok: true, stage: stageById(nextId).title, status: project.status, next: nextAction(project, dir).text }
  },
}

const gateParams = {
  type: 'object', additionalProperties: false, required: ['slug', 'gate'],
  properties: {
    slug: SLUG, gate: str('Идентификатор гейта', { enum: Object.keys(GATES) }),
    note: str('Краткое описание изменений, которое увидит заказчик. Это не решение.'),
    root: ROOT,
  },
}

const reviewOutput = {
  schema: {
    type: 'object', additionalProperties: false, required: ['ok', 'gate', 'status'],
    properties: { ok: { type: 'boolean' }, gate: { type: 'string' }, status: { type: 'string' }, next: { type: 'string' }, missing: { type: 'array' }, feedback: { type: 'string' }, comparison: { type: 'string' } },
  },
  render: (_a, v) => text(`Гейт ${v.gate}: ${v.status}. ${v.next || ''}${v.feedback ? '\nКомментарий заказчика: ' + v.feedback : ''}${v.comparison ? '\nСравнение: ' + v.comparison : ''}`),
}

export const gateTool = {
  name: 'design_gate',
  description: 'После показа артефактов открыть вопрос согласования в интерфейсе Harness. Только ответ человека закрывает гейт. Не переходить дальше, пока он не ответит.',
  timeoutMs: 10 * 60_000,
  parameters: gateParams,
  output: reviewOutput,
  async execute(args, exec, ctx) {
    check(args, gateParams)
    const root = await rootOf(ctx, exec, args.root)
    const project = projectAt(root, args.slug)
    const dir = dirOf(root, project)
    const gate = GATES[args.gate]
    if (gate.stage !== project.stage || project.status === 'complete') throw new Error(`гейт ${gate.id} не открыт на текущем шаге`)
    const pending = (next, missing = []) => ({ ok: false, gate: gate.id, status: 'pending', missing, next })
    const visualGate = ['g3-static', 'g3-visual'].includes(gate.id)
    const direction = visualGate ? selectedDirection(project, dir) : null
    if (visualGate && !direction) return pending('Сначала design_direction: покажите оба варианта и дождитесь выбора.')
    const req = gateRequirements(dir, gate.id, project)
    if (!req.ok) return pending(`Подготовьте: ${req.missing.map((m) => m.pattern).join(', ')}`, req.missing)
    const refs = gate.id === 'g0-direction' ? referenceReview(dir, project.referenceUrls).refs || [] : []
    const visualNotes = []
    if (gate.id === 'g3-static') {
      for (const [id, {entry}] of inspectStatic(dir, project).screens) {
        visualNotes.push(`${id} · Акцент: ${entry.focalPoint} · В шаблонности исправлено: ${entry.revision}`)
      }
    }
    if (gate.id === 'g3-visual') {
      const flow = inspectMotion(dir, inspectStatic(dir, project))
      if (flow.ok) visualNotes.push(flow.report.mode === 'none'
        ? `Оставляем без анимации: ${flow.report.reason}`
        : flow.report.effects.map(effect => `${effect.id} · ${effect.benefit}`).join('\n'))
    }
    const brand = gate.id === 'g4-wcag' ? inspectBrandReview(dir, project) : null
    if (brand?.active && brand.ok) visualNotes.push(`Отдельно проверены бренд-правила (${brand.profile}, ${brand.brand}, ${brand.channel}): ${brand.checks.length}. Результаты: ${brandReviewFile}.`)
    const picked = await askHuman(ctx, exec, {
      id: gate.id,
      question: gate.question + ' Можно выбрать кнопку или написать, что изменить.',
      header: gate.title,
      detail: [project.title, direction && `Направление: ${direction.name}`, args.note, ...visualNotes, ...refs.map((r) => `${r.url} · ${r.screen}\nБерём: ${r.take}\nНе переносим: ${r.skip}`), ...req.files.filter((file) => !file.startsWith('brand/')).map((file) => `- ${file}`)].filter(Boolean).join('\n'),
      options: [{ label: approveLabel }, { label: changesLabel }],
    })
    if (!picked) return pending('Нет подтверждения в интерфейсе Harness. Не продолжать этап; повторить вопрос после подключения клиента.')
    const current = projectAt(root, args.slug)
    const fresh = gateRequirements(dir, gate.id, current)
    if (current.stage !== project.stage || current.status !== 'in_progress' || current.updatedAt !== project.updatedAt ||
        !fresh.ok || fresh.digest !== req.digest ||
        (direction && (!selectedDirection(current, dir) || current.visualDirection.digest !== project.visualDirection.digest || current.visualDirection.id !== project.visualDirection.id))) {
      return pending('Состояние или артефакты изменились во время вопроса. Покажите текущую версию и спросите заново.')
    }
    const status = picked.label === approveLabel ? 'approved' : 'changes'
    const at = new Date().toISOString()
    if (gate.id === 'g4-wcag' && status === 'approved' && brand?.active) current.brandRules = 'required'
    if (gate.id === 'g3-static' && status === 'approved') current.visualProtocol = 2
    current.gates[gate.id] = { status, at, by: 'human-question', digest: fresh.digest, note: picked.feedback }
    current.history.push({ at, event: 'gate', gate: gate.id, status, by: 'human-question', digest: fresh.digest })
    writeProject(root, current)
    return { ok: true, gate: gate.id, status, ...(picked.feedback ? { feedback: picked.feedback } : {}), next: status === 'approved' ? (gate.id === 'g3-static' ? 'Статика зафиксирована. Подготовьте visual/motion.json и вызовите design_motion.' : 'Можно вызвать design_advance.') : 'Не переходить. Уточнить, что исправить, показать новую версию и спросить снова.' }
  },
}

export const comparisonTool = {
  name: 'design_compare',
  description: 'Собрать и показать visual/compare.html: A/B с desktop/mobile PNG и референсами рядом. Ничего не утверждает. Использовать перед design_direction.',
  parameters: statusParams,
  output: reviewOutput,
  async execute(args, exec, ctx) {
    check(args, statusParams)
    const root = await rootOf(ctx, exec, args.root)
    const project = projectAt(root, args.slug)
    const dir = dirOf(root, project)
    const pending = (next) => ({ ok: false, gate: 'visual-direction', status: 'pending', next })
    if (project.stage !== 'visual' || project.status === 'complete' || !isApproved(project, dir, 'g2-prototype') || !isApproved(project, dir, 'g0-direction')) {
      return pending('Сначала согласовать референсы и прототип.')
    }
    const proof = visualDirections(dir, project.referenceUrls)
    if (!proof.ok) return pending(proof.error)
    try {
      return { ok: true, gate: 'visual-direction', status: 'ready', comparison: writeComparison(dir, proof),
        next: 'Покажите comparison заказчику и дождитесь решения через design_direction.' }
    } catch (error) {
      return pending(error.message)
    }
  },
}

export const directionTool = {
  name: 'design_direction',
  description: 'На шаге visual, перед финальной вёрсткой: показать два превью A/B и получить выбор заказчика через интерфейс Harness. Не вызывает генерацию дизайна.',
  timeoutMs: 10 * 60_000,
  parameters: statusParams,
  output: reviewOutput,
  async execute(args, exec, ctx) {
    check(args, statusParams)
    const root = await rootOf(ctx, exec, args.root)
    const project = projectAt(root, args.slug)
    const dir = dirOf(root, project)
    const result = (status, next, ok = false) => ({ ok, gate: 'visual-direction', status, next })
    if (project.stage !== 'visual' || project.status === 'complete') return result('pending', 'Сначала пройти согласование прототипа.')
    if (!isApproved(project, dir, 'g0-direction')) return result('pending', 'Нужен актуальный одобренный разбор референсов (ГЕЙТ-0).')
    if (!isApproved(project, dir, 'g2-prototype')) return result('pending', 'Для выбора направления требуется актуальное согласование прототипа.')
    if (project.visualAuditVersion === 1) {
      const audit = verifyAudit(dir, project, 'directions')
      if (!audit.ok) return result('pending', audit.error)
    }
    const variants = visualDirections(dir, project.referenceUrls)
    if (!variants.ok) return result('pending', variants.error)
    try { writeComparison(dir, variants) } catch (error) { return result('pending', error.message) }
    const picked = await askHuman(ctx, exec, {
      id: 'visual-direction',
      question: 'Какой вариант развивать? Можно выбрать A/B или написать, что исправить.',
      header: 'Выбор визуального направления',
      detail: `Сравнение: ${comparisonFile}\n\n` + variants.candidates.map((c) => `${c.id}. ${c.name} (visual/${c.id.toLowerCase()}.html)\n${c.layout}\n${c.hero}\n${c.uses.map((u) => `${u.ref}: ${u.apply}`).join('\n')}`).join('\n\n'),
      options: [...variants.candidates.map((c) => ({ label: c.id, description: c.name })), { label: chooseAgain }],
    })
    if (!picked) return result('pending', 'Нет подтверждённого ответа. Не писать финальный экран.')
    const current = projectAt(root, args.slug)
    const latest = visualDirections(dir, current.referenceUrls)
    if (current.stage !== 'visual' || current.status !== 'in_progress' || current.updatedAt !== project.updatedAt ||
        !latest.ok || latest.digest !== variants.digest ||
        (current.visualAuditVersion === 1 && !verifyAudit(dir, current, 'directions').ok) || !isApproved(current, dir, 'g2-prototype') || !isApproved(current, dir, 'g0-direction')) {
      return result('pending', 'Во время вопроса изменились артефакты или проект. Показать и согласовать текущую версию.')
    }
    const at = new Date().toISOString()
    const chosen = variants.candidates.some(({ id }) => id === picked.label)
    current.visualDirection = chosen ? { id: picked.label, digest: latest.digest, at } : null
    current.visualFeedback = picked.feedback || null
    current.gates['g3-static'] = { status: 'pending', at: null, by: null, note: null }
    current.gates['g3-visual'] = { status: 'pending', at: null, by: null, note: null }
    current.history.push({ at, event: 'visual-direction', id: current.visualDirection?.id || null, by: 'human-question', note: picked.feedback })
    writeProject(root, current)
    return !chosen
      ? { ...result('changes', 'Учесть правки, показать обновлённые варианты и спросить снова. Не писать финальный экран.', true), ...(picked.feedback ? { feedback: picked.feedback } : {}) }
      : result('approved', `Делать статичный вариант ${picked.label}, сохраняя сценарий прототипа. Перед моушном показать static.html, кадры и разбор, затем вызвать design_gate gate=g3-static.`, true)
  },
}

export const motionTool = {
  name: 'design_motion',
  description: 'После g3-static: подготовить итоговый index.html из согласованного static.html. Подключает только отдельный motion.css или оставляет точную копию для mode=none. Не утверждает результат.',
  parameters: statusParams,
  output: reviewOutput,
  async execute(args, exec, ctx) {
    check(args, statusParams)
    const root = await rootOf(ctx, exec, args.root)
    const project = projectAt(root, args.slug)
    const dir = dirOf(root, project)
    const pending = (next) => ({ ok: false, gate: 'g3-visual', status: 'pending', next })
    if (project.stage !== 'visual' || project.status !== 'in_progress' || !isApproved(project, dir, 'g3-static')) {
      return pending('Заблокировано: сначала нужно актуальное согласование статичного дизайна (g3-static).')
    }
    const staticProof = inspectStatic(dir, project)
    if (!staticProof.ok) return pending(staticProof.error)
    const motion = inspectMotion(dir, staticProof, { planOnly: true })
    if (!motion.ok) return pending(motion.error)
    const writes = []
    try {
      for (const [id, screen] of staticProof.screens) {
        const path = join(dir, 'screens', id, 'index.html')
        const expected = expectedVisualHtml(screen, motion.layers.get(id))
        const exists = existsSync(path)
        if (exists) {
          if (!lstatSync(path).isFile()) return pending(`${id}: index.html не является обычным файлом.`)
          const current = readFileSync(path, 'utf8')
          if (current === expected) continue
          const generated = /<\/head\s*>/i.test(screen.htmlText) && expectedVisualHtml(screen, 'motion.css') === current
          if (current !== screen.htmlText && !generated) {
            return pending(`${id}: существующий index.html не тронут. Сделайте резервную копию черновика и повторите вызов.`)
          }
        }
        writes.push({ path, expected, exists })
      }
      for (const { path, expected, exists } of writes) writeFileSync(path, expected, { encoding: 'utf8', flag: exists ? 'w' : 'wx' })
    } catch (error) {
      return pending(error.message)
    }
    return { ok: true, gate: 'g3-visual', status: 'ready',
      next: motion.report.mode === 'none'
        ? 'Итог без моушна совпадает со статикой. Проверьте desktop/mobile и покажите итог для g3-visual.'
        : 'Итог подключает только отдельный motion.css. Добавьте переходы из плана, снимите WebM и три состояния каждого, затем покажите итог для g3-visual.' }
  },
}

const brandParams = {
  type: 'object', additionalProperties: false, required: ['slug'],
  properties: { ...statusParams.properties, action: str('check проверяет профиль и отчёт; require включает обязательную проверку для проекта по запросу заказчика.', { enum: ['check', 'require'] }) },
}

export const brandTool = {
  name: 'design_brand',
  description: 'Проверить применимость бренд-источников и результаты отдельной от WCAG проверки; включить обязательность только по запросу заказчика. Не скачивает гайды и не утверждает результат.',
  parameters: brandParams,
  output: {
    schema: {
      type: 'object', additionalProperties: false, required: ['ok', 'active', 'checks', 'errors'],
      properties: { ok: {type:'boolean'}, active: {type:'boolean'}, checks: {type:'array'}, errors: {type:'array'} },
    },
    render: (_a, v) => text(v.active ? [
      `Бренд-проверка: ${v.ok ? 'готова к согласованию' : 'есть блокеры'}.`,
      ...v.checks.map(r => `${r.id} · L${r.level}/${r.scope} · ${r.source} (${r.version}): ${r.criterion}`),
      ...v.errors.map(e => `- ${e}`),
    ].join('\n') : 'Бренд-проверка не включена. WCAG остаётся обязательной.'),
  },
  async execute(args, exec, ctx) {
    check(args, brandParams)
    const root = await rootOf(ctx, exec, args.root)
    const project = projectAt(root, args.slug)
    const dir = dirOf(root, project)
    if (args.action === 'require' && project.brandRules !== 'required') {
      if (project.status === 'complete' || project.stage === 'handoff') {
        return {ok:false, active:true, checks:[], errors:['Нельзя менять требования после перехода к handoff. Для новой бренд-приёмки начните отдельный проект.']}
      }
      project.brandRules = 'required'
      writeProject(root, project)
    }
    const {ok, active, checks, errors} = inspectBrandReview(dir, project)
    return {ok, active, checks, errors}
  },
}

const browserAuditParams = {
  type: 'object', additionalProperties: false, required: ['slug', 'phase'],
  properties: { ...statusParams.properties, phase: str('Фаза проверки. inspect передаёт реальные кадры и референс vision-модели. reopen возвращает на визуал после ответа человека.', { enum: [...phases, 'inspect', 'reopen'] }),
    auditPhase: str('Для inspect: источник готовых кадров; по умолчанию static.', {enum:phases}),
    screen: str('Для inspect: id проверяемого экрана или варианта a/b.') },
}

export const visualCheckTool = {
  name: 'design_visual_check',
  description: 'Проверить реальный экран в локальном браузере, записать снимки и отчёт: directions, static, final, qc. Автоматика не оценивает вкус. reopen возвращает изменившийся визуал на повторное согласование.',
  timeoutMs: 180_000,
  parameters: browserAuditParams,
  output: {
    schema: { type:'object', additionalProperties:false, required:['ok','status'],
      properties:{ok:{type:'boolean'},status:{type:'string'},next:{type:'string'},report:{type:'string'},captures:{type:'array'},issues:{type:'array'},vision:{type:'string'},images:{type:'array'}} },
    render: (_a, v) => [...text([
      `Браузерная проверка: ${v.status}.`, v.next,
      v.report && `Отчёт: ${v.report}`,
      ...(v.captures || []).slice(0,12).map(path => `Кадр: ${path}`),
      ...(v.issues || []).slice(0,20).map(i => `${i.severity} · ${i.screen} @${i.width} · ${i.check}: ${i.detail}`),
      v.vision === 'not-run' && 'Качество композиции не оценено моделью. Вызовите phase=inspect на vision-маршруте или откройте кадры перед ручным согласованием.',
    ].filter(Boolean).join('\n')), ...(v.images || []).flatMap(({label,attachment})=>[{type:'text',text:label},{type:'image',attachment}])],
  },
  async execute(args, exec, ctx) {
    check(args, browserAuditParams)
    const root = await rootOf(ctx, exec, args.root)
    const dir = dirOf(root, projectAt(root, args.slug))
    const project = projectAt(root, args.slug)
    const blocked = next => ({ok:false,status:'blocked',next})
    if (args.phase === 'inspect') {
      const phase = args.auditPhase || 'static'
      const verified = verifyAudit(dir, project, phase, {allowIssues:true})
      if (!verified.ok) return blocked(verified.error)
      const route = exec?.agent?.session?.requestHeader?.()?.config
      const provider = route?.provider ?? exec?.agent?.options?.provider
      const model = route?.model ?? exec?.agent?.options?.model
      const llm = ctx.get?.('llm')
      const store = ctx.get?.('attachments')
      try {
        if (!provider || !model || typeof llm?.resolveModelInfo !== 'function' || typeof store?.saveImage !== 'function' ||
            !(await llm.resolveModelInfo(provider,model,exec.signal))?.inputModalities?.includes('image')) {
          return blocked('Текущий маршрут Harness не подтверждён как vision либо вложения отключены. Не выдавайте текст за визуальное ревью; для кадров используйте vision-модель или ручной просмотр.')
        }
        const all = verified.report.captures.filter(c=>c.path.startsWith('visual/audit/captures/'))
        const screen = args.screen || all[0]?.screen
        const frames = all.filter(c=>c.screen===screen)
        if (!frames.length) return blocked('В отчёте нет такого экрана.')
        const toRead = [frames[0], frames.at(-1)].filter((c,i,a)=>i===0||c.path!==a[0].path).map(c=>({
          path:c.path,label:`Фактический кадр: ${c.screen}, ширина ${c.width} px`,
        }))
        const refs = referenceReview(dir, project.referenceUrls)
        if (refs.ok) {
          const candidate = phase === 'directions'
            ? visualDirections(dir, project.referenceUrls).candidates?.find(c=>c.id.toLowerCase()===screen)
            : selectedDirection(project, dir)
          const proof = phase !== 'directions' ? inspectStatic(dir, project) : null
          const uses = proof?.ok ? proof.screens.get(screen)?.entry.uses : candidate?.uses
          const ids = (uses || candidate?.uses || []).map(use=>use.ref)
          const ref = refs.refs.find(r=>ids.includes(r.id))
          if (ref) toRead.push({path:ref.screenshot,label:`Референс ${ref.id}. Что предполагалось перенести: ${uses?.find(u=>u.ref===ref.id)?.apply || ref.take}`})
        }
        const images=[];
        let total=0;
        for(const {path,label} of toRead) {
          const data=safeFile(dir,path)
          total+=data.length
          if(total>(store.imageLimits?.maxMessageImageBytes || 5*1024*1024)) return blocked('Кадры не помещаются в лимит вложений Harness; используйте read_image по одному кадру.')
          const attachment=await store.saveImage({data,mediaType:'image/png',name:path.split('/').at(-1)})
          images.push({label,attachment})
        }
        return {ok:true,status:'images-ready',vision:'images-delivered',images,
          next:'Оцените сами изображения: где фокус и CTA, где на мобильном рушится иерархия, что не перенесено из рефа. Назовите до трёх конкретных правок с указанием блока. Это не согласование заказчика.'}
      } catch (error) { return blocked(`Не удалось передать реальные изображения: ${error.message}`) }
    }
    if (args.phase === 'reopen') {
      if (!['qc','handoff'].includes(project.stage) || project.status !== 'in_progress') return blocked('Вернуть визуал можно только из QA или handoff незавершённого проекта.')
      const picked = await askHuman(ctx, exec, {
        id:'reopen-visual', question:'Вернуться к согласованию визуала? Согласования визуала и последующих этапов будут открыты заново.',
        header:'Повторная проверка визуала', options:[{label:'Вернуть на визуал'},{label:'Оставить как есть'}],
      })
      const current = projectAt(root, args.slug)
      if (picked?.label !== 'Вернуть на визуал' || current.updatedAt !== project.updatedAt) return blocked('Не было актуального подтверждения. Состояние не изменено.')
      current.stage = 'visual'
      current.visualAuditVersion = 1
      current.browserAudit = {}
      current.visualDirection = null
      for (const id of ['g3-static','g3-visual','g4-wcag','g5-handoff']) current.gates[id] = {status:'pending',at:null,by:null,note:null}
      current.history.push({at:new Date().toISOString(),event:'reopen-visual',from:project.stage,by:'human-question'})
      writeProject(root,current)
      return {ok:true,status:'reopened',next:'Файлы не удалены. Повторите визуальные проверки и согласования.'}
    }
    const expected = args.phase === 'qc' ? 'qc' : 'visual'
    if (project.stage !== expected || project.status !== 'in_progress') return blocked(`Фаза ${args.phase} доступна на шаге ${expected}.`)
    if (args.phase === 'static' && !selectedDirection(project, dir)) return blocked('Сначала согласуйте направление после браузерной проверки вариантов.')
    if (args.phase === 'final' && !isApproved(project, dir, 'g3-static')) return blocked('Сначала актуальное согласование статики.')
    if (args.phase === 'qc' && (!project.visualAuditVersion || !isApproved(project, dir, 'g3-visual'))) return blocked('Нужен современный и актуальный визуальный гейт. Если этап уже пройден или изменились файлы, вызовите phase=reopen.')
    try {
      const {report,receipt} = await collectBrowserAudit(dir, project, args.phase, {signal: exec?.signal})
      const current = projectAt(root, args.slug)
      if (current.updatedAt !== project.updatedAt || current.stage !== expected) return blocked('Проект изменился во время проверки. Запустите её заново.')
      current.visualAuditVersion = 1
      current.browserAudit = {...current.browserAudit,[args.phase]:receipt}
      writeProject(root,current)
      return {
        ok:receipt.ok,status:receipt.ok?'checked':'issues',
        report:auditReport(args.phase), captures:report.captures.filter(c=>c.path.startsWith('visual/audit/')).map(c=>c.path),
        issues:report.issues, vision:report.vision,
        next:receipt.ok?'Покажите кадры и сравните с референсом перед человеческим согласием.':'Исправьте блокеры и повторите браузерную проверку.',
      }
    } catch (error) {
      return blocked(error.message)
    }
  },
}

const resolveParams = {
  type: 'object', additionalProperties: false, required: ['query'],
  properties: {
    query: str('Тип продукта и задача: «финтех дашборд для аналитики», «маркетплейс доставки еды».'),
    product: str('Явный тип продукта из базы, если поиск по описанию неточен.'),
    style: str('Желаемый стиль, например «Minimalism & Swiss Style» или «Glassmorphism».'),
    brand: str('Бренд-цвет hex. Если указан, палитра строится из него, а не берётся из базы.'),
    accent: str('Акцентный цвет hex; работает вместе с brand.'),
    mode: str('Светлая, тёмная или обе темы', { enum: ['light', 'dark', 'both'] }),
    slug: str('Если указан — система записывается в project.json проекта.'),
    root: ROOT,
  },
}

export const resolveTool = {
  name: 'design_resolve',
  description: 'Подобрать дизайн-систему (продукт, стиль, палитра, шрифты, движение, UX-правила) и построить тёмную тему. С brand — палитра генерируется из бренд-цвета. С slug — применяет к проекту.',
  parameters: resolveParams,
  timeoutMs: 60_000,
  output: {
    schema: {
      type: 'object', additionalProperties: false,
      required: ['ok'],
      properties: { ok: { type: 'boolean' }, applied: { type: 'boolean' }, summary: { type: 'object' }, error: { type: 'string' } },
    },
    render: (_a, v) => text(v.summary ? [
      `${v.summary.product} — ${v.summary.style}`,
      `Светлая: primary ${v.summary.palette?.primary}, background ${v.summary.palette?.background}, foreground ${v.summary.palette?.foreground}`,
      v.summary.dark ? `Тёмная: primary ${v.summary.darkPalette?.primary}, background ${v.summary.darkPalette?.background}, foreground ${v.summary.darkPalette?.foreground}` : 'Тёмная тема: не генерировалась (mode=light).',
      `Шрифты: ${v.summary.fonts?.heading} / ${v.summary.fonts?.body}`,
      `Лендинг: ${v.summary.landing}`,
      `Движение: ${v.summary.motion?.length || 0} паттернов; UX-правил: ${v.summary.ux?.length || 0}`,
      v.applied ? 'Система записана в проект. Дальше design_scaffold для экранов.' : 'Передайте slug, чтобы записать систему в проект.',
    ].join('\n') : `Не удалось подобрать систему: ${v.error}`),
  },
  async execute(args, exec, ctx) {
    check(args, resolveParams)
    const ds = designSystem(args.query, { product: args.product, style: args.style })
    if (!ds) return { ok: false, error: 'нет подходящей записи в базе' }
    const applied = normalizeApplied(ds)
    if (!applied.palette) return { ok: false, error: 'в базе не нашлось палитры для этого продукта' }
    const mode = args.mode || 'both'
    if (args.brand) {
      const gen = generatePalette({ brand: args.brand, accent: args.accent, mode })
      applied.palette = gen.light
      applied.darkPalette = gen.dark
      applied.paletteSource = 'brand'
      applied.brand = gen.brand
      applied.scales = gen.scales
    } else {
      applied.paletteSource = 'dataset'
      applied.brand = applied.palette.primary
      applied.darkPalette = mode === 'light' ? null : generatePalette({ brand: applied.palette.primary, accent: applied.palette.accent, mode: 'both' }).dark
    }
    const summary = {
      product: applied.productType,
      style: applied.style,
      palette: applied.palette,
      dark: Boolean(applied.darkPalette),
      darkPalette: applied.darkPalette,
      fonts: applied.fonts,
      typographyName: applied.typographyName,
      landing: applied.landing,
      motion: applied.motion,
      ux: applied.ux,
      antiPatterns: applied.antiPatterns,
    }
    if (args.slug) {
      const root = await rootOf(ctx, exec, args.root)
      const project = projectAt(root, args.slug)
      project.designSystem = applied
      writeProject(root, project)
      refreshTokens(root, project)
      return { ok: true, applied: true, summary }
    }
    return { ok: true, applied: false, summary }
  },
}

const paletteParams = {
  type: 'object', additionalProperties: false, required: ['brand'],
  properties: {
    brand: str('Бренд-цвет hex, например #2563EB. Из него строятся светлая и тёмная палитры.'),
    accent: str('Акцентный цвет hex; по умолчанию подбирается из бренда.'),
    background: str('Фон светлой темы, hex; по умолчанию #FFFFFF.'),
    mode: str('Светлая, тёмная или обе темы', { enum: ['light', 'dark', 'both'] }),
    slug: str('Если указан — палитра записывается в project.json проекта.'),
    root: ROOT,
  },
}

export const paletteTool = {
  name: 'design_palette',
  description: 'Сгенерировать светлую и тёмную палитру из любого бренд-цвета: семантические роли, тональные шкалы и проверка контраста AA. С slug — применяет к проекту.',
  parameters: paletteParams,
  timeoutMs: 60_000,
  output: {
    schema: {
      type: 'object', additionalProperties: false, required: ['ok', 'applied'],
      properties: {
        ok: { type: 'boolean' }, applied: { type: 'boolean' },
        light: { type: 'object' }, dark: { type: 'object' }, contrast: { type: 'object' },
        failed: { type: 'array' }, error: { type: 'string' },
      },
    },
    render: (_a, v) => text(v.ok ? [
      `Светлая: primary ${v.light.primary}, background ${v.light.background}, onPrimary ${v.light.onPrimary}`,
      v.dark ? `Тёмная: primary ${v.dark.primary}, background ${v.dark.background}, onPrimary ${v.dark.onPrimary}` : 'Тёмная тема не запрошена.',
      v.failed?.length ? `Контраст AA: ${v.failed.length} пар не проходят — ${v.failed.map((p) => `${p.mode}:${p.foreground}/${p.background} ${p.ratio}`).join('; ')}` : 'Контраст AA: все пары проходят в обеих темах.',
      v.applied ? 'Палитра записана в проект.' : 'Передайте slug, чтобы записать палитру в проект.',
    ].join('\n') : `Палитра не построена: ${v.error}`),
  },
  async execute(args, exec, ctx) {
    check(args, paletteParams)
    let gen
    try {
      gen = generatePalette({ brand: args.brand, accent: args.accent, background: args.background, mode: args.mode || 'both' })
    } catch (error) {
      return { ok: false, applied: false, error: String(error?.message || error) }
    }
    if (args.slug) {
      const root = await rootOf(ctx, exec, args.root)
      const project = projectAt(root, args.slug)
      project.designSystem = {
        ...(project.designSystem || {}),
        palette: gen.light,
        darkPalette: gen.dark,
        paletteSource: 'brand',
        brand: gen.brand,
        scales: gen.scales,
        updatedAt: new Date().toISOString(),
      }
      writeProject(root, project)
      refreshTokens(root, project)
    }
    const failed = [...failedPairs(gen.contrast, 'light'), ...failedPairs(gen.contrast, 'dark')]
    return { ok: true, applied: Boolean(args.slug), light: gen.light, dark: gen.dark, contrast: gen.contrast, failed }
  },
}


const elementParams = {
  type: 'object', additionalProperties: false, required: ['slug'],
  properties: {
    slug: SLUG, root: ROOT,
    provider: str('Источник: auto учитывает referenceUrls.', { enum: ['auto', 'magicui', 'superdesign'] }),
    query: str('Задача элемента: editorial layout, tabs, card, grid, hero.'),
    item: str('Конкретный slug или прямая ссылка на элемент. Без item плагин сам подбирает и скачивает по query.'),
  },
}

function providerOf(url) {
  const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  return { 'magicui.design': 'magicui', 'superdesign.dev': 'superdesign' }[host] || null
}

async function projectImports(root, project, args, exec) {
  const preferred = project.referenceUrls || []
  const explicitProvider = args.provider && args.provider !== 'auto' ? args.provider : null
  const exact = args.item?.startsWith('https:') ? args.item : null
  const errors = []
  const requests = []
  if (args.item) {
    const provider = exact ? providerOf(exact) : explicitProvider
    if (!provider || (explicitProvider && explicitProvider !== provider)) {
      return { ok: false, imported: [], errors: [{ url: exact || undefined, error: exact
        ? 'Нет адаптера для этой ссылки или она не соответствует выбранному provider.'
        : 'Для короткого имени укажите provider или передайте ссылку.' }] }
    }
    requests.push({ provider, item: args.item, url: exact })
  } else if (preferred.length) {
    for (const [index, url] of preferred.entries()) {
      const provider = providerOf(url)
      if (explicitProvider && provider !== explicitProvider) continue
      if (index >= 12) { errors.push({ url, error: 'Лимит: 12 источников за один автоматический импорт.' }); continue }
      if (!provider) { errors.push({ url, error: 'Нет адаптера; откройте указанный источник для ручного разбора.' }); continue }
      const parsed = new URL(url)
      const catalog = !parsed.search && !parsed.hash && (parsed.pathname === '/' ||
        (provider === 'superdesign' && /^\/design-systems\/?$/.test(parsed.pathname)) ||
        (provider === 'magicui' && /^\/docs(?:\/components)?\/?$/.test(parsed.pathname)))
      if (catalog) {
        requests.push({ provider, query: args.query || project.title, url, limit: preferred.length > 1 ? 1 : 3 })
      } else {
        requests.push({ provider, item: url, url })
      }
    }
  } else {
    const providers = explicitProvider ? [explicitProvider] : ['superdesign', 'magicui']
    for (const [i, provider] of providers.entries()) requests.push({ provider, query: args.query || project.title, limit: explicitProvider ? 3 : 2 - i })
  }
  if (!requests.length && !errors.length) errors.push({ error: 'Для выбранного сервиса нет указанных источников.' })
  const out = await Promise.allSettled(requests.map(request => importElements(dirOf(root, project), { ...request, signal: exec?.signal })))
  const imported = out.flatMap(x => x.status === 'fulfilled' ? x.value.imported : [])
  for (const [i, x] of out.entries()) {
    const { provider, url } = requests[i]
    const tagged = { provider, ...(url ? { url } : {}) }
    if (x.status === 'rejected') errors.push({ ...tagged, error: String(x.reason?.message || x.reason) })
    else if (x.value.errors.length) errors.push(...x.value.errors.map(e => ({ ...e, ...tagged })))
    else if (!x.value.imported.length) errors.push({ ...tagged, error: 'Не нашли примеров по задаче.' })
  }
  return { ok: imported.length > 0, imported, errors }
}

export const elementTool = {
  name: 'design_elements',
  description: 'Самостоятельно найти и скачать реальные элементы: Magic UI исходники React, Superdesign опубликованные превью систем. Запускать при разборе референсов, затем использовать файлы в вариантах; не устанавливает пакеты и не запускает полученный код.',
  timeoutMs: 70_000,
  parameters: elementParams,
  output: {
    schema: {
      type: 'object', additionalProperties: false, required: ['ok', 'imported', 'errors'],
      properties: { ok: { type: 'boolean' }, imported: { type: 'array' }, errors: { type: 'array' } },
    },
    render: (_a, v) => text([
      ...v.imported.map(i => `${i.source}/${i.name} [${i.kind}]: ${i.url} → ${i.files.join(', ')}`),
      ...v.errors.map(e => `${e.url || e.provider || 'Импорт'}: ${e.error}`),
      ...(v.ok ? ['Открой полученные файлы; для source укажи точку применения в проекте, для preview посмотри композицию. Не выдавай превью за исходник.'] : []),
    ].join('\n')),
  },
  async execute(args, exec, ctx) {
    check(args, elementParams)
    const root = await rootOf(ctx, exec, args.root)
    return projectImports(root, projectAt(root, args.slug), args, exec)
  },
}

const sourcesParams = {
  type: 'object', additionalProperties: false,
  properties: {
    query: str('Ниша или задача, под которую ищем референсы.'),
    slug: str('Если указан — снимки кэшируются в references/live/ проекта.'),
    live: str('Живой fetch (по умолчанию) или только локальные выгрузки', { enum: ['yes', 'no'] }),
    root: ROOT,
  },
}

export const sourcesTool = {
  name: 'design_sources',
  description: 'Скачать шесть источников референсов (Superdesign, Magic UI, Hero Prompts, Website Prompts, Design.dev) и разобрать заголовки/описания/ссылки. По умолчанию живой fetch, кэш в references/live/; live=no — только локальные выгрузки.',
  parameters: sourcesParams,
  timeoutMs: 60_000,
  output: {
    schema: {
      type: 'object', additionalProperties: false, required: ['ok'],
      properties: {
        ok: { type: 'boolean' }, query: { type: 'string' }, catalog: { type: 'array' }, local: { type: 'array' }, preferred: { type: 'array' },
        live: { type: 'object' }, cached: { type: 'object' }, guidance: { type: 'array' }, elements: { type: 'object' },
      },
    },
    render: (_a, v) => text([
      v.live
        ? `Живые снимки (${v.live.fetchedAt}):\n${v.live.results.map((r) => `${r.ok ? '✓' : '✗'} ${r.source || r.id}${r.title ? ` — ${r.title}` : ''}${r.ok ? '' : ` (${r.error})`}`).join('\n')}`
        : 'Живой fetch отключён (live=no): только каталог и локальные выгрузки.',
      v.cached ? `Кэш: ${v.cached.dir}/ (${v.cached.files.length} файлов)` : '',
      v.local.length ? `Локально уже есть: ${v.local.map((f) => f.path).join(', ')}` : 'Локальных выгрузок ref-inspect/ нет.',
      ...(v.preferred?.length ? [`Приоритет от заказчика: ${v.preferred.join(', ')}`] : []),
      ...(v.elements ? [elementTool.output.render(null, v.elements)[0].text] : []),
      ...v.guidance.map((g) => `- ${g}`),
    ].filter(Boolean).join('\n')),
  },
  async execute(args, exec, ctx) {
    check(args, sourcesParams)
    const root = await rootOf(ctx, exec, args.root)
    const project = args.slug ? projectAt(root, args.slug) : null
    const base = sourcesFor(root, args.query || '')
    let live = null
    let cached = null
    let elements = null
    if (args.live !== 'no') {
      live = await collectLive(SOURCE_CATALOG, { timeoutMs: 10_000, maxBytes: 256 * 1024 })
      if (project) {
        cached = cacheLive(dirOf(root, project), live)
        elements = await projectImports(root, project, { query: args.query || project.title }, exec)
      }
    }
    return { ok: true, ...base, preferred: project?.referenceUrls || [], live: publicLive(live), cached, ...(elements ? { elements } : {}) }
  },
}

const scaffoldParams = {
  type: 'object', additionalProperties: false, required: ['slug', 'screen', 'kind'],
  properties: {
    slug: SLUG,
    screen: str('Идентификатор экрана: checkout, cart, onboarding.'),
    kind: str('Что создать: скелетон, прототип или визуальный экран', { enum: KINDS }),
    title: str('Заголовок экрана; по умолчанию — идентификатор.'),
    root: ROOT,
  },
}

export const scaffoldTool = {
  name: 'design_scaffold',
  description: 'Создать стартовый HTML скелетона или прототипа на текущем шаге. На visual после выбора направления создаёт только tokens.css, не шаблон финального экрана.',
  parameters: scaffoldParams,
  output: {
    schema: {
      type: 'object', additionalProperties: false, required: ['ok', 'path'],
      properties: { ok: { type: 'boolean' }, path: { type: 'string' }, kind: { type: 'string' }, screen: { type: 'string' }, next: { type: 'string' } },
    },
    render: (_a, v) => text(v.ok ? `Готово: ${v.path}\n${v.next}` : v.next),
  },
  async execute(args, exec, ctx) {
    check(args, scaffoldParams)
    const root = await rootOf(ctx, exec, args.root)
    const project = projectAt(root, args.slug)
    const dir = dirOf(root, project)
    const screen = slugify(args.screen)
    const title = args.title || args.screen
    const blocked = (next) => ({ ok: false, path: '', kind: args.kind, screen, next })
    if (project.status === 'complete' || project.stage !== args.kind) {
      return blocked(`Нельзя создавать ${args.kind} на шаге ${project.stage}. Следуйте design_status.`)
    }
    const previous = { skeleton: 'g0-direction', prototype: 'g1-skeleton', visual: 'g2-prototype' }[args.kind]
    if (!isApproved(project, dir, previous)) return blocked('Предыдущий этап ещё не согласован или его артефакты изменены.')
    if (args.kind === 'visual') {
      if (!selectedDirection(project, dir)) return blocked('Сначала покажите два превью и дождитесь выбора в design_direction.')
      if (!hasDesignSystem(project)) throw new Error('сначала design_resolve или design_palette с slug')
      const path = join(dir, 'tokens.css')
      writeFileSync(path, tokensCss(project, { includeFontImport: false }), 'utf8')
      return { ok: true, path, kind: args.kind, screen, next: 'Шаблон финального HTML не создаётся. Реализуйте static.html, проведите разбор и согласуйте g3-static до моушна. Сохраните существующие сценарии.' }
    }
    const outDir = join(dir, 'screens', screen)
    const path = join(outDir, `${args.kind}.html`)
    if (existsSync(path)) return blocked('Файл уже существует: инструмент не заменяет существующий экран шаблоном.')
    mkdirSync(outDir, { recursive: true })
    writeFileSync(path, templateFor(args.kind, { title, screen, designSystem: project.designSystem }), { encoding: 'utf8', flag: 'wx' })
    if (!project.screens.some((s) => s.id === screen)) {
      project.screens.push({ id: screen, title })
      writeProject(root, project)
    }
    return { ok: true, path, kind: args.kind, screen, next: nextAction(project, dir).text }
  },
}

const handoffParams = { type: 'object', additionalProperties: false, required: ['slug'], properties: { slug: SLUG, root: ROOT } }

export const handoffTool = {
  name: 'design_handoff',
  description: 'Собрать handoff-пакет: DTCG-токены (light и dark), tokens.css с [data-theme="dark"], тему Vuetify 3 (light и dark), HANDOFF.md и QA-чеклист. Только на шаге 9.',
  parameters: handoffParams,
  timeoutMs: 60_000,
  output: {
    schema: {
      type: 'object', additionalProperties: false, required: ['ok'],
      properties: { ok: { type: 'boolean' }, files: { type: 'array' }, failedPairs: { type: 'array' }, path: { type: 'string' }, error: { type: 'string' } },
    },
    render: (_a, v) => text(v.ok ? [
      `Handoff собран: ${v.path}`,
      ...v.files.map((f) => `- handoff/${f}`),
      v.failedPairs.length
        ? `ВНИМАНИЕ: не проходят контраст AA: ${v.failedPairs.map((p) => `${p.mode}:${p.foreground}/${p.background} ${p.ratio}`).join(', ')}`
        : 'Контраст AA: все пары проходят в обеих темах.',
    ].join('\n') : `Handoff не собран: ${v.error}`),
  },
  async execute(args, exec, ctx) {
    check(args, handoffParams)
    const root = await rootOf(ctx, exec, args.root)
    const project = projectAt(root, args.slug)
    const dir = dirOf(root, project)
    if (project.stage !== 'handoff') return { ok: false, error: `handoff собирается на шаге 9, проект на шаге ${project.stage}` }
    if (!hasDesignSystem(project)) return { ok: false, error: 'нет designSystem: вызовите design_resolve или design_palette с slug' }
    const { dir: out, files, contrast } = writeHandoff(dir, project)
    const failed = [...failedPairs(contrast, 'light'), ...failedPairs(contrast, 'dark')]
    project.history.push({ at: new Date().toISOString(), event: 'handoff', files })
    writeProject(root, project)
    return { ok: true, files, failedPairs: failed, path: out }
  },
}

const doctorParams = { type: 'object', additionalProperties: false, properties: { root: ROOT } }

export const doctorTool = {
  name: 'design_doctor',
  description: 'Проверить окружение плагина: база дизайн-системы, навыки, проекты в рабочем пространстве.',
  parameters: doctorParams,
  output: {
    schema: {
      type: 'object', additionalProperties: false, required: ['ok', 'stats', 'skills', 'projects'],
      properties: { ok: { type: 'boolean' }, stats: { type: 'object' }, skills: { type: 'integer' }, projects: { type: 'integer' }, root: { type: 'string' } },
    },
    render: (_a, v) => text(`Окружение: ${v.ok ? 'OK' : 'есть проблемы'}\nБаза: ${Object.entries(v.stats).map(([k, n]) => `${k}=${n}`).join(', ')}\nНавыков: ${v.skills}; проектов: ${v.projects}\nКорень: ${v.root}`),
  },
  async execute(args, exec, ctx) {
    check(args, doctorParams)
    const root = await rootOf(ctx, exec, args.root)
    const s = stats()
    const projectCount = listProjects(root).length
    const ok = s.products > 0 && s.styles > 0 && s.colors > 0 && s.typography > 0
    return { ok, stats: s, skills: readSkills().length, projects: projectCount, root }
  },
}

export const TOOLS = [startTool, listTool, statusTool, advanceTool, gateTool, comparisonTool, directionTool, motionTool, brandTool, visualCheckTool, resolveTool, paletteTool, sourcesTool, elementTool, scaffoldTool, handoffTool, doctorTool]

// Инструменты создаются на контексте плагина: rootOf читает workingDirectory.
export function makeTools(ctx) {
  return TOOLS.map((tool) => ({ ...tool, execute: (args, exec) => tool.execute(args, exec, ctx) }))
}
