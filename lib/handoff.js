// Handoff: дизайн-система проекта → DTCG-токены, CSS-переменные (светлая и
// тёмная), тема Vuetify 3 и документ переноса. Контраст считается, а не
// оценивается на глаз; тёмная палитра генерируется из бренд-цвета.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bestOn, contrastRatio, normalizeHex } from './color.js'
import { report } from './palette.js'

export { contrastRatio, normalizeHex } from './color.js'

const SPACING = [0, 1, 2, 3, 4, 6, 8, 12, 16, 24]
const RADII = [0, 4, 8, 12, 16, 999]
const FONT_SIZES = [12, 14, 16, 18, 20, 24, 30, 36, 48, 60]
const DURATIONS = [100, 150, 200, 300, 500]
const EASINGS = {
  standard: 'cubic-bezier(0.2, 0, 0, 1)',
  enter: 'cubic-bezier(0, 0, 0.2, 1)',
  exit: 'cubic-bezier(0.4, 0, 1, 1)',
}

function normalizePalette(palette) {
  const out = {}
  for (const [k, v] of Object.entries(palette || {})) {
    const hex = normalizeHex(v)
    if (hex) out[k] = hex
  }
  out.link = out.link || out.primary
  out.success = out.success || '#15803D'
  out.warning = out.warning || '#B45309'
  out.onSuccess = out.onSuccess || bestOn(out.success)
  out.onWarning = out.onWarning || bestOn(out.warning)
  out.onPrimary = out.onPrimary || bestOn(out.primary)
  out.onSecondary = out.onSecondary || bestOn(out.secondary)
  out.onAccent = out.onAccent || bestOn(out.accent)
  out.onDestructive = out.onDestructive || bestOn(out.destructive)
  return out
}

export function projectDesignSystem(project) {
  const ds = project.designSystem
  if (!ds || !ds.palette) throw new Error('у проекта нет designSystem: сначала design_resolve или design_palette с slug')
  return {
    productType: ds.productType || 'Product',
    style: ds.style || 'Custom palette',
    styleId: ds.styleId || null,
    palette: normalizePalette(ds.palette),
    darkPalette: ds.darkPalette ? normalizePalette(ds.darkPalette) : null,
    fonts: {
      heading: ds.fonts?.heading || 'Inter',
      body: ds.fonts?.body || 'Inter',
      url: ds.fonts?.url || null,
      import: ds.fonts?.import || null,
    },
    typographyName: ds.typographyName || '—',
    landing: ds.landing || '—',
    motion: Array.isArray(ds.motion) ? ds.motion : [],
    antiPatterns: ds.antiPatterns || '—',
    ux: Array.isArray(ds.ux) ? ds.ux : [],
    paletteSource: ds.paletteSource || 'dataset',
    brand: ds.brand || ds.palette?.primary || null,
  }
}

function colorGroup(palette) {
  const group = {}
  for (const [k, v] of Object.entries(palette)) {
    group[k.replace(/([A-Z])/g, '-$1').toLowerCase()] = { $value: v, $type: 'color' }
  }
  return group
}

export function buildTokens(project) {
  const ds = projectDesignSystem(project)
  const color = colorGroup(ds.palette)
  const dimension = {}
  SPACING.forEach((n, i) => { dimension[`space-${i}`] = { $value: `${n * 4}px`, $type: 'dimension' } })
  RADII.forEach((n) => { dimension[`radius-${n}`] = { $value: `${n}px`, $type: 'dimension' } })
  const duration = {}
  DURATIONS.forEach((n) => { duration[`duration-${n}`] = { $value: `${n}ms`, $type: 'duration' } })
  const font = {
    family: { $type: 'fontFamily', heading: { $value: ds.fonts.heading }, body: { $value: ds.fonts.body } },
    size: { $type: 'dimension', ...Object.fromEntries(FONT_SIZES.map((n) => [`text-${n}`, { $value: `${n}px` }])) },
    weight: { $type: 'fontWeight', regular: { $value: 400 }, medium: { $value: 500 }, semibold: { $value: 600 }, bold: { $value: 700 } },
    lineHeight: { $type: 'number', heading: { $value: 1.25 }, body: { $value: 1.5 } },
  }
  const easing = { $type: 'cubicBezier', ...Object.fromEntries(Object.entries(EASINGS).map(([k, v]) => [k, { $value: v }])) }
  const tokens = {
    $description: `${project.title} — design tokens (design-flow)`,
    color,
    dimension,
    duration,
    font,
    easing,
  }
  if (ds.darkPalette) tokens.colorDark = colorGroup(ds.darkPalette)
  return tokens
}

function cssVars(palette) {
  const lines = []
  for (const [k, v] of Object.entries(palette)) lines.push(`  --color-${k.replace(/([A-Z])/g, '-$1').toLowerCase()}: ${v};`)
  return lines
}

