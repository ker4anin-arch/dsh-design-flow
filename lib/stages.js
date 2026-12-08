// Стадии и гейты. Гейт — это не статус в чате, а условие в данных:
// design_advance не пропустит дальше, пока design_gate не запишет approved.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { digestFiles, selectedDirection } from './review.js'
import { referenceManifest, referenceReview } from './reference-review.js'

export const STAGE_ORDER = ['brief', 'audience', 'paths', 'references', 'skeleton', 'prototype', 'visual', 'qc', 'handoff']

export const STAGES = [
  {
    id: 'brief',
    no: 1,
    title: 'Задача и контекст',
    skills: ['design-brief', 'design-principles'],
    artifacts: ['00-brief.md'],
    gate: null,
    brief: 'Что делаем, для кого, какой результат считается успехом. Записать 00-brief.md.',
  },
  {
    id: 'audience',
    no: 2,
    title: 'ЦА и JTBD',
    skills: ['user-persona', 'jobs-to-be-done'],
    artifacts: ['01-audience.md'],
    gate: null,
    brief: 'Персоны, работы пользователя, барьеры. Записать 01-audience.md.',
  },
  {
    id: 'paths',
    no: 3,
    title: 'Путь пользователя',
    skills: ['user-flow-diagram'],
    artifacts: ['02-flows.md'],
    gate: null,
    brief: 'Экраны, переходы, состояния. Записать 02-flows.md.',
  },
  {
    id: 'references',
    no: 4,
    title: 'Референсы',
    skills: ['competitive-analysis'],
    artifacts: [referenceManifest],
    gate: 'g0-direction',
    brief: 'Открыть примеры из указанных заказчиком сервисов, снять экран, описать приём и адаптацию в references/selection.json. Кэш не считается.',
  },
  {
    id: 'skeleton',
    no: 5,
    title: 'Скелетон экранов',
    skills: ['wireframe-spec', 'layout-grid'],
    artifacts: ['screens/*/skeleton.html'],
    gate: 'g1-skeleton',
    brief: 'Каркас без визуала: зоны, иерархия, сетка, состояния.',
  },
  {
    id: 'prototype',
    no: 6,
    title: 'Прототип',
    skills: ['prototype-strategy', 'visual-hierarchy'],
    artifacts: ['screens/*/prototype.html'],
    gate: 'g2-prototype',
    brief: 'Кликабельный прототип без красоты: переходы и состояния работают.',
  },
  {
    id: 'visual',
    no: 7,
    title: 'Визуал и анимация',
    skills: ['color-system', 'typography-scale', 'animation-principles', 'motion-system'],
    artifacts: ['tokens.css', 'visual/compare.html', 'screens/*/index.html', 'visual/review.md', 'visual/desktop.png', 'visual/mobile.png'],
    gate: 'g3-visual',
    brief: 'Сначала два визуальных направления и выбор заказчика, затем реализация выбранного, браузерный просмотр desktop/mobile и разбор отличий от шаблона.',
  },
  {
    id: 'qc',
    no: 8,
    title: 'Приёмка WCAG',
    skills: ['accessibility-audit', 'critique-color', 'design-qa-checklist'],
    artifacts: ['qc/report.md'],
    gate: 'g4-wcag',
    brief: 'Контраст AA, клавиатура, focus, reduced-motion, 4 ширины. Отчёт в qc/report.md.',
  },
  {
    id: 'handoff',
    no: 9,
    title: 'Handoff',
    skills: ['handoff-spec', 'design-token'],
    artifacts: ['handoff/HANDOFF.md', 'handoff/tokens.json', 'handoff/tokens.css', 'handoff/vuetify-theme.js'],
    gate: 'g5-handoff',
    brief: 'Пакет переноса в реальный стек: токены, карта Vuetify/React, QA-чеклист.',
  },
]

