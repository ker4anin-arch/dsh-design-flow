// Живой сбор референсов: HTTP-запрос, извлечение заголовка/описания/заголовков/
// ссылок/текста и ограничение размера. Сеть — штатный режим; локальные выгрузки
// используются, только если сеть недоступна или явно запрошен live=no.
const USER_AGENT = 'dsh-design-flow/0.1.0'
const DEFAULT_TIMEOUT = 10_000
const DEFAULT_MAX_BYTES = 256 * 1024

export function isHttpUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–',
  laquo: '«', raquo: '»', hellip: '…', copy: '©', reg: '®', trade: '™',
}

export function decodeEntities(text) {
  return String(text || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m)
}

export function stripHtml(html) {
  return decodeEntities(
    String(html || '')
      .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim()
}

function metaTag(html, key) {
  for (const tag of String(html || '').matchAll(/<meta\b[^>]*>/gi)) {
    const raw = tag[0]
    if (new RegExp(`(?:name|property)\\s*=\\s*["']${key}["']`, 'i').test(raw)) {
      const content = raw.match(/content\s*=\s*["']([^"']*)["']/i)
      if (content) return decodeEntities(content[1]).trim()
    }
  }
  return ''
}

function firstMatch(html, regex) {
  const m = String(html || '').match(regex)
  return m ? stripHtml(m[1]) : ''
}

export function extractPage(html, url = '') {
  const title = firstMatch(html, /<title[^>]*>([\s\S]*?)<\/title>/i) || metaTag(html, 'og:title')
  const description = metaTag(html, 'description') || metaTag(html, 'og:description')
  const headings = [...String(html || '').matchAll(/<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi)]
    .slice(0, 20)
    .map((m) => ({ level: Number(m[1]), text: stripHtml(m[2]) }))
    .filter((h) => h.text)
  const links = [...String(html || '').matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .slice(0, 40)
    .map((m) => {
      try {
        return { url: new URL(m[1], url).href, text: stripHtml(m[2]).slice(0, 120) }
      } catch {
        return null
      }
    })
    .filter(Boolean)
  const text = stripHtml(html).slice(0, 4000)
  return { title, description, headings, links, text }
}

export async function fetchPage(url, options = {}) {
  const { fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT, maxBytes = DEFAULT_MAX_BYTES } = options
  if (!isHttpUrl(url)) throw new Error('разрешены только http(s)-адреса')
  if (typeof fetchImpl !== 'function') throw new Error('fetch недоступен в этом окружении')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml' },
    })
    const buffer = Buffer.from(await response.arrayBuffer())
    const truncated = buffer.byteLength > maxBytes
    const html = buffer.subarray(0, maxBytes).toString('utf8')
    return {
      url,
      finalUrl: response.url || url,
      status: response.status,
      ok: response.ok,
      contentType: response.headers?.get?.('content-type') || '',
      truncated,
      html,
      ...extractPage(html, response.url || url),
    }
  } finally {
    clearTimeout(timer)
  }
}

export async function collectLive(catalog, options = {}) {
  const fetchedAt = new Date().toISOString()
  const results = await Promise.all(
    catalog.map(async (source) => {
      try {
        const page = await fetchPage(source.url, options)
        return { id: source.id, url: source.url, source: source.title, fetchedAt, ...page }
      } catch (error) {
        return {
          id: source.id,
          url: source.url,
          source: source.title,
          fetchedAt,
          status: 0,
          ok: false,
          error: String(error?.message || error),
        }
      }
    }),
  )
  return { fetchedAt, results }
}
