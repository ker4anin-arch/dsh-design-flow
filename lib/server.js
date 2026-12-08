// Веб-половина Host: отдаёт панели каталог проектов, состояние и файлы
// артефактов. Только чтение — согласование идёт в чате, чтобы не было
// второй точки записи состояния.
import { createReadStream, existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { extname, join, normalize, posix, sep } from 'node:path'
import { designSystem } from './search.js'
import { generatePalette } from './palette.js'
import { projectSummary, walk } from './stages.js'
import { listProjects, projectDir } from './state.js'
import { comparisonFile } from './comparison.js'
import { readSkills } from './skills.js'

const BASE = '/design-flow'
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webm': 'video/webm',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

function rootsFrom(ctx) {
  const roots = []
  const add = (p) => {
    if (p && !roots.includes(p)) roots.push(p)
  }
  try {
    add(ctx.get('workingDirectory')?.defaultDirectory)
  } catch {}
  try {
    for (const w of ctx.get('workspaceRegistry')?.list() || []) add(w.path || w.directory || w.root)
  } catch {}
  return roots
}

function projectFiles(dir) {
  return walk(dir).filter((p) => !p.endsWith('project.json') && !p.startsWith('brand/'))
}

function summarizeDesign(q) {
  const ds = designSystem(q)
  if (!ds) return null
  let dark = null
  if (ds.palette?.Primary) {
    try {
      dark = generatePalette({ brand: ds.palette.Primary, accent: ds.palette.Accent, mode: 'both' }).dark
    } catch {
      dark = null
    }
  }
  return {
    product: ds.product?.['Product Type'] || null,
    style: ds.style?.['Style Category'] || null,
    palette: ds.palette
      ? {
          primary: ds.palette.Primary, onPrimary: ds.palette['On Primary'], secondary: ds.palette.Secondary,
          accent: ds.palette.Accent, background: ds.palette.Background, foreground: ds.palette.Foreground,
          card: ds.palette.Card, border: ds.palette.Border, destructive: ds.palette.Destructive,
        }
      : null,
    dark,
    fonts: ds.typography ? { heading: ds.typography['Heading Font'], body: ds.typography['Body Font'] } : null,
    landing: ds.landing?.['Pattern Name'] || null,
    motion: (ds.motion || []).length,
    ux: (ds.ux || []).length,
  }
}

function handler(ctx) {
  return async (req, res) => {
    const url = new URL(req.url || '/', 'http://x')
    const rest = decodeURIComponent(url.pathname.slice(BASE.length)) || '/'
    const roots = rootsFrom(ctx)
    const root = url.searchParams.get('root') || roots[0] || ''

    try {
      if (rest === '/api/catalog') {
        const projects = []
        for (const r of roots.length ? roots : [root]) {
          for (const p of listProjects(r)) {
            const dir = projectDir(r, p.slug)
            projects.push({ root: r, path: dir, ...projectSummary(p, dir) })
          }
        }
        return sendJson(res, 200, {
          version: '0.2.6',
          roots,
          skills: readSkills().map((s) => ({ name: s.name, description: s.description })),
          projects,
        })
      }

      if (rest === '/api/project') {
        const slug = url.searchParams.get('slug')
        if (!slug || !root) return sendJson(res, 400, { error: 'нужны root и slug' })
        const project = listProjects(root).find((p) => p.slug === slug)
        if (!project) return sendJson(res, 404, { error: 'проект не найден' })
        const dir = projectDir(root, slug)
        return sendJson(res, 200, { ...projectSummary(project, dir), path: dir, files: projectFiles(dir) })
      }

      if (rest === '/api/search') {
        const q = url.searchParams.get('q') || ''
        if (!q.trim()) return sendJson(res, 400, { error: 'нужен q' })
        const summary = summarizeDesign(q)
        return summary ? sendJson(res, 200, summary) : sendJson(res, 404, { error: 'ничего не найдено' })
      }

      if (rest === '/files') {
        const slug = url.searchParams.get('slug')
        const file = url.searchParams.get('file')
        if (!slug || !file || !root) return sendJson(res, 400, { error: 'нужны root, slug и file' })
        const base = realpathSync(projectDir(root, slug))
        const target = normalize(join(base, file))
        if (!target.startsWith(base + sep)) return sendJson(res, 403, { error: 'путь вне проекта' })
        if (!existsSync(target)) return sendJson(res, 404, { error: 'файл не найден' })
        const real = realpathSync(target)
        if (!real.startsWith(base + sep) || !statSync(real).isFile()) return sendJson(res, 403, { error: 'путь вне проекта' })
        if (file === comparisonFile) {
          if (statSync(real).size > 1024 * 1024) return sendJson(res, 413, { error: 'Доска сравнения превышает лимит' })
          const html = readFileSync(real, 'utf8').replace(
            /(href|src)="((?:[ab](?:-desktop|-mobile)\.png|[ab]\.html(?:#[a-zA-Z0-9_-]+)?|\.\.\/references\/[a-zA-Z0-9/_-]+\.png))"/g,
            (_match, attr, relative) => {
              const [path, anchor] = relative.split('#')
              const query = new URLSearchParams({ root, slug, file: posix.join('visual', path) })
              return `${attr}="${BASE}/files?${query.toString().replaceAll('&', '&amp;')}${anchor ? '#' + anchor : ''}"`
            },
          )
          res.writeHead(200, {
            'content-type': MIME['.html'], 'cache-control': 'no-cache',
            'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'",
          })
          return res.end(html)
        }
        if (real.startsWith(join(base, 'brand') + sep)) return sendJson(res, 403, { error: 'бренд-источники не публикуются в просмотрщике артефактов' })
        const type = MIME[extname(real).toLowerCase()] || 'application/octet-stream'
        res.writeHead(200, { 'content-type': type, 'content-length': statSync(real).size, 'cache-control': 'no-cache' })
        return createReadStream(real).pipe(res)
      }

      return sendJson(res, 404, { error: 'not found' })
    } catch (error) {
      return sendJson(res, 500, { error: String(error?.message || error) })
    }
  }
}

export function registerRoutes(ctx) {
  return ctx.webServer.register({ kind: 'prefix', path: BASE, handler: handler(ctx) })
}
