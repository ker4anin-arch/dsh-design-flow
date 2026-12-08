import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { join, sep } from 'node:path'
import { digestFiles, selectedDirection } from './review.js'
import { referenceReview } from './reference-review.js'

export const staticReport = 'visual/static.json'
export const motionReport = 'visual/motion.json'
const safeId = /^[a-z][a-z0-9_-]{0,59}$/i
const supportedAsset = /^(?:tokens\.css|(?:screens|visual|assets)\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_.-]+)*\.(?:css|js|mjs|png|jpe?g|webp|svg|woff2?))$/
const roles = new Set(['hierarchy', 'composition', 'typography', 'density'])
const triggers = new Set(['click', 'keyboard', 'state-change', 'scroll'])
const purposes = new Set(['feedback', 'orientation', 'state', 'explanation'])
const cssMotion = /@(?:-webkit-)?keyframes\b|(?:^|[;{])\s*(?:-webkit-)?(?:animation|transition)(?:-[a-z-]+)?\s*:(?!\s*none\b)[^;{}]+/im

function short(value, min = 12) {
  return typeof value === 'string' && value.trim().length >= min && value.length <= 800
}

function file(dir, name, cap = 8 * 1024 * 1024) {
  const full = join(dir, name)
  const stat = lstatSync(full)
  if (!stat.isFile() || !realpathSync(full).startsWith(realpathSync(dir) + sep) || stat.size > cap) {
    throw new Error(`${name}: нужен обычный файл внутри проекта с допустимым размером`)
  }
  return readFileSync(full)
}

function json(dir, name) {
  return JSON.parse(file(dir, name, 96 * 1024).toString('utf8'))
}

function png(dir, name, lo = 320, hi = 2400) {
  const data = file(dir, name)
  if (data.length < 33 || data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
      data.toString('ascii', 12, 16) !== 'IHDR' || data.readUInt32BE(16) < lo ||
      data.readUInt32BE(16) > hi || data.readUInt32BE(20) < 280) throw new Error(`${name}: нужен браузерный PNG`)
  return data
}

function plainCss(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

function hasAnchor(html, id) {
  return typeof id === 'string' && safeId.test(id) &&
    [...html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<[a-z][^<>]*?\s+id\s*=\s*(?:"([^"]+)"|'([^']+)')/gi)]
      .some(m => (m[1] || m[2]) === id)
}

function validateLocalDependencies(dir, path, text, assets) {
  const matches = text.matchAll(/\b(?:src|href)\s*=\s*["']([^"'<>]+\.(?:css|m?js|jpe?g|png|webp|svg|woff2?))["']|url\(\s*["']?([^)"']+)["']?\s*\)/gi)
  for (const match of matches) {
    const value = (match[1] || match[2]).trim()
    if (value.startsWith('data:') || value.startsWith('#')) continue
    if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(value)) throw new Error(`${path}: статический ресурс должен быть локальным и зафиксированным (${value})`)
    const relative = new URL(value, 'https://static.invalid/' + path).pathname.slice(1)
    if (!assets.has(relative)) throw new Error(`${path}: добавьте ${relative} в assets`)
    file(dir, relative)
  }
}

export function inspectStatic(dir, project) {
  try {
    const direction = selectedDirection(project, dir)
    if (!direction) throw new Error('нужно актуальное выбранное направление')
    const references = referenceReview(dir, project.referenceUrls)
    if (!references.ok) throw new Error(references.error)
    const validRefs = new Set(references.refs.map(r => r.id))
    const limits = project.screens || []
    const manifest = json(dir, staticReport)
    if (!Array.isArray(manifest?.screens) || !limits.length || manifest.screens.length !== limits.length) {
      throw new Error('visual/static.json должен описать все экраны утверждённого прототипа')
    }
    const files = [staticReport, 'tokens.css']
    const screens = new Map()
    const assets = new Set(['tokens.css'])
    for (const entry of manifest.screens) {
      const id = entry?.id
      if (!safeId.test(id || '') || !limits.some(x => x.id === id) || screens.has(id)) throw new Error(`неизвестный или повторный экран: ${id}`)
      if (!Array.isArray(entry.assets) || entry.assets.length > 32 || !entry.assets.every(a => typeof a === 'string' && supportedAsset.test(a) && !a.split('/').includes('..') && !a.endsWith('/motion.css'))) {
        throw new Error(`${id}.assets: перечислите локальные файлы статики (до 32)`)
      }
      entry.assets.forEach(a => assets.add(a))
      if (!short(entry.focalPoint) || !short(entry.primaryAction) || !short(entry.templateRisk) || !short(entry.revision)) {
        throw new Error(`${id}: focalPoint, primaryAction, templateRisk и revision должны описать конкретный экран, что проверили и что поправили`)
      }
      const paths = {
        html: `screens/${id}/static.html`,
        desktop: `visual/static/${id}-desktop.png`,
        mobile: `visual/static/${id}-mobile.png`,
      }
      const html = file(dir, paths.html).toString('utf8')
      if (!/<(?:main|body)\b/i.test(html)) throw new Error(`${paths.html}: нет HTML-экрана`)
      if (cssMotion.test(plainCss(html)) || /<\/?(?:video|marquee)\b|\.animate\s*\(/i.test(html)) {
        throw new Error(`${paths.html}: статический экран не должен включать анимацию`)
      }
      if (!Array.isArray(entry.uses) || entry.uses.length < 1 || entry.uses.length > 3 || !entry.uses.every(x =>
        validRefs.has(x?.ref) && hasAnchor(html, x?.target) && short(x?.apply) && short(x?.skip))) {
        throw new Error(`${id}.uses: нужен референс, id видимого блока, конкретный перенос и что не копируем`)
      }
      if (!Array.isArray(entry.audit) || !entry.audit.some(x => roles.has(x?.dimension) && hasAnchor(html, x?.target) && short(x?.issue) && short(x?.fix))) {
        throw new Error(`${id}.audit: укажите конкретный дефект и правку по иерархии, композиции, типографике или плотности`)
      }
      png(dir, paths.desktop, 960, 2400)
      png(dir, paths.mobile, 320, 520)
      files.push(...Object.values(paths))
      screens.set(id, { ...paths, htmlText: html, entry })
    }
    for (const [, screen] of screens) validateLocalDependencies(dir, screen.html, screen.htmlText, assets)
    for (const path of assets) {
      const data = file(dir, path)
      if (/\.(css|m?js)$/.test(path)) {
        const content = data.toString('utf8')
        if (cssMotion.test(plainCss(content)) || /\.animate\s*\(|@import\b/i.test(content)) {
          throw new Error(`${path}: статический слой должен быть без анимации и импортов CSS`)
        }
        validateLocalDependencies(dir, path, content, assets)
      }
    }
    files.push(...assets)
    return { ok: true, screens, files, digest: digestFiles(dir, files) }
  } catch (error) {
    return { ok: false, error: error.message }
  }
}

export function inspectMotion(dir, approval, { planOnly = false } = {}) {
  try {
    const report = json(dir, motionReport)
    if (!['none', 'motion'].includes(report?.mode) || !short(report.reason)) throw new Error('visual/motion.json: нужны mode и причина')
    const files = [motionReport]
    const layers = new Map()
    if (report.mode === 'none') {
      if (report.effects !== undefined && (!Array.isArray(report.effects) || report.effects.length)) throw new Error('mode=none несовместим с effects')
      return { ok: true, files, layers, report }
    }
    if (!Array.isArray(report.effects) || !report.effects.length || report.effects.length > 3) throw new Error('нужны 1–3 полезных перехода, не анимация всей страницы')
    const ids = new Set()
    for (const item of report.effects) {
      const screen = approval.screens.get(item?.screen)
      if (!screen || !safeId.test(item.id || '') || ids.has(item.id) || !hasAnchor(screen.htmlText, item.target) ||
          !triggers.has(item.trigger) || !purposes.has(item.purpose) ||
          !short(item.before) || !short(item.after) || item.before.trim() === item.after.trim() ||
          !short(item.reduced) || !short(item.benefit) || !short(item.keyboard) ||
          !Number.isInteger(item.durationMs) || item.durationMs < 80 || item.durationMs > 700) {
        throw new Error('effects: уникальный id, экран/блок, действие, польза, разные состояния, reduced motion и клавиатура; длительность 80–700 мс')
      }
      ids.add(item.id)
      layers.set(item.screen, 'motion.css')
      if (planOnly) continue
      const folder = `visual/motion/${item.id}`
      const before = png(dir, `${folder}-before.png`)
      const after = png(dir, `${folder}-after.png`)
      if (before.equals(after)) throw new Error(`${item.id}: начало и конец не могут быть одним кадром`)
      png(dir, `${folder}-reduced.png`)
      const video = file(dir, `${folder}.webm`, 12 * 1024 * 1024)
      if (video.length < 128 || video.subarray(0, 4).toString('hex') !== '1a45dfa3') throw new Error(`${item.id}: нужен браузерный WebM`)
      files.push(...['-before.png', '-after.png', '-reduced.png', '.webm'].map(suffix => folder + suffix))
      const path = `screens/${item.screen}/motion.css`
      const style = plainCss(file(dir, path, 128 * 1024).toString('utf8'))
      const reduced = style.match(/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{([\s\S]*)/i)?.[1] || ''
      if (!/(?:animation|transition)\s*:\s*none\b/i.test(reduced) || !cssMotion.test(style) ||
          /@import\b|url\s*\(/i.test(style)) {
        throw new Error(`${path}: нужны переход и явный reduced motion, без внешнего контента и импортов`)
      }
      const properties = [...style.matchAll(/(?:^|[;{])\s*([a-z-]+)\s*:\s*([^;{}]+)/gim)]
      if (properties.some((match) => !/^(?:animation(?:-[a-z-]+)?|transition(?:-[a-z-]+)?|transform(?:-origin)?|opacity|filter|translate|scale|rotate)$/.test(match[1].toLowerCase()))) {
        throw new Error(`${path}: в слое движения нельзя менять сетку, размеры, шрифт или цвет; правьте статику и согласуйте снова`)
      }
      const selector = new RegExp(`#${item.target}(?![a-z0-9_-])`, 'i')
      if (!selector.test(style)) throw new Error(`${path}: слой не привязан к #${item.target}`)
      files.push(path)
    }
    return { ok: true, files, layers, report }
  } catch (error) {
    return { ok: false, error: error.message }
  }
}

export function expectedVisualHtml(screen, layer) {
  if (!layer) return screen.htmlText
  if (!/<\/head\s*>/i.test(screen.htmlText)) throw new Error(`${screen.html}: требуется блок head для слоя моушна`)
  return screen.htmlText.replace(/<\/head\s*>/i, '<link rel="stylesheet" href="motion.css" data-design-flow-motion>\n$&')
}

export function inspectFinal(dir, approved) {
  const motion = inspectMotion(dir, approved)
  if (!motion.ok) return motion
  try {
    for (const [id, screen] of approved.screens) {
      const path = `screens/${id}/index.html`
      const expected = expectedVisualHtml(screen, motion.layers.get(id))
      if (file(dir, path).toString('utf8') !== expected) {
        throw new Error(`${path}: итог должен совпадать с согласованным static.html; допускается только подключение motion.css. Изменения композиции согласуйте заново.`)
      }
    }
    return { ...motion, files: [...motion.files, ...approved.files] }
  } catch (error) {
    return { ok: false, error: error.message }
  }
}
