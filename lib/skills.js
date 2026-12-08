// Skill-провайдер: регистрирует вендорные SKILL.md в каталог навыков DSH.
// Ранг 600 — «в комплекте»: пользовательский навык с тем же именем выигрывает.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export const KINDS = ['skeleton', 'prototype', 'visual']
export const RANK = 600

const INVOCATION = { modelInvocable: true, userInvocable: true }
const SKILLS_DIR = join(import.meta.dirname, '..', 'skills')

function parse(file) {
  const text = readFileSync(file, 'utf8')
  // CRLF после git checkout на Windows — не ошибка: frontmatter может быть
  // с \r\n, поэтому разделитель терпим к обоим вариантам.
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!m) return null
  const field = (k) => (m[1].match(new RegExp(`^${k}:\\s*(.+)$`, 'm')) || [])[1]?.trim().replace(/^(["'])(.*)\1$/, '$2')
  const name = field('name')
  const description = field('description')
  return name && description ? { name, description, body: text.slice(m[0].length) } : null
}

export function readSkills(dir = SKILLS_DIR) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(dir, d.name, 'SKILL.md')))
    .map((d) => ({ dir: join(dir, d.name), file: join(dir, d.name, 'SKILL.md'), ...parse(join(dir, d.name, 'SKILL.md')) }))
    .filter((s) => s.name)
}

// Дополнение к вендорному тексту: как навык работает внутри пайплайна.
// Не переписываем сам навык — только объясняем контекст плагина.
function addendum(skill) {
  const lines = [
    '',
    '---',
    '',
    '## В плагине design-flow',
    '',
    'Этот навык — один из шагов пайплайна. Состояние проекта ведёт `design-flow`;',
    'не создавайте второй файл состояния и не переписывайте `project.json` вручную.',
    '',
    '- Где мы: `design_status` (slug проекта; если проект один, slug можно опустить).',
    '- Следующий переход: `design_advance` — не пройдёт без approved-гейта.',
    '- Покажите ссылку/превью и кратко сформулируйте вопрос, затем `design_gate` без decision. Ответ в поле запроса сохраняется как правки; не выдавайте комментарий заказчика за согласие. Сообщение в обычном чате учитывайте как обратную связь, но гейт закрывает только ответ в самом запросе.',
    '- Если заказчик указал сервисы или страницы, передайте их URL в referenceUrls при design_start; если названы сервисы из каталога, используйте URL соответствующей страницы. Не подменяйте заданный источник другим.',
    '- Не просите пользователя ходить по библиотеке: сами вызовите design_elements с задачей или выбранным URL. Superdesign даст опубликованное превью, а для точной /library/<slug> также дизайн-спеку, если она есть в официальном зеркале. Magic UI даст исходники React. Проверьте материалы. Не выполняйте автоматически библиотеки или код из внешних источников.',
    '- В references/selection.json запишите два и более открытых примера с URL, названием экрана, PNG и разбором. Если открыть страницу/пример нельзя, прямо сообщите об этом и запросите скриншот или согласованную замену; не выдумывайте наблюдения.',
    '- Палитра и типографика: `design_resolve`; стартовый экран: `design_scaffold`.',
    '',
    'Артефакты шага кладите в папку проекта: `references/`, `screens/<id>/`, `qc/`, `handoff/`.',
    'Гейт проверяет файлы, а не текст в чате. Если нет ответа, не подменяйте этот переход прямой записью в workspace.',
    '',
    '### Визуал: сначала постановка, потом производство',
    'После утверждения прототипа сделайте два HTML-превью первого содержательного экрана с одинаковыми текстом, фактическими данными и CTA. Превью должны различаться композицией и главным образом, а не оттенком. Откройте оба в браузере; покажите заказчику оба варианта и назовите различия.',
    'Создайте visual/a.html, visual/b.html и visual/directions.json; формат в docs/VISUAL.md. Для каждого варианта поле uses: [{ref, apply, target}]; ref из согласованного selection.json, target — id блока в HTML, apply — что перенесли. Снимите a-desktop, a-mobile, b-desktop, b-mobile PNG в visual/. Вызовите design_compare и покажите visual/compare.html. Затем design_direction: текстовые правки выполнить и показать повторно; не считать их выбором варианта. До выбора не пишите финальную вёрстку, после выбора не меняйте пользовательский маршрут без согласования.',
    'Каждый приём должен быть нужен этой задаче: герой показывает смысл, типографика отделяет действие от справки, движение сообщает о смене состояния. Перекраска карточек, сетка/свечение, декоративные цифры и бегущая строка не являются концепцией. Если главный образ подходит другой отрасли при замене названия, переделайте.',
    'Не добавляйте неподтверждённые цифры и партнёров как факты. У ключевого заголовка и CTA не должно быть зависимости от загрузки шрифта, сети или анимации.',
    'Откройте итог при ширине 1366 и 390 и проверьте reduced motion, понятность первого экрана, иерархию, действие и сохранение сценариев прототипа. Запишите наблюдения и исправления, положите реальные снимки visual/desktop.png и visual/mobile.png. Без данных не отмечайте визуал проверенным.',

  ]
  return lines.join('\n') + '\n'
}

export function createSkillProvider(dir = SKILLS_DIR) {
  const candidate = (s) => ({
    name: s.name,
    description: s.description,
    path: s.file,
    invocation: INVOCATION,
    source: 'bundled',
    provider: 'design-flow',
    rank: RANK,
    locator: s.dir,
    resourceBase: { kind: 'directory', path: s.dir },
  })
  return {
    name: 'design-flow',
    async list() {
      return readSkills(dir).map(candidate)
    },
    async get(c) {
      const s = readSkills(dir).find((x) => x.dir === c.locator && x.name === c.name)
      if (!s) return undefined
      const content = s.body.replaceAll('<SKILL_ROOT>', s.dir) + addendum(s)
      const { rank, locator, ...summary } = candidate(s)
      return { ...summary, content }
    },
  }
}
