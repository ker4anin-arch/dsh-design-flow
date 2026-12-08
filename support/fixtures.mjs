import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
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

export function visualEvidence(dir, screen) {
  writeFileSync(join(dir, 'screens', screen, 'index.html'), '<main><h1>Итог: программа двух дней</h1></main>')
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

export async function prepareVisual(run, root, slug, screen = 'home') {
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