export const GATES = {
  'g0-direction': {
    id: 'g0-direction',
    stage: 'references',
    title: 'Направление дизайна',
    question: 'Направление и референсы верные? Продолжаем в эту сторону?',
    requires: [{ pattern: referenceManifest, min: 1 }],
  },
  'g1-skeleton': {
    id: 'g1-skeleton',
    stage: 'skeleton',
    title: 'Скелетон экранов',
    question: 'Структура экранов верная? Можно переходить к прототипу?',
    requires: [{ pattern: 'screens/*/skeleton.html', min: 1 }],
  },
  'g2-prototype': {
    id: 'g2-prototype',
    stage: 'prototype',
    title: 'Прототип',
    question: 'Сценарий и состояния верные? Можно добавлять визуал?',
    requires: [{ pattern: 'screens/*/prototype.html', min: 1 }],
  },
  'g3-visual': {
    id: 'g3-visual',
    stage: 'visual',
    title: 'Визуал и анимация',
    question: 'Визуальный слой и движение приняты?',
    requires: ['tokens.css', 'visual/compare.html', 'screens/*/index.html', 'visual/review.md', 'visual/desktop.png', 'visual/mobile.png'].map((pattern) => ({ pattern, min: 1 })),
  },
  'g4-wcag': {
    id: 'g4-wcag',
    stage: 'qc',
    title: 'Приёмка WCAG AA',
    question: 'Проверка доступности пройдена? Замечания закрыты?',
    requires: [{ pattern: 'qc/report.md', min: 1 }],
  },
  'g5-handoff': {
    id: 'g5-handoff',
    stage: 'handoff',
    title: 'Handoff',
    question: 'Пакет переноса готов и принят?',
    requires: [
      { pattern: 'handoff/HANDOFF.md', min: 1 },
      { pattern: 'handoff/tokens.json', min: 1 },
      { pattern: 'handoff/tokens.css', min: 1 },
      { pattern: 'handoff/vuetify-theme.js', min: 1 },
    ],
  },
}

export function stageById(id) {
  return STAGES.find((s) => s.id === id)
}

export function stageIndex(id) {
  return STAGE_ORDER.indexOf(id)
}

export function gateOfStage(id) {
  const stage = stageById(id)
  return stage && stage.gate ? GATES[stage.gate] : null
}

export function walk(dir, base = dir, out = []) {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, base, out)
    else if (entry.isFile()) out.push(relative(base, full).split(sep).join('/'))
  }
  return out
}

