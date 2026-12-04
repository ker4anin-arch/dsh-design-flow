// Дизайн-интеллект: BM25 по вендорным CSV ui-ux-pro-max (MIT).
// Никаких дочерних процессов и сети — плагин работает офлайн, внутри Host.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseCsv } from './csv.js'

const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'ui-ux-pro-max')

export const DATASETS = {
  products: { file: 'products.csv', fields: ['Product Type', 'Keywords', 'Key Considerations'] },
  styles: { file: 'styles.csv', fields: ['Style Category', 'Keywords', 'Best For', 'AI Prompt Keywords', 'Aliases'] },
  colors: { file: 'colors.csv', fields: ['Product Type', 'Notes'] },
  typography: { file: 'typography.csv', fields: ['Font Pairing Name', 'Mood/Style Keywords', 'Best For', 'Category'] },
  landing: { file: 'landing.csv', fields: ['Pattern Name', 'Keywords', 'Section Order', 'Conversion Optimization'] },
  motion: { file: 'motion.csv', fields: ['Category', 'Keywords', 'Do', 'Trigger'] },
  ux: { file: 'ux-guidelines.csv', fields: ['Category', 'Issue', 'Description', 'Do', "Don't"] },
  charts: { file: 'charts.csv', fields: ['Data Type', 'Keywords', 'Best Chart Type', 'When to Use'] },
  icons: { file: 'icons.csv', fields: ['Category', 'Icon Name', 'Keywords', 'Best For'] },
  app: { file: 'app-interface.csv', fields: ['Category', 'Issue', 'Keywords', 'Description'] },
  reasoning: { file: 'ui-reasoning.csv', fields: ['UI_Category', 'Anti_Patterns', 'Reasoning', 'Decision_Rules'] },
}

// Русские запросы — нормальный вход для этого плагина, а корпус английский.
// Словарь переводит частые продуктовые и дизайнерские термины до токенизации.
const RU_EN = [
  ['интернет-магазин', 'ecommerce'], ['онлайн-курс', 'online courses'], ['онлайн-курсы', 'online courses'],
  ['тёмная тема', 'dark mode'], ['светлая тема', 'light mode'], ['тёмный режим', 'dark mode'],
  ['служба поддержки', 'support'], ['техподдержка', 'support'], ['личный кабинет', 'account dashboard'],
  ['база знаний', 'knowledge base'], ['электронная коммерция', 'ecommerce'],
  ['недвижимость', 'real estate'], ['бухгалтерия', 'accounting'], ['страхование', 'insurance'],
  ['инвестиции', 'investment'], ['криптовалюта', 'crypto'], ['маркетплейс', 'marketplace'],
  ['фронтенд', 'frontend'], ['бэкенд', 'backend'], ['лендинг', 'landing'], ['портфолио', 'portfolio'],
  ['типографика', 'typography'], ['доступность', 'accessibility'], ['контраст', 'contrast'],
  ['анимация', 'animation'], ['навигация', 'navigation'], ['уведомления', 'notifications'],
  ['подписка', 'subscription'], ['платежи', 'payments'], ['оплата', 'checkout'], ['корзина', 'cart'],
  ['доставка', 'delivery'], ['заказы', 'orders'], ['склад', 'inventory'], ['логистика', 'logistics'],
  ['аналитика', 'analytics'], ['дашборд', 'dashboard'], ['админка', 'admin'], ['отчёты', 'reporting'],
  ['метрики', 'metrics'], ['график', 'chart'], ['таблица', 'table'], ['карточка', 'card'],
  ['кнопка', 'button'], ['форма', 'form'], ['модальное', 'modal'], ['меню', 'menu'], ['поиск', 'search'],
  ['фильтр', 'filter'], ['онбординг', 'onboarding'], ['профиль', 'profile'], ['настройки', 'settings'],
  ['календарь', 'calendar'], ['карта', 'map'], ['чат', 'chat'], ['статистика', 'statistics'],
  ['финтех', 'fintech'], ['финансы', 'finance'], ['банк', 'bank'], ['кредит', 'credit'], ['ипотека', 'mortgage'],
  ['магазин', 'ecommerce'], ['маркетинг', 'marketing'], ['продажи', 'sales'], ['стартап', 'startup'],
  ['образование', 'education'], ['курс', 'course'], ['школа', 'school'], ['здоровье', 'health'],
  ['медицина', 'medical'], ['клиника', 'clinic'], ['аптека', 'pharmacy'], ['фитнес', 'fitness'],
  ['красота', 'beauty'], ['салон', 'salon'], ['ресторан', 'restaurant'], ['кафе', 'cafe'],
  ['отель', 'hotel'], ['путешествие', 'travel'], ['работа', 'job'], ['вакансия', 'job board'],
  ['рекрутинг', 'recruiting'], ['склад', 'inventory'], ['соцсеть', 'social'], ['мессенджер', 'messaging'],
  ['видео', 'video'], ['музыка', 'music'], ['игры', 'gaming'], ['новости', 'news'], ['блог', 'blog'],
  ['агентство', 'agency'], ['платформа', 'platform'], ['сайт', 'website'], ['приложение', 'app'],
  ['мобильное', 'mobile'], ['десктоп', 'desktop'], ['минимализм', 'minimalism'], ['брутализм', 'brutalism'],
  ['стеклянный', 'glassmorphism'], ['неоморфизм', 'neumorphism'], ['сетка', 'grid'], ['шрифт', 'font'],
  ['палитра', 'palette'], ['цвет', 'color'], ['цены', 'pricing'], ['тарифы', 'pricing'],
]

