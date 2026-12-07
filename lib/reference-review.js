import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'

export const referenceManifest = 'references/selection.json'

function publicUrl(value) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.port) throw new Error('нужна публичная HTTPS-ссылка без авторизации')
  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  if (!host.includes('.') || /^(?:\d+\.)+\d+$/.test(host) || /\.(?:local|internal|localhost)$/.test(host)) throw new Error('нужен публичный домен')
  return { url, host, path: url.pathname.replace(/\/$/, '') }
}

export function referenceUrls(raw = '') {
  return [...new Set(raw.trim().split(/\s+/).filter(Boolean).map((s) => publicUrl(s).url.href))]
}

export function referenceReview(dir, required = []) {
  try {
    const manifestPath = join(dir, referenceManifest)
    if (!realpathSync(manifestPath).startsWith(realpathSync(dir) + sep) || !lstatSync(manifestPath).isFile()) throw new Error('нужен файл references/selection.json')
    const refs = JSON.parse(readFileSync(manifestPath, 'utf8'))
    if (!Array.isArray(refs) || refs.length < 2 || refs.length > 12) throw new Error('нужны 2–12 разобранных примеров')
    const ids = new Set(), examples = new Set(), evidence = new Set()
    for (const r of refs) {
      if (!/^[a-z][a-z0-9-]{0,39}$/.test(r?.id || '') || ids.has(r.id)) throw new Error('у каждого примера нужен уникальный id')
      if (typeof r.url !== 'string') throw new Error(`${r.id}: нужна ссылка на конкретный пример`)
      const loc = publicUrl(r.url)
      for (const key of ['screen', 'observed', 'take', 'skip']) {
        if (typeof r[key] !== 'string' || r[key].trim().length < 8 || r[key].length > 900) throw new Error(`${r.id}: заполните ${key}`)
      }
      const key = loc.host + loc.path + loc.url.search + loc.url.hash + ' ' + r.screen.trim().toLowerCase()
      if (examples.has(key)) throw new Error('один и тот же экран нельзя посчитать дважды')
      const byHand = /^references\/evidence\/[a-z0-9-]+\.png$/i.test(r.screenshot || '')
      const imported = /^references\/imports\/superdesign-[a-z0-9-]+-[a-f0-9]{12}\/preview\.png$/.test(r.screenshot || '')
      if ((!byHand && !imported) || evidence.has(r.screenshot)) throw new Error(`${r.id}: нужен отдельный PNG из references/evidence/ или официального импорта Superdesign`)
      const file = join(dir, r.screenshot)
      if (!realpathSync(file).startsWith(realpathSync(dir) + sep) || !lstatSync(file).isFile()) throw new Error(`${r.id}: снимок должен лежать внутри проекта`)
      if (imported) {
        const importRecord = dirname(r.screenshot) + '/manifest.json'
        const manifest = join(dir, importRecord)
        if (!lstatSync(manifest).isFile()) throw new Error('нет записи официального импорта')
        const info = JSON.parse(readFileSync(manifest, 'utf8'))
        if (info.kind !== 'visual-reference' || info.source !== 'superdesign' || publicUrl(info.url).url.href !== loc.url.href) throw new Error(`${r.id}: превью не соответствует URL примера`)
        evidence.add(importRecord)
      }
      const png = readFileSync(file)
      if (png.length < 33 || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || png.toString('ascii', 12, 16) !== 'IHDR' ||
          png.readUInt32BE(16) < 250 || png.readUInt32BE(20) < 200) throw new Error(`${r.id}: некорректный PNG`)
      ids.add(r.id)
      evidence.add(r.screenshot)
      examples.add(key)
    }
    for (const source of required) {
      const want = publicUrl(source)
      if (!refs.some(({ url }) => {
        const actual = publicUrl(url)
        if (actual.host !== want.host) return false
        const samePath = actual.path === want.path || actual.path.startsWith(want.path + '/')
        return (samePath || !want.path) &&
          (!want.url.search || actual.url.search === want.url.search) &&
          (!want.url.hash || actual.url.hash === want.url.hash)
      })) throw new Error(`нет разобранного примера из указанного источника: ${source}`)
    }
    return { ok: true, refs, files: [referenceManifest, ...evidence] }
  } catch (error) {
    return { ok: false, error: error.message }
  }
}