export function tokensCss(project, { includeFontImport = true } = {}) {
  const ds = projectDesignSystem(project)
  const lines = []
  if (includeFontImport && ds.fonts.import) lines.push(ds.fonts.import, '')
  lines.push(':root {', `  /* ${project.title}: ${ds.style} (light) */`, ...cssVars(ds.palette))
  lines.push(`  --font-heading: '${ds.fonts.heading}', ui-sans-serif, system-ui, sans-serif;`)
  lines.push(`  --font-body: '${ds.fonts.body}', ui-sans-serif, system-ui, sans-serif;`)
  SPACING.forEach((n, i) => lines.push(`  --space-${i}: ${n * 4}px;`))
  RADII.forEach((n) => lines.push(`  --radius-${n}: ${n}px;`))
  FONT_SIZES.forEach((n) => lines.push(`  --text-${n}: ${n}px;`))
  for (const [k, v] of Object.entries(EASINGS)) lines.push(`  --ease-${k}: ${v};`)
  DURATIONS.forEach((n) => lines.push(`  --duration-${n}: ${n}ms;`))
  lines.push('}', '')
  if (ds.darkPalette) {
    lines.push('[data-theme="dark"] {', `  /* ${project.title}: тёмная тема */`, ...cssVars(ds.darkPalette), '}', '')
  }
  lines.push('@media (prefers-reduced-motion: reduce) {')
  lines.push('  :root { --duration-100: 0.01ms; --duration-150: 0.01ms; --duration-200: 0.01ms; --duration-300: 0.01ms; --duration-500: 0.01ms; }')
  lines.push('}')
  lines.push('')
  lines.push('/* Фокус: не убирать контур без замены. */')
  lines.push(':where(a, button, input, select, textarea, [tabindex]):focus-visible {')
  lines.push('  outline: 2px solid var(--color-ring, var(--color-primary));')
  lines.push('  outline-offset: 2px;')
  lines.push('}')
  return lines.join('\n') + '\n'
}

function themeColors(p) {
  return {
    background: p.background,
    surface: p.card,
    'on-background': p.foreground,
    'on-surface': p.foreground,
    primary: p.primary,
    'on-primary': p.onPrimary,
    secondary: p.secondary,
    'on-secondary': p.onSecondary,
    accent: p.accent,
    'on-accent': p.onAccent,
    error: p.destructive,
    'on-error': p.onDestructive,
    info: p.primary,
    'on-info': p.onPrimary,
    success: p.success,
    'on-success': p.onSuccess,
    warning: p.warning,
    'on-warning': p.onWarning,
  }
}

function themeVariables(p) {
  return {
    'border-color': p.border,
    'border-opacity': 1,
    'high-emphasis-opacity': 0.87,
    'medium-emphasis-opacity': 0.6,
    'disabled-opacity': 0.38,
  }
}

function jsObject(value) {
  return JSON.stringify(value, null, 4).replace(/"([^"]+)":/g, (m, k) => (/^[a-zA-Z_$][\w$]*$/.test(k) ? `${k}:` : `'${k}':`))
}

export function vuetifyTheme(project) {
  const ds = projectDesignSystem(project)
  const light = { dark: false, colors: themeColors(ds.palette), variables: themeVariables(ds.palette) }
  const dark = ds.darkPalette ? { dark: true, colors: themeColors(ds.darkPalette), variables: themeVariables(ds.darkPalette) } : null
  return `// ${project.title} — карта токенов design-flow в тему Vuetify 3.
// Подключение: createVuetify({ theme: { defaultTheme: 'light', themes: designFlowTheme } })
export const light = ${jsObject(light)}
${dark ? `export const dark = ${jsObject(dark)}\n` : ''}
export const designFlowTheme = { light${dark ? ', dark' : ''} }
`
}

export function contrastReport(project) {
  const ds = projectDesignSystem(project)
  return { ...report(ds.palette), dark: ds.darkPalette ? report(ds.darkPalette) : null }
}

function table(rows, header) {
  return [`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n')
}

function contrastTable(pairs) {
  return table(pairs.map((p) => [
    p.label,
    `\`${p.foreground}\` на \`${p.background}\``,
    p.ratio === null ? '—' : p.ratio.toFixed(2),
    String(p.threshold),
    p.pass ? 'OK' : 'FAIL',
  ]), ['Пара', 'Токены', 'Контраст', 'Нужно', 'Статус'])
}

