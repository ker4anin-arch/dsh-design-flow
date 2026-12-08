import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readProject, writeProject } from '../lib/state.js'
import { approveLabel } from '../lib/review.js'

export const exec = { agent: {}, signal: new AbortController().signal }
export const picker = (label) => ({
  get: (name) => name === 'userQuestions' ? {
    ask: async ({ questions: [question] }) => ({
      answers: [{ id: question.id, selected: label === null ? [] : [label || (question.id === 'visual-direction' ? 'A' : approveLabel)] }],
    }),
  } : null,
})

function pngHeader(width = 800, height = 600) {
  const png = Buffer.alloc(33)
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(png)
  png.writeUInt32BE(width, 16)
  png.writeUInt32BE(height, 20)
  return png
}

export function references(dir, urls = ['https://examples.test/a', 'https://examples.test/b']) {
  mkdirSync(join(dir, 'references/evidence'), { recursive: true })
  const records = urls.map((url, i) => {
    const id = i ? 'route' : 'agenda'
    const screenshot = 'references/evidence/' + id + '.png'
    writeFileSync(join(dir, screenshot), pngHeader())
    return { id, url, screenshot, screen: 'Screenshot of example ' + id, observed: 'Observed information hierarchy', take: 'Adapt the visible structure', skip: 'Do not reuse the source branding' }
  })
  writeFileSync(join(dir, 'references/selection.json'), JSON.stringify(records))
  return records
}

export function variants(dir) {
  mkdirSync(join(dir, 'visual'), { recursive: true })
  const common = { productCue: 'Три трека переговоров', typography: 'Шрифт программы форума', assets: 'Оригинальная схема маршрутов', motion: 'Раскрытие выбранного трека', avoid: 'Сетка одинаковых карточек без информационной роли' }
  writeFileSync(join(dir, 'visual/directions.json'), JSON.stringify([
    { ...common, id: 'A', name: 'Деловая программа', layout: 'Редакционный разворот', hero: 'Интерактивная программа двух дней', uses: [{ ref: 'agenda', apply: 'Две колонки для программы двух дней', target: 'agenda' }] },
    { ...common, id: 'B', name: 'Рабочие маршруты', layout: 'Карта с боковой панелью', hero: 'Три направления переговоров и связанные страны', uses: [{ ref: 'route', apply: 'Легенда треков с выбором направления', target: 'route' }] },
  ]))
  writeFileSync(join(dir, 'visual/a.html'), '<main id="agenda"><h1>Программа двух дней</h1></main>')
  writeFileSync(join(dir, 'visual/b.html'), '<main id="route"><h1>Маршруты переговоров</h1></main>')
  for (const id of ['a','b']) for (const [size, width] of [['desktop', 1366], ['mobile', 390]]) {
    writeFileSync(join(dir, 'visual', `${id}-${size}.png`), pngHeader(width, 800))
  }
}

export function staticEvidence(dir, screen) {
  mkdirSync(join(dir, 'visual/static'), { recursive: true })
  writeFileSync(join(dir, 'screens', screen, 'static.html'), '<!doctype html><html><head><title>Статика</title></head><body><main id="agenda"><h1>Итог: программа двух дней</h1></main></body></html>')
  writeFileSync(join(dir, 'visual/static.json'), JSON.stringify({ screens: [{
    id: screen, assets: [], focalPoint: 'Два дня программы перед поясняющими блоками',
    primaryAction: 'Основная кнопка под названием события',
    templateRisk: 'Карточки могли скрыть время сессий',
    revision: 'Заменили карточки одной шкалой времени',
    uses: [{ ref: 'agenda', target: 'agenda', apply: 'Выносим время в левую колонку', skip: 'Не копируем брендинг чужого календаря' }],
    audit: [{ dimension: 'hierarchy', target: 'agenda', issue: 'Название терялось между карточками', fix: 'Вынесли программу в первый содержательный блок' }],
  }] }))
  for (const [size, width] of [['desktop', 1366], ['mobile', 390]]) {
    writeFileSync(join(dir, 'visual', 'static', `${screen}-${size}.png`), pngHeader(width, 850))
  }
}