function globToRegExp(pattern) {
  const escaped = pattern
    .split('/')
    .map((part) => (part === '**' ? '.*' : part.split('*').map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')))
    .join('/')
  return new RegExp(`^${escaped}$`)
}

export function matchingFiles(root, pattern) {
  const re = globToRegExp(pattern)
  return walk(root).filter((p) => re.test(p))
}

export function artifactReport(root) {
  const files = walk(root)
  const report = {}
  for (const stage of STAGES) {
    const entries = []
    for (const pattern of stage.artifacts) {
      const matches = files.filter((p) => globToRegExp(pattern).test(p))
      entries.push({ pattern, count: matches.length, files: matches.slice(0, 8) })
    }
    report[stage.id] = {
      present: entries.length === 0 || entries.every((e) => e.count > 0),
      entries,
    }
  }
  return report
}

export function gateRequirements(root, gateId, project = null) {
  const gate = GATES[gateId]
  if (!gate) return { ok: false, missing: [] }
  const files = walk(root)
  const missing = []
  const reviewed = []
  for (const req of gate.requires) {
    const matches = files.filter((p) => globToRegExp(req.pattern).test(p))
    reviewed.push(...matches)
    if (matches.length < (req.min || 1)) missing.push({ pattern: req.pattern, need: req.min || 1, found: matches.length })
  }
  if (gateId === 'g0-direction') {
    const analysis = referenceReview(root, project?.referenceUrls)
    if (!analysis.ok) missing.push({ pattern: `Разбор референсов: ${analysis.error}`, need: 1, found: 0 })
    else reviewed.push(...analysis.files)
  }
  const screenFile = { 'g1-skeleton': 'skeleton.html', 'g2-prototype': 'prototype.html', 'g3-visual': 'index.html' }[gateId]
  if (screenFile) for (const { id } of project?.screens || []) {
    const pattern = `screens/${id}/${screenFile}`
    if (!files.includes(pattern)) missing.push({ pattern, need: 1, found: 0 })
  }
  if (gateId === 'g3-visual' && !missing.length) {
    for (const [pattern, min, max] of [['visual/desktop.png', 900, Infinity], ['visual/mobile.png', 300, 600]]) {
      const png = readFileSync(join(root, pattern))
      if (png.length < 33 || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
          png.toString('ascii', 12, 16) !== 'IHDR' || png.readUInt32BE(16) < min || png.readUInt32BE(16) > max ||
          png.readUInt32BE(20) < 300) missing.push({ pattern, need: 1, found: 0 })
    }
    const review = readFileSync(join(root, 'visual/review.md'), 'utf8').trim()
    if (review.length < 100) missing.push({ pattern: 'visual/review.md (наблюдения desktop/mobile и что исправили)', need: 1, found: 0 })
  }
  if (missing.length) return { ok: false, missing }
  return { ok: true, missing, files: [...new Set(reviewed)].sort(), digest: digestFiles(root, reviewed) }
}

export function isApproved(project, root, gateId) {
  const decision = project.gates?.[gateId]
  if (decision?.status !== 'approved' || decision.by !== 'human-question' || !decision.digest) return false
  const req = gateRequirements(root, gateId, project)
  return req.ok && req.digest === decision.digest
}

export function nextAction(project, root) {
  if (project.status === 'complete') return { kind: 'done', text: 'Проект завершён: handoff принят.' }
  const stage = stageById(project.stage) || STAGES[0]
  if (stage.id === 'visual' && !selectedDirection(project, root)) {
    return { kind: 'direction', ...(project.visualFeedback ? { feedback: project.visualFeedback } : {}), text: 'Сделать visual/a.html и visual/b.html: тот же контент и CTA, но разные композиция и главный образ. В visual/directions.json записать A/B с id, name, productCue, layout, hero, typography, assets, motion, avoid и uses: [{ref, apply, target}] для переноса приёма из references/selection.json. Снять desktop и mobile каждого, вызвать design_compare, показать visual/compare.html, затем design_direction и дождаться выбора. Не писать финальный index.html.' }
  }
  const gate = stage.gate ? GATES[stage.gate] : null
  if (gate) {
    if (!isApproved(project, root, gate.id)) {
      const req = gateRequirements(root, gate.id, project)
      return {
        kind: 'gate',
        gate: gate.id,
        ...(project.gates?.[gate.id]?.status === 'changes' && project.gates[gate.id].note ? { feedback: project.gates[gate.id].note } : {}),
        text: req.ok
          ? `Открыт гейт «${gate.title}». Показать артефакты заказчику и открыть вопрос через design_gate. Ждать ответа; не переходить автоматически.`
          : `Гейт «${gate.title}» ждёт артефакты: ${req.missing.map((m) => m.pattern).join(', ')}.${gate.id === 'g0-direction' ? ' Приоритет: ' + (project.referenceUrls?.join(', ') || 'реальные примеры из design_sources') + '. Сначала design_elements (или design_sources с query) для загрузки элементов; откройте файлы и заполните selection.json.' : ''}`,
      }
    }
  }
  const missing = stage.artifacts.filter((pattern) => matchingFiles(root, pattern).length === 0)
  if (missing.length) {
    return { kind: 'artifacts', text: `Создать артефакты шага ${stage.no}: ${missing.join(', ')}.` }
  }
  const idx = stageIndex(stage.id)
  if (idx < STAGE_ORDER.length - 1) {
    return { kind: 'advance', text: `Шаг ${stage.no} готов. Вызвать design_advance для перехода на «${STAGES[idx + 1].title}».` }
  }
  return { kind: 'complete', text: 'Все шаги пройдены. Вызвать design_advance, чтобы закрыть проект.' }
}

export function projectSummary(project, root) {
  const report = artifactReport(root)
  const current = stageIndex(project.stage)
  return {
    slug: project.slug,
    title: project.title,
    stage: project.stage,
    stageNo: stageById(project.stage)?.no || 1,
    status: project.status,
    updatedAt: project.updatedAt,
    gates: Object.fromEntries(Object.values(GATES).map((g) => [g.id, isApproved(project, root, g.id) ? 'approved' : project.gates?.[g.id]?.status === 'changes' ? 'changes' : 'pending'])),
    stages: STAGES.map((s) => ({
      id: s.id,
      no: s.no,
      title: s.title,
      gate: s.gate,
      gateStatus: s.gate ? (isApproved(project, root, s.gate) ? 'approved' : project.gates?.[s.gate]?.status === 'changes' ? 'changes' : 'pending') : null,
      done: stageIndex(s.id) < current || (s.id === project.stage && report[s.id].present && (s.gate ? isApproved(project, root, s.gate) : false)),
      artifacts: report[s.id].entries,
    })),
    next: nextAction(project, root),
  }
}
