// Состояние проекта: <workspace>/design-flow/<slug>/project.json.
// Файл — источник истины: переживает перезапуск, форк и просмотр в Preview.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { STAGES, STAGE_ORDER, GATES } from './stages.js'

const TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
}

export function slugify(title) {
  return String(title || '')
    .toLowerCase()
    .split('')
    .map((c) => TRANSLIT[c] ?? c)
    .join('')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'design-project'
}

export function projectsRoot(root) {
  return join(root, 'design-flow')
}

export function projectDir(root, slug) {
  return join(projectsRoot(root), slug)
}

export function projectFile(root, slug) {
  return join(projectDir(root, slug), 'project.json')
}

function emptyGates() {
  return Object.fromEntries(Object.values(GATES).map((g) => [g.id, { status: 'pending', at: null, by: null, note: null }]))
}

export function createProject({ root, title, slug, framework = 'vue3-vuetify' }) {
  if (!title || !String(title).trim()) throw new Error('title обязателен')
  const safeSlug = slug ? slugify(slug) : slugify(title)
  const dir = projectDir(root, safeSlug)
  if (existsSync(projectFile(root, safeSlug))) throw new Error(`проект ${safeSlug} уже существует`)
  for (const sub of ['references', 'screens', 'visual', 'qc', 'handoff']) mkdirSync(join(dir, sub), { recursive: true })

  const now = new Date().toISOString()
  const project = {
    schemaVersion: 1,
    slug: safeSlug,
    title: String(title).trim(),
    createdAt: now,
    updatedAt: now,
    stage: STAGE_ORDER[0],
    status: 'in_progress',
    stack: { framework, notes: '' },
    screens: [],
    designSystem: null,
    gates: emptyGates(),
    history: [{ at: now, event: 'created', stage: STAGE_ORDER[0] }],
  }
  writeFileSync(projectFile(root, safeSlug), JSON.stringify(project, null, 2) + '\n', 'utf8')
  writeFileSync(join(dir, 'README.md'), renderReadme(project), 'utf8')
  return { project, dir }
}

export function renderReadme(project) {
  const rows = STAGES.map((s) => {
    const gate = s.gate ? GATES[s.gate] : null
    const state = project.gates?.[s.gate]?.status || (gate ? 'pending' : '—')
    return `| ${s.no} | ${s.title} | ${s.artifacts.length ? s.artifacts.join('<br>') : '—'} | ${gate ? `${gate.title} (${state})` : '—'} |`
  }).join('\n')
  return `# ${project.title}\n\nПроект дизайн-пайплайна \`${project.slug}\`. Состояние ведёт плагин \`design-flow\`: не редактируйте \`project.json\` вручную, гейты проверяются при каждом переходе.\n\n| # | Шаг | Артефакты | Гейт |\n|---|---|---|---|\n${rows}\n\n## Как двигаться\n\n1. \`design_status\` — где мы и что нужно дальше.\n2. Создать артефакты шага (скиллы шага — в \`skills/\`).\n3. \`design_gate\` — показать вопрос в интерфейсе; решение принимает заказчик.\n4. \`design_advance\` — перейти к следующему шагу.\n\nСтек: \`${project.stack.framework}\`. Handoff: \`design_handoff\`.\n`
}

export function readProject(root, slug) {
  const file = projectFile(root, slug)
  if (!existsSync(file)) throw new Error(`проект ${slug} не найден в ${projectsRoot(root)}`)
  const project = JSON.parse(readFileSync(file, 'utf8'))
  if (project.schemaVersion !== 1) throw new Error(`неизвестная версия схемы проекта: ${project.schemaVersion}`)
  return project
}

export function writeProject(root, project) {
  project.updatedAt = new Date().toISOString()
  const file = projectFile(root, project.slug)
  const tmp = `${file}.tmp`
  writeFileSync(tmp, JSON.stringify(project, null, 2) + '\n', 'utf8')
  renameSync(tmp, file)
  return project
}

export function listProjects(root) {
  const base = projectsRoot(root)
  if (!existsSync(base)) return []
  const out = []
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    try {
      const project = JSON.parse(readFileSync(join(base, entry.name, 'project.json'), 'utf8'))
      out.push(project)
    } catch {
      // битый project.json не должен валить весь список
    }
  }
  return out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
}

export function resolveProject(root, slug) {
  if (slug) return readProject(root, slug)
  const projects = listProjects(root)
  if (projects.length === 1) return projects[0]
  if (projects.length === 0) throw new Error('в этом рабочем пространстве нет проектов design-flow; создайте через design_start')
  throw new Error(`несколько проектов, укажите slug: ${projects.map((p) => p.slug).join(', ')}`)
}

export function removeProject(root, slug) {
  const dir = projectDir(root, slug)
  if (!existsSync(dir)) return false
  rmSync(dir, { recursive: true, force: true })
  return true
}