export function motionEvidence(dir, screen) {
  mkdirSync(join(dir, 'visual/motion'), { recursive: true })
  writeFileSync(join(dir, 'visual/motion.json'), JSON.stringify({
    mode: 'motion', reason: 'Пользователь должен видеть, в каком состоянии раздел после выбора дня.',
    effects: [{ id: 'agenda-switch', screen, target: 'agenda', trigger: 'click', purpose: 'state', durationMs: 180,
      before: 'Видна программа первого дня', after: 'Видна программа второго дня',
      reduced: 'Новый день виден сразу без перемещения', benefit: 'Подтверждает быстрое переключение между днями',
      keyboard: 'Тот же переход доступен с клавиатуры' }],
  }))
  const target = join(dir, 'visual/motion', 'agenda-switch')
  writeFileSync(target + '-before.png', pngHeader(390, 850))
  writeFileSync(target + '-after.png', Buffer.concat([pngHeader(390, 850), Buffer.from([1])]))
  writeFileSync(target + '-reduced.png', pngHeader(390, 850))
  const video = Buffer.alloc(160); Buffer.from('1a45dfa3', 'hex').copy(video)
  writeFileSync(target + '.webm', video)
  writeFileSync(join(dir, 'screens', screen, 'motion.css'), '#agenda { transition: opacity .18s ease-out; } @media (prefers-reduced-motion: reduce) { #agenda { transition: none; } }')
}

export async function finishStatic(run, args, dir, screen) {
  staticEvidence(dir, screen)
  const staticGate = await run('design_gate', { ...args, gate: 'g3-static' })
  if (staticGate.status !== 'approved') throw new Error(staticGate.next)
  writeFileSync(join(dir, 'visual/motion.json'), JSON.stringify({ mode: 'none', reason: 'Движение не добавляет ценности основному действию.' }))
  const motion = await run('design_motion', args)
  if (!motion.ok) throw new Error(motion.next)
}

export function visualEvidence(dir, screen) {
  writeFileSync(join(dir, 'visual/review.md'), 'Desktop 1366: проверена иерархия и программа. Mobile 390: проверена кнопка сценария и перенос строки. Заменили повторяющиеся карточки программой.')
  // Header-only fixtures exercise the dimension check, not a browser render.
  for (const [size, width] of [['desktop', 1366], ['mobile', 390]]) {
    const png = Buffer.alloc(33)
    Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(png)
    png.writeUInt32BE(width, 16)
    png.writeUInt32BE(850, 20)
    writeFileSync(join(dir, 'visual', size + '.png'), png)
  }
}

// These workflows exercise projects created before browser receipts existed.
export function legacyProject(root, slug) {
  const project = readProject(root, slug)
  delete project.visualAuditVersion
  writeProject(root, project)
}

export async function prepareVisual(run, root, slug, screen = 'home') {
  legacyProject(root, slug)
  const dir = join(root, 'design-flow', slug)
  for (const path of ['00-brief.md', '01-audience.md', '02-flows.md']) {
    writeFileSync(join(dir, path), '# Stage output')
    await run('design_advance', { slug, root })
  }
  references(dir)
  await run('design_gate', { slug, root, gate: 'g0-direction' })
  await run('design_advance', { slug, root })
  await run('design_scaffold', { slug, root, screen, kind: 'skeleton' })
  await run('design_gate', { slug, root, gate: 'g1-skeleton' })
  await run('design_advance', { slug, root })
  await run('design_scaffold', { slug, root, screen, kind: 'prototype' })
  await run('design_gate', { slug, root, gate: 'g2-prototype' })
  await run('design_advance', { slug, root })
}