export function handoffDoc(project, contrast) {
  const ds = projectDesignSystem(project)
  const all = [...contrast.text, ...contrast.ui, ...(contrast.dark ? [...contrast.dark.text, ...contrast.dark.ui] : [])]
  const failed = all.filter((p) => !p.pass)
  const lightRows = [...contrast.text, ...contrast.ui]
  const motionRows = (ds.motion.length ? ds.motion : [{ Category: 'Hover', Duration: '150-200ms', Easing: 'ease-out' }]).map((m) => [
    m.Category || m.category || '—',
    m.Duration || m.duration || '—',
    m.Easing || m.easing || '—',
  ])
  const uxRows = ds.ux.slice(0, 6).map((u) => [u.Issue || u.issue || '—', u.Severity || u.severity || '—', (u.Do || u.do || '').slice(0, 120)])
  const paletteRows = (palette) => table(Object.entries(palette).map(([k, v]) => [k, v]), ['Токен', 'HEX'])

  return `# Handoff — ${project.title}

- **Slug:** \`${project.slug}\`
- **Стек:** \`${project.stack?.framework || 'vue3-vuetify'}\`
- **Стиль:** ${ds.style}${ds.styleId ? ` (\`${ds.styleId}\`)` : ''}
- **Тип продукта:** ${ds.productType}
- **Палитра:** ${ds.paletteSource === 'brand' ? `сгенерирована из бренд-цвета ${ds.brand}` : 'из базы ui-ux-pro-max'}
- **Тёмная тема:** ${ds.darkPalette ? 'сгенерирована' : 'нет'}
- **Шрифтовая пара:** ${ds.fonts.heading} / ${ds.fonts.body}
- **Лендинг-паттерн:** ${ds.landing}
- **Собрано:** ${new Date().toISOString()}

## Что переносим

| Файл | Назначение |
|---|---|
| \`handoff/tokens.json\` | W3C DTCG-токены: \`color\` (light) и \`colorDark\` |
| \`handoff/tokens.css\` | CSS-переменные \`:root\` + \`[data-theme="dark"]\`, focus-visible, reduced-motion |
| \`handoff/vuetify-theme.js\` | Готовая тема Vuetify 3: \`light\` и \`dark\` |
| \`handoff/HANDOFF.md\` | Этот документ: карта, доступность, движение |
| \`handoff/QA-CHECKLIST.md\` | Приёмка после переноса |

## Палитра (light)

${paletteRows(ds.palette)}

${ds.darkPalette ? `## Палитра (dark)

${paletteRows(ds.darkPalette)}` : ''}

## Типографика

- Заголовки: **${ds.fonts.heading}**
- Текст: **${ds.fonts.body}**
- Шкала: ${FONT_SIZES.join(', ')} px; межстрочный: 1.25 для заголовков, 1.5 для текста.
- Максимальная длина строки: 60–75 символов.

## Подключение в Vue 3 + Vuetify 3

\`\`\`js
// main.js
import { createVuetify } from 'vuetify'
import { designFlowTheme } from './design-flow/vuetify-theme.js'
import './design-flow/tokens.css'

const vuetify = createVuetify({
  theme: { defaultTheme: 'light', themes: designFlowTheme },
})
\`\`\`

Тема переключается \`data-theme="dark"\` на \`<html>\` для CSS-переменных и \`vuetify.theme.global.name = 'dark'\` для компонентов. Обе темы собраны из одних токенов: не заводите второй набор переменных.

## React (если проект на React)

\`tokens.css\` подключается как обычный CSS. Для движения используется \`motion\`: длительности и кривые берутся из \`tokens.json\`, а при \`prefers-reduced-motion: reduce\` анимация отключается и сразу рендерится конечное состояние.

## Доступность (WCAG AA)

### Светлая тема

${contrastTable(lightRows)}

${ds.darkPalette && contrast.dark ? `### Тёмная тема

${contrastTable([...contrast.dark.text, ...contrast.dark.ui])}

` : ''}${failed.length ? `> **Есть непройденные пары (${failed.length}).** Не выпускайте их в прод: подберите текст или фон, не подгоняйте отчёт.` : '> Все пары проходят порог AA в обеих темах. Перепроверьте на реальных компонентах и данных.'}

Обязательные правила:
- Фокус видим у всех интерактивных элементов (\`:focus-visible\`), контур не убирается без замены.
- Клавиатура: порядок табуляции совпадает с визуальным, ловушек фокуса нет.
- Семантика: \`header/nav/main/footer\`, один \`h1\`, заголовки по уровням.
- Иконки-эмодзи не используются как элементы управления; у иконочных кнопок есть доступное имя.
- Смысл не передаётся только цветом: добавляйте текст, иконку или паттерн.
- \`prefers-reduced-motion\`: движение отключается, конечное состояние остаётся.
- Обе темы проверяются отдельно: контраст в светлой не гарантирует контраст в тёмной.

## Движение

${table(motionRows, ['Категория', 'Длительность', 'Кривая'])}

- Анимируются \`transform\` и \`opacity\`; ширина, высота и отступы — нет.
- Hover-подъём ≤ 2px, длительность 150–200ms.
- Вход 200–300ms, выход 150–200ms.
- Уважать \`prefers-reduced-motion\`; никакой анимации, которая блокирует действие.

## UX-правила под этот продукт

${uxRows.length ? table(uxRows, ['Правило', 'Severity', 'Что делать']) : '—'}

Антипаттерны из базы: ${ds.antiPatterns}

## Ограничения

- Тёмная палитра сгенерирована алгоритмически из бренд-цвета: проверьте, что она сохраняет характер бренда, и поправьте вручную, если нужно.
- Если палитра взята из базы, тёмная тема тоже строится из её primary — исходной тёмной палитры в базе нет.
- Иконки не входят в пакет: выберите библиотеку (Lucide/Phosphor) и зафиксируйте размеры.
- Тексты — черновые; перед продом нужна вычитка и локализация.
- Данные в прототипе статичные; контракты API — вне этого пакета.

## Приёмка

Пройдите \`handoff/QA-CHECKLIST.md\` на реальном билде, а не на прототипе. Гейт \`g5-handoff\` закрывается после этого.
`
}

