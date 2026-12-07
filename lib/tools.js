// Инструменты плагина. Они исполняются в Host-процессе и работают с реальным
// рабочим пространством сессии: гейты и артефакты проверяются по файлам.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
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
  if (existsSync(file)) writeFileSync(file, tokensCss(project), 'utf8')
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
    if (args.screens) {
      project.screens = args.screens.split(',').map((s) => ({ id: slugify(s.trim()), title: s.trim() })).filter((s) => s.id)
      writeProject(root, project)
    }
    if (requiredReferences.length) {
      project.referenceUrls = requiredReferences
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
    properties: { ok: { type: 'boolean' }, gate: { type: 'string' }, status: { type: 'string' }, next: { type: 'string' }, missing: { type: 'array' } },
  },
  render: (_a, v) => text(`Гейт ${v.gate}: ${v.status}. ${v.next || ''}`),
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
    const direction = gate.id === 'g3-visual' ? selectedDirection(project, dir) : null
    if (gate.id === 'g3-visual' && !direction) return pending('Сначала design_direction: покажите оба варианта и дождитесь выбора.')
    const req = gateRequirements(dir, gate.id, project)
    if (!req.ok) return pending(`Подготовьте: ${req.missing.map((m) => m.pattern).join(', ')}`, req.missing)
    const refs = gate.id === 'g0-direction' ? referenceReview(dir, project.referenceUrls).refs || [] : []
    const picked = await askHuman(ctx, exec, {
      id: gate.id,
      question: gate.question,
      header: gate.title,
      detail: [project.title, direction && `Направление: ${direction.name}`, args.note, ...refs.map((r) => `${r.url} · ${r.screen}\nБерём: ${r.take}\nНе переносим: ${r.skip}`), ...req.files.map((file) => `- ${file}`)].filter(Boolean).join('\n'),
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
    const status = picked === approveLabel ? 'approved' : 'changes'
    const at = new Date().toISOString()
    current.gates[gate.id] = { status, at, by: 'human-question', digest: fresh.digest, note: null }
    current.history.push({ at, event: 'gate', gate: gate.id, status, by: 'human-question', digest: fresh.digest })
    writeProject(root, current)
    return { ok: true, gate: gate.id, status, next: status === 'approved' ? 'Можно вызвать design_advance.' : 'Не переходить. Уточнить, что исправить, показать новую версию и спросить снова.' }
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
    const variants = visualDirections(dir, project.referenceUrls)
    if (!variants.ok) return result('pending', variants.error)
    const picked = await askHuman(ctx, exec, {
      id: 'visual-direction',
      question: 'Какой визуальный вариант развивать?',
      header: 'Выбор визуального направления',
      detail: variants.candidates.map((c) => `${c.id}. ${c.name} (visual/${c.id.toLowerCase()}.html)\n${c.layout}\n${c.hero}\n${c.uses.map((u) => `${u.ref}: ${u.apply}`).join('\n')}`).join('\n\n'),
      options: [...variants.candidates.map((c) => ({ label: c.id, description: c.name })), { label: chooseAgain }],
    })
    if (!picked) return result('pending', 'Нет подтверждённого ответа. Не писать финальный экран.')
    const current = projectAt(root, args.slug)
    const latest = visualDirections(dir, current.referenceUrls)
    if (current.stage !== 'visual' || current.status !== 'in_progress' || current.updatedAt !== project.updatedAt ||
        !latest.ok || latest.digest !== variants.digest || !isApproved(current, dir, 'g2-prototype')) {
      return result('pending', 'Во время вопроса изменились артефакты или проект. Показать и согласовать текущую версию.')
    }
    const at = new Date().toISOString()
    current.visualDirection = picked === chooseAgain ? null : { id: picked, digest: latest.digest, at }
    current.gates['g3-visual'] = { status: 'pending', at: null, by: null, note: null }
    current.history.push({ at, event: 'visual-direction', id: current.visualDirection?.id || null, by: 'human-question' })
    writeProject(root, current)
    return picked === chooseAgain
      ? result('changes', 'Подготовить заново два разных варианта, не писать финальный экран.', true)
      : result('approved', `Делать вариант ${picked}, сохраняя сценарий прототипа. Перед показом открыть результат на desktop и mobile и записать visual/review.md.`, true)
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
  const required = project.referenceUrls || []
  const explicitProvider = args.provider && args.provider !== 'auto'
  const itemProvider = args.item?.startsWith('https:') ? providerOf(args.item) : null
  if (args.item?.startsWith('https:') && !itemProvider) return { ok: false, imported: [], errors: [{ error: 'По этой ссылке нет поддерживаемого адаптера импорта.' }] }
  if (args.item && !itemProvider && !explicitProvider) return { ok: false, imported: [], errors: [{ error: 'Для короткого имени укажите provider или передайте ссылку.' }] }
  const providers = explicitProvider ? [args.provider] : itemProvider ? [itemProvider]
    : required.length ? [...new Set(required.map(providerOf).filter(Boolean))] : ['superdesign', 'magicui']
  if (!providers.length) return { ok: false, imported: [], errors: [{ error: 'Для указанных сервисов нет адаптера. Автоматической подмены каталога не будет.' }] }
  const requests = providers.flatMap(provider => {
    const specific = required.filter(url => providerOf(url) === provider).flatMap(url => {
      try { return [elementSource(provider, url)] } catch { return [] }
    })
    if (args.item) return [{ provider, item: args.item }]
    return specific.length ? specific.slice(0, 4).map(item => ({ provider, item })) : [{ provider, query: args.query }]
  })
  const out = await Promise.allSettled(requests.map(request => importElements(dirOf(root, project), { ...request, signal: exec?.signal })))
  const imported = out.flatMap(x => x.status === 'fulfilled' ? x.value.imported : [])
  const errors = out.flatMap((x, i) => x.status === 'rejected'
    ? [{ provider: requests[i].provider, error: String(x.reason?.message || x.reason) }]
    : x.value.errors.length ? x.value.errors.map(e => ({ ...e, provider: requests[i].provider }))
      : x.value.imported.length ? [] : [{ provider: requests[i].provider, error: 'Не нашли подходящих примеров по запросу.' }])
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
      ...v.errors.map(e => `${e.provider || 'Импорт'}: ${e.error}`),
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
        if (args.query) elements = await projectImports(root, project, { query: args.query }, exec)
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
      writeFileSync(path, tokensCss(project), 'utf8')
      return { ok: true, path, kind: args.kind, screen, next: 'Шаблон финального HTML не создаётся. Реализуйте выбранное направление и сохраните существующие сценарии.' }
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

export const TOOLS = [startTool, listTool, statusTool, advanceTool, gateTool, directionTool, resolveTool, paletteTool, sourcesTool, elementTool, scaffoldTool, handoffTool, doctorTool]

// Инструменты создаются на контексте плагина: rootOf читает workingDirectory.
export function makeTools(ctx) {
  return TOOLS.map((tool) => ({ ...tool, execute: (args, exec) => tool.execute(args, exec, ctx) }))
}
