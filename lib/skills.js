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
    '- Если заказчик задал бренд-правила, включите brandRules=required или design_brand action=require. Создайте локальный brand/profile.json с точными цитатами и утверждёнными версиями источников; каталог названий не является нормой. Бренд партнёра не наследует core/инварианты другого владельца.',
    '- На QA проверьте WCAG отдельно. Для бренда получите список через design_brand, сопоставьте каждый пункт с фактическим экраном или CSS и сохраните qc/brand-review.json. Не заменяйте отсутствующий гайд догадками. При конфликте источников запросите решение. Локальные гайды не коммитьте и не пересылайте.',
    '- Для новых проектов кадры снимает design_visual_check. Подготовьте visual/audit-plan.json с одним измеримым действием на экран и ожидаемым результатом. Не создавайте PNG вместо браузерной записи. На шаге visual: directions → static → final; в QA: phase=qc. Блокеры исправлять, а не просить согласие вместо доказательства.',
    '- Для визуального ревью вызовите design_visual_check phase=inspect auditPhase=static на vision-маршруте. Сравните полученные изображения и референс: найдите самый слабый участок, назовите конкретный блок, укажите, что изменить. Если маршрут не видит картинки, используйте ручной просмотр или независимого Code/vision-ревьюера с этими файлами. Не делайте выводов о композиции из текста отчёта.',
    '- Палитра и типографика: `design_resolve`; стартовый экран: `design_scaffold`.',
    '',
    'Артефакты шага кладите в папку проекта: `references/`, `screens/<id>/`, `qc/`, `handoff/`.',
    'Гейт проверяет файлы, а не текст в чате. Если нет ответа, не подменяйте этот переход прямой записью в workspace.',
    '',
    '### Визуал: сначала постановка, потом производство',
    'После утверждения прототипа сделайте два HTML-превью первого содержательного экрана с одинаковыми текстом, фактическими данными и CTA. Превью должны различаться композицией и главным образом, а не оттенком. Откройте оба в браузере; покажите заказчику оба варианта и назовите различия.',
    'Сравнение направлений: visual/a.html, visual/b.html, visual/directions.json и браузерный прогон directions. Для каждого варианта uses: [{ref, apply, target}], где target — id блока. design_compare → показать visual/compare.html → design_direction. Текст правок выполнить, не считать выбором.',
    'После выбора соберите screens/<id>/static.html без анимации и вызовите design_visual_check phase=static для получения кадров. В visual/static.json для каждого экрана: референс и перенос на конкретный блок, главный акцент, главное действие, риск шаблонности и исправление после разбора. Не имитируйте ревью; если доступен независимый визуальный просмотр, пусть он сначала найдёт самый слабый участок без подсказок.',
    'Сначала покажите статику и вызовите design_gate gate=g3-static. До утверждения запрещено начинать моушн или собирать index.html. Не добавляйте неподтверждённые цифры и не прячьте заголовок или CTA за анимацией.',
    'После утверждения запишите visual/motion.json. Либо mode=none с причиной, либо до трёх полезных переходов: триггер, цель, состояния и режим reduced motion. design_motion создаёт index.html из той же статичной версии. Моушн только в motion.css: не перерисовывайте сетку, текст, цвета или типографику.',
    'Покажите ролик и состояния каждого перехода, а также кадр reduced motion. Для результата нужны design_visual_check phase=final и visual/review.md. Согласуйте отдельно через design_gate gate=g3-visual. Если в ходе моушна надо поменять статику, вернитесь к её согласованию.',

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