export function qaChecklist(project) {
  const ds = projectDesignSystem(project)
  return `# QA-чеклист — ${project.title}

Отмечайте только то, что проверено на реальном билде.

## Контраст
- [ ] Светлая тема: текст на фоне ≥ 4.5:1 (крупный ≥ 3:1); проверено инструментом, не на глаз.
- [ ] Тёмная тема: тот же порог проверен отдельно.
- [ ] UI-границы и кольцо фокуса ≥ 3:1 к соседнему цвету в обеих темах.
- [ ] Состояния hover/active/disabled сохраняют читаемость.

## Клавиатура
- [ ] Все действия доступны с клавиатуры.
- [ ] Порядок табуляции совпадает с визуальным.
- [ ] Фокус видим и не обрезается контейнером.
- [ ] Модалки удерживают фокус и закрываются по Escape.

## Семантика
- [ ] \`header/nav/main/footer\`, один \`h1\`, уровни заголовков без пропусков.
- [ ] Иконочные кнопки имеют доступное имя.
- [ ] Декоративные изображения \`aria-hidden\`, информативные — с alt.
- [ ] Ошибки формы связаны с полями (\`aria-describedby\`), есть сводка ошибок.

## Формы
- [ ] Ошибки не стираются при исправлении другого поля.
- [ ] Введённые данные сохраняются после ошибки.
- [ ] Есть предупреждение о несохранённых изменениях.

## Движение
- [ ] \`prefers-reduced-motion\` отключает анимацию.
- [ ] Анимация не блокирует действие и не мешает чтению.
- [ ] Нет анимации layout-свойств (width/height/margin).

## Темы
- [ ] Переключение light/dark не теряет состояние и фокус.
- [ ] Нет вспышки неверной темы при загрузке (тема ставится до первого рендера).
- [ ] Изображения и иллюстрации читаемы в обеих темах.

## Адаптив
- [ ] 375px, 768px, 1024px, 1440px — без обрезки и горизонтального скролла.
- [ ] Тач-цели ≥ 44×44px.
- [ ] Длинные заголовки и токены переносятся, а не обрезаются.

## Контент
- [ ] Нет эмодзи вместо иконок.
- [ ] Тексты вычитаны; числа и даты в одном формате.
- [ ] Язык страницы указан (\`lang\`).

## Токены
- [ ] Нет hex-литералов в компонентах — только \`var(--color-…)\`.
- [ ] Палитра: ${Object.entries(ds.palette).slice(0, 6).map(([k, v]) => `${k} ${v}`).join(', ')}.
${ds.darkPalette ? `- [ ] Тёмная палитра: ${Object.entries(ds.darkPalette).slice(0, 6).map(([k, v]) => `${k} ${v}`).join(', ')}.` : ''}
`
}

export function writeHandoff(root, project) {
  const dir = join(root, 'handoff')
  mkdirSync(dir, { recursive: true })
  const tokens = buildTokens(project)
  const contrast = contrastReport(project)
  const files = {
    'tokens.json': JSON.stringify(tokens, null, 2) + '\n',
    'tokens.css': tokensCss(project),
    'vuetify-theme.js': vuetifyTheme(project),
    'HANDOFF.md': handoffDoc(project, contrast),
    'QA-CHECKLIST.md': qaChecklist(project),
  }
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body, 'utf8')
  return { dir, files: Object.keys(files), contrast, tokens }
}

export function hasDesignSystem(project) {
  return Boolean(project?.designSystem?.palette)
}

export function handoffExists(root) {
  return ['HANDOFF.md', 'tokens.json', 'tokens.css', 'vuetify-theme.js'].every((f) => existsSync(join(root, 'handoff', f)))
}