const RU_RE = new RegExp(RU_EN.map(([ru]) => ru).sort((a, b) => b.length - a.length).map((ru) => ru.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gu')
const RU_MAP = new Map(RU_EN)

export function normalizeQuery(text) {
  return String(text || '').toLowerCase().replace(RU_RE, (m) => ` ${RU_MAP.get(m)} `)
}

export function tokenize(text) {
  return normalizeQuery(text).split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 1)
}

function buildIndex(rows, fields) {
  const docs = rows.map((row, i) => {
    const tokens = tokenize(fields.map((f) => row[f] || '').join(' '))
    return { i, row, tokens }
  })
  const df = new Map()
  let total = 0
  for (const d of docs) {
    total += d.tokens.length
    for (const t of new Set(d.tokens)) df.set(t, (df.get(t) || 0) + 1)
  }
  return { docs, df, avg: total / Math.max(1, docs.length), n: docs.length }
}

function rank(index, query, limit) {
  const q = [...new Set(tokenize(query))]
  if (q.length === 0) return []
  const k1 = 1.2
  const b = 0.75
  const scored = index.docs.map((d) => {
    const tf = new Map()
    for (const t of d.tokens) tf.set(t, (tf.get(t) || 0) + 1)
    let score = 0
    for (const term of q) {
      const f = tf.get(term)
      if (!f) continue
      const dfq = index.df.get(term) || 0
      const idf = Math.log(1 + (index.n - dfq + 0.5) / (dfq + 0.5))
      score += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.tokens.length / Math.max(1, index.avg)))
    }
    return { row: d.row, score }
  })
  return scored.filter((s) => s.score > 0).sort((a, b2) => b2.score - a.score).slice(0, limit).map((s) => s.row)
}

let cached = null

export function loadCorpus() {
  if (cached) return cached
  const rows = {}
  const indexes = {}
  for (const [name, def] of Object.entries(DATASETS)) {
    let text = ''
    try {
      text = readFileSync(join(DATA_DIR, def.file), 'utf8')
    } catch {
      text = ''
    }
    rows[name] = text ? parseCsv(text) : []
    indexes[name] = buildIndex(rows[name], def.fields)
  }
  cached = { rows, indexes }
  return cached
}

export function stats() {
  const { rows } = loadCorpus()
  return Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v.length]))
}

const PRIMARY = {
  styles: 'Style Category',
  products: 'Product Type',
  colors: 'Product Type',
  typography: 'Font Pairing Name',
  landing: 'Pattern Name',
  motion: 'Category',
  ux: 'Issue',
  charts: 'Data Type',
  icons: 'Icon Name',
  app: 'Issue',
  reasoning: 'UI_Category',
}

