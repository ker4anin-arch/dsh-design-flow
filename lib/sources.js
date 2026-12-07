// Референсы: каталог источников, живой fetch (по умолчанию) с кэшем в
// references/live/, и локальные выгрузки ref-inspect/ как фолбэк.
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

export const SOURCE_CATALOG = [
  {
    id: 'superdesign',
    url: 'https://superdesign.dev/library?category=all&search=card&selected=pricing-section&tags=ui+component',
    title: 'Superdesign — библиотека секций',
    lookFor: 'Готовые секции (pricing, hero, cards), композиция и плотность.',
    use: 'Когда нужен проверенный блок под задачу: сравнить 2–3 варианта и взять структуру, а не пиксели.',
  },
  {
    id: 'superdesign-systems',
    url: 'https://superdesign.dev/design-systems',
    title: 'Superdesign — дизайн-системы',
    lookFor: 'Токены, типографические шкалы, состояния компонентов.',
    use: 'Когда нужен образец системы, а не отдельного экрана.',
  },
  {
    id: 'magicui',
    url: 'https://magicui.design/docs/components/magic-card',
    title: 'Magic UI — компоненты и анимация',
    lookFor: 'Микроанимации, hover-эффекты, motion-паттерны карточек.',
    use: 'Только после ГЕЙТ-2: движение добавляется к принятому прототипу.',
  },
  {
    id: 'heroprompts',
    url: 'https://heroprompts.io/',
    title: 'Hero Prompts — промпты для героев',
    lookFor: 'Формулировки для генерации hero-блоков, композиция первого экрана.',
    use: 'Когда первый экран не складывается: взять структуру и переписать под продукт.',
  },
  {
    id: 'websiteprompts',
    url: 'https://websiteprompts.ai/',
    title: 'Website Prompts — промпты для сайтов',
    lookFor: 'Паттерны лендингов и секций, порядок блоков.',
    use: 'Когда нужен каркас страницы до визуала.',
  },
  {
    id: 'design-dev',
    url: 'https://design.dev/',
    title: 'Design.dev — инструменты и шаблоны',
    lookFor: 'Правила для агентов, генераторы, проверка результата.',
    use: 'Когда нужно настроить процесс, а не подсмотреть экран.',
  },
]

export function localSources(root) {
  const dir = join(root, 'ref-inspect')
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => {
      const full = join(dir, d.name)
      return { name: d.name, path: relative(root, full), bytes: statSync(full).size }
    })
}

export function publicLive(live) {
  if (!live) return null
  return {
    fetchedAt: live.fetchedAt,
    results: live.results.map(({ html, ...rest }) => ({
      ...rest,
      headings: rest.headings?.slice(0, 12),
      links: rest.links?.slice(0, 20),
      text: rest.text?.slice(0, 1500),
      textTruncated: (rest.text || '').length > 1500,
    })),
  }
}

export function cacheLive(projectDir, live) {
  const dir = join(projectDir, 'references', 'live')
  mkdirSync(dir, { recursive: true })
  const files = []
  const results = live.results.map((result) => {
    const meta = {
      id: result.id,
      url: result.url,
      finalUrl: result.finalUrl,
      source: result.source,
      fetchedAt: result.fetchedAt,
      status: result.status,
      ok: result.ok,
      contentType: result.contentType,
      truncated: result.truncated,
      title: result.title,
      description: result.description,
      headings: result.headings,
      links: result.links,
      text: result.text,
      error: result.error,
    }
    writeFileSync(join(dir, `${result.id}.json`), JSON.stringify(meta, null, 2) + '\n', 'utf8')
    files.push(`${result.id}.json`)
    if (result.html) {
      writeFileSync(join(dir, `${result.id}.html`), result.html, 'utf8')
      files.push(`${result.id}.html`)
    }
    return meta
  })
  writeFileSync(join(dir, 'index.json'), JSON.stringify({ fetchedAt: live.fetchedAt, results }, null, 2) + '\n', 'utf8')
  writeFileSync(join(dir, 'README.md'), `# Живые референсы\n\nСнимки страниц, собранные ${live.fetchedAt}.\n\n- \`index.json\` — сводка: статус, заголовок, описание, заголовки, ссылки.\n- \`<id>.json\` — разбор одной страницы.\n- \`<id>.html\` — исходный HTML (если страница отдалась).\n\nКэш — не замена разбору: модель читает его, выбирает 2–3 референса и фиксирует, что берём.\n`, 'utf8')
  files.push('index.json', 'README.md')
  return { dir: relative(projectDir, dir), files }
}

export function sourcesFor(root, query = '') {
  const local = localSources(root)
  return {
    query,
    catalog: SOURCE_CATALOG,
    local,
    guidance: [
      'По умолчанию design_sources сам скачивает шесть источников и кладёт снимки в references/live/.',
      'Если сеть недоступна — используйте локальные выгрузки ref-inspect/ или web_fetch модели.',
      'Кэш не закрывает гейт. Откройте конкретные экраны из заданных сервисов в браузере, приложите реальные PNG и разбор в references/selection.json.',
      'Сначала примеры от заказчика, потом каталог. Не переносите чужой бренд и оформление целиком; покажите, как адаптируете отдельный приём.',
    ],
  }
}