export function search(dataset, query, limit = 5) {
  const { rows, indexes } = loadCorpus()
  const index = indexes[dataset]
  if (!index) throw new Error(`unknown dataset: ${dataset}`)
  const ranked = rank(index, query, limit)
  // Точное имя стиля/продукта важнее частотных совпадений в keywords:
  // иначе «glassmorphism» выигрывают стили, где он лишь упомянут.
  const field = PRIMARY[dataset]
  const norm = normalizeQuery(query).trim()
  const exact = field ? rows[dataset].filter((r) => String(r[field] || '').toLowerCase() === norm) : []
  const out = [...exact]
  for (const row of ranked) if (!out.includes(row)) out.push(row)
  return out.slice(0, limit)
}

export function findRow(dataset, predicate) {
  return loadCorpus().rows[dataset].find(predicate)
}

function pick(rows, fields) {
  if (!rows) return null
  const out = {}
  for (const f of fields) if (rows[f] !== undefined) out[f] = rows[f]
  return out
}

function topStyle(corpus, name) {
  const rows = corpus.rows.styles
  const want = String(name || '').toLowerCase().trim()
  if (!want) return null
  return (
    rows.find((r) => (r['Style Category'] || '').toLowerCase() === want) ||
    rows.find((r) => (r['Style ID'] || '').toLowerCase() === want) ||
    rows.find((r) => (r.Aliases || '').toLowerCase().split('|').map((s) => s.trim()).includes(want)) ||
    rows.find((r) => (r['Style Category'] || '').toLowerCase().includes(want))
  )
}

function productRow(corpus, query, product) {
  const rows = corpus.rows.products
  if (product) {
    const want = String(product).toLowerCase()
    const hit = rows.find((r) => (r['Product Type'] || '').toLowerCase() === want) ||
      rows.find((r) => (r['Product Type'] || '').toLowerCase().includes(want))
    if (hit) return hit
  }
  return rank(corpus.indexes.products, query, 3)[0] || rows[0] || null
}

const SEVERITY_WEIGHT = { Critical: 4, High: 3, Medium: 2, Low: 1 }

// ux-guidelines не размечен по типам продуктов, поэтому выбираем категории
// под задачу и сортируем по severity: продуктовая выдача без этого даёт пусто.
const UX_CATEGORIES = {
  finance: ['Accessibility', 'Data Entry', 'Forms', 'Forms / Accessibility', 'Feedback', 'Navigation', 'Security / Accessibility'],
  dashboard: ['Data Entry', 'Accessibility', 'Feedback', 'Navigation', 'Performance', 'Typography'],
  ecommerce: ['Forms', 'Accessibility', 'Feedback', 'Search', 'Navigation', 'Typography'],
  social: ['Accessibility', 'Interaction', 'Feedback', 'Content', 'Navigation'],
  default: ['Accessibility', 'Forms', 'Feedback', 'Navigation', 'Interaction', 'Typography', 'Performance'],
}

function uxForProduct(corpus, ptype, query) {
  const text = `${ptype} ${query}`.toLowerCase()
  const keys = Object.keys(UX_CATEGORIES).filter((k) => k !== 'default' && text.includes(k))
  const cats = new Set([...(keys.length ? keys.flatMap((k) => UX_CATEGORIES[k]) : []), ...UX_CATEGORIES.default])
  const scored = corpus.rows.ux
    .filter((r) => cats.has(r.Category) || cats.has(r.Category?.split(' / ')[0]))
    .map((r) => ({ r, w: SEVERITY_WEIGHT[r.Severity] || 1, s: rankScore(corpus.indexes.ux, query, r) }))
    .sort((a, b) => (b.w - a.w) || (b.s - a.s))
  return scored.slice(0, 6).map((x) => x.r)
}

function rankScore(index, query, row) {
  const q = [...new Set(tokenize(query))]
  if (!q.length || !row) return 0
  const tokens = index.docs.find((d) => d.row === row)?.tokens || []
  const tf = new Map()
  for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1)
  let score = 0
  for (const term of q) {
    const f = tf.get(term)
    if (!f) continue
    const dfq = index.df.get(term) || 0
    const idf = Math.log(1 + (index.n - dfq + 0.5) / (dfq + 0.5))
    score += idf * (f * 2.2) / (f + 1.2 * (1 - 0.75 + 0.75 * tokens.length / Math.max(1, index.avg)))
  }
  return score
}

function exactOrRank(corpus, dataset, predicate, query) {
  const hit = predicate ? corpus.rows[dataset].find(predicate) : null
  return hit || rank(corpus.indexes[dataset], query, 1)[0] || null
}

// Возвращает полный дизайн-системный ответ. Все строки прослеживаются до
// исходной записи, поэтому в handoff можно сослаться на источник.
export function designSystem(query, options = {}) {
  const corpus = loadCorpus()
  const product = productRow(corpus, query, options.product)
  if (!product) return null
  const ptype = product['Product Type'] || ''

  const styleHint = String(product['Primary Style Recommendation'] || '').split('+')[0].trim()
  const style =
    topStyle(corpus, options.style) ||
    topStyle(corpus, styleHint) ||
    topStyle(corpus, String(product['Secondary Styles'] || '').split(',')[0].trim()) ||
    rank(corpus.indexes.styles, `${ptype} ${query}`, 1)[0] ||
    null

  const palette = exactOrRank(
    corpus,
    'colors',
    (r) => (r['Product Type'] || '').toLowerCase() === ptype.toLowerCase(),
    `${ptype} ${query}`,
  )

  const typography = exactOrRank(
    corpus,
    'typography',
    style ? (r) => (r['Mood/Style Keywords'] || '').toLowerCase().includes((style['Style Category'] || '').toLowerCase()) : null,
    `${ptype} ${style ? style['Style Category'] : ''} ${query}`,
  )

  const landing = exactOrRank(
    corpus,
    'landing',
    (r) => (r['Pattern Name'] || '').toLowerCase() === String(product['Landing Page Pattern'] || '').toLowerCase(),
    `${ptype} ${query}`,
  )

  const motion = rank(corpus.indexes.motion, `${ptype} ${query} motion`, 3)
  const ux = uxForProduct(corpus, ptype, query)
  const charts = rank(corpus.indexes.charts, `${ptype} ${query} chart`, 2)

  const reasoning = exactOrRank(
    corpus,
    'reasoning',
    (r) => (r['UI_Category'] || '').toLowerCase() === ptype.toLowerCase(),
    `${ptype} ${query}`,
  )

  return {
    query,
    product: pick(product, ['Product Type', 'Keywords', 'Primary Style Recommendation', 'Secondary Styles', 'Landing Page Pattern', 'Dashboard Style (if applicable)', 'Color Palette Focus', 'Key Considerations']),
    style: pick(style, ['Style Category', 'Style ID', 'Keywords', 'Primary Colors', 'Secondary Colors', 'Effects & Animation', 'Best For', 'Do Not Use For', 'Performance', 'Accessibility', 'Design System Variables', 'Status']),
    palette: pick(palette, ['Product Type', 'Primary', 'On Primary', 'Secondary', 'On Secondary', 'Accent', 'On Accent', 'Background', 'Foreground', 'Card', 'Card Foreground', 'Muted', 'Muted Foreground', 'Border', 'Destructive', 'On Destructive', 'Ring', 'Notes']),
    typography: pick(typography, ['Font Pairing Name', 'Category', 'Heading Font', 'Body Font', 'Mood/Style Keywords', 'Best For', 'Google Fonts URL', 'CSS Import', 'Notes']),
    landing: pick(landing, ['Pattern Name', 'Section Order', 'Primary CTA Placement', 'Color Strategy', 'Recommended Effects', 'Conversion Optimization']),
    motion: motion.map((r) => pick(r, ['Category', 'Intensity Tier', 'Trigger', 'Duration', 'Easing', 'Do', "Don't", 'Performance Notes'])),
    ux: ux.map((r) => pick(r, ['Category', 'Issue', 'Description', 'Do', "Don't", 'Code Example Good', 'Code Example Bad', 'Severity'])),
    charts: charts.map((r) => pick(r, ['Data Type', 'Best Chart Type', 'When to Use', 'Accessibility Notes', 'Library Recommendation'])),
    reasoning: pick(reasoning, ['UI_Category', 'Recommended_Pattern', 'Style_Priority', 'Color_Mood', 'Typography_Mood', 'Key_Effects', 'Anti_Patterns', 'Decision_Rules']),
  }
}
