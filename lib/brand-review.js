import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { join, sep } from 'node:path'

export const brandProfileFile = 'brand/profile.json'
export const brandReviewFile = 'qc/brand-review.json'
export const brandTopics = ['logo', 'typography', 'palette', 'co-branding', 'voice', 'legal']
const scopeLevel = { invariant: 0, core: 1, brand: 2, channel: 2 }
const idPattern = /^[a-z0-9][a-z0-9-]{0,59}$/
const sourcePath = /^brand\/sources\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}\.(?:txt|md)$/i
const evidencePath = /^(?:screens|visual|qc)\/[a-zA-Z0-9_-]+(?:[./-][a-zA-Z0-9_-]+)*\.(?:png|webp|jpe?g|html|css)$/i
const statuses = new Set(['current', 'legacy', 'draft'])
const supportedProfiles = new Set(['core', 'subbrand', 'partner'])
const nonempty = (value, min = 5, max = 800) => typeof value === 'string' && value.trim().length >= min && value.length <= max
const norm = value => String(value).normalize('NFC').replace(/\s+/gu, ' ').trim()

export function requiresBrandReview(dir, project) {
  return project?.brandRules === 'required' || existsSync(join(dir, brandProfileFile))
}

function readLocal(dir, path, max = 2 * 1024 * 1024, read = true) {
  const full = join(dir, path)
  if (!existsSync(full)) throw new Error(`нет файла ${path}`)
  const stat = lstatSync(full)
  if (!stat.isFile() || !realpathSync(full).startsWith(realpathSync(dir) + sep) || stat.size > max || !stat.size) {
    throw new Error(`${path}: нужен обычный непустой файл внутри проекта с допустимым размером`)
  }
  return read ? readFileSync(full, 'utf8') : null
}

function usesSource(profile, s) {
  if (s.status !== 'current') return false
  if (profile.kind === 'partner') {
    return s.brand === profile.brand && (s.scope === 'brand' || (s.scope === 'channel' && s.channel === profile.channel))
  }
  if (s.scope === 'invariant' || s.scope === 'core') return true
  if (s.scope === 'brand') return profile.kind === 'subbrand' && s.brand === profile.brand
  return s.channel === profile.channel && (!s.brand || s.brand === profile.brand)
}

function validAuto(auto) {
  return auto && auto.kind === 'css-token' &&
    /^--[a-z][a-z0-9-]{0,59}$/.test(auto.variable || '') &&
    ['light', 'dark'].includes(auto.theme) &&
    nonempty(auto.expected, 1, 150) && !/[{};]/.test(auto.expected)
}

function validateAuto(dir, check) {
  const { theme, variable, expected } = check.auto
  const css = readLocal(dir, 'tokens.css', 256 * 1024).replace(/\/\*[\s\S]*?\*\//g, '')
  const declaration = theme === 'light' ? /(?:^|\})\s*:root\s*\{([^{}]*)\}/g
    : /(?:^|\})\s*\[data-theme=["']dark["']\]\s*\{([^{}]*)\}/g
  const matches = []
  for (const [, body] of css.matchAll(declaration)) {
    for (const match of body.matchAll(/(?:^|;)\s*(--[a-z0-9-]+)\s*:\s*([^;]+)/gi)) {
      if (match[1] === variable) matches.push(norm(match[2]))
    }
  }
  if (matches.length !== 1 || matches[0] !== norm(expected)) {
    throw new Error(`${theme}/${variable} не совпадает с утверждённым значением или неоднозначен (tokens.css)`)
  }
}

export function inspectBrandProfile(dir) {
  const errors = []
  const checks = []
  const files = [brandProfileFile]
  try {
    const p = JSON.parse(readLocal(dir, brandProfileFile, 160 * 1024))
    if (p?.schema !== 1 || !supportedProfiles.has(p.kind) || !idPattern.test(p.brand || '') || !idPattern.test(p.channel || '')) {
      throw new Error('В brand/profile.json укажите schema=1, kind=core/subbrand/partner, идентификаторы brand и channel')
    }
    const coverage = p.coverage
    if (!coverage || typeof coverage !== 'object' || Array.isArray(coverage)) throw new Error('нужен раздел coverage с применимостью тем')
    for (const topic of brandTopics) {
      const row = coverage[topic]
      if (!row || !['required', 'not-applicable'].includes(row.status) ||
        (row.status === 'not-applicable' && !nonempty(row.reason, 12))) errors.push(`coverage.${topic}: нужна применимость или причина исключения`)
    }
    if (!brandTopics.some(topic => coverage[topic]?.status === 'required')) errors.push('Нельзя пройти бренд-проверку, исключив все темы.')
    if (!Array.isArray(p.sources) || !p.sources.length || p.sources.length > 32 || !Array.isArray(p.rules) || !p.rules.length || p.rules.length > 120) {
      throw new Error('нужны 1–32 источника и 1–120 правил; инвентаризация без норм не считается')
    }
    const sources = new Map(), excerpts = new Map()
    for (const s of p.sources) {
      if (!s || !idPattern.test(s.id || '') || sources.has(s.id) || !Object.hasOwn(scopeLevel, s.scope) ||
          s.level !== scopeLevel[s.scope] || !statuses.has(s.status) || !nonempty(s.version, 1, 120) ||
          !sourcePath.test(s.path || '') ||
          (s.scope === 'brand' && !idPattern.test(s.brand || '')) ||
          (s.scope === 'channel' && !idPattern.test(s.channel || '')) ||
          (s.brand !== undefined && !idPattern.test(s.brand))) throw new Error('у каждого источника нужны уникальный id, уровень, область, версия, статус и локальный файл в brand/sources/')
      sources.set(s.id, s)
    }
    const groups = new Map()
    const seen = new Set()
    for (const rule of p.rules) {
      const s = sources.get(rule?.source)
      if (!rule || !idPattern.test(rule.id || '') || seen.has(rule.id) || !s || !idPattern.test(rule.key || '') || !brandTopics.includes(rule.topic) ||
          !nonempty(rule.criterion, 12) || !nonempty(rule.quote, 12, 500) ||
          (rule.auto !== undefined && (!validAuto(rule.auto) || !norm(rule.quote).includes(norm(rule.auto.expected))))) throw new Error('для правила нужны уникальный id, key, тема, источник, критерий и точная цитата; ожидаемое значение auto должно присутствовать в цитате')
      seen.add(rule.id)
      if (!usesSource(p, s)) continue
      try {
        if (!excerpts.has(s.id)) excerpts.set(s.id, norm(readLocal(dir, s.path, 512 * 1024)))
        if (!excerpts.get(s.id).includes(norm(rule.quote))) throw new Error('цитата не найдена в указанном файле')
        files.push(s.path)
        const list = groups.get(rule.key) || []
        list.push({ id: rule.id, key: rule.key, topic: rule.topic, criterion: rule.criterion, source: s.id, level: s.level, scope: s.scope, version: s.version, ...(rule.auto ? { auto: rule.auto } : {}) })
        groups.set(rule.key, list)
      } catch (error) {
        errors.push(`${rule.id}: ${error.message}`)
      }
    }
    const decisions = p.decisions ?? {}
    if (typeof decisions !== 'object' || Array.isArray(decisions)) throw new Error('decisions должен быть объектом')
    for (const [key, rules] of groups) {
      if (rules.length === 1) { checks.push(rules[0]); continue }
      const decision = Object.hasOwn(decisions, key) ? decisions[key] : null
      const chosen = rules.find(r => r.id === decision?.use)
      if (!chosen || !nonempty(decision?.reason, 12) || new Set(rules.map(r => r.topic)).size > 1 ||
          (rules.some(r => r.level === 0) && chosen.level !== 0)) {
        errors.push(`Конфликт ${key}: ${rules.map(r => r.id).join(', ')}. Укажите решение и основание; инвариант нельзя заменить правилом другого уровня.`)
        continue
      }
      checks.push(chosen)
    }
    for (const topic of brandTopics) {
      const selected = checks.some(rule => rule.topic === topic)
      if (coverage[topic]?.status === 'required' && !selected) errors.push(`${topic}: отсутствует применимая подтверждённая норма`)
      if (coverage[topic]?.status === 'not-applicable' && selected) errors.push(`${topic}: нельзя исключить тему, для которой в этом профиле есть действующие правила`)
    }
    return { ok: !errors.length && checks.length > 0, active: true, profile: p.kind, brand: p.brand, channel: p.channel, checks, errors, files }
  } catch (error) {
    return { ok: false, active: true, checks, errors: [...errors, error.message], files }
  }
}

export function inspectBrandReview(dir, project) {
  if (!requiresBrandReview(dir, project)) return { ok: true, active: false, checks: [], errors: [], files: [] }
  const plan = inspectBrandProfile(dir)
  if (!plan.ok) return plan
  const files = [...plan.files, brandReviewFile]
  const errors = []
  for (const check of plan.checks.filter(row => row.auto)) {
    try {
      validateAuto(dir, check)
      files.push('tokens.css')
    } catch (error) { errors.push(`${check.id}: ${error.message}`) }
  }
  try {
    const report = JSON.parse(readLocal(dir, brandReviewFile, 128 * 1024))
    if (!Array.isArray(report.results) || report.results.length > 120) throw new Error('qc/brand-review.json: нужен список results по активным правилам')
    const seen = new Set()
    for (const row of report.results) {
      if (!row || seen.has(row.rule) || !plan.checks.some(r => r.id === row.rule)) {
        errors.push(`Результат по неизвестному или повторному правилу: ${row?.rule || '—'}`)
        continue
      }
      seen.add(row.rule)
      if (!['pass', 'fail', 'blocked'].includes(row.status) || !nonempty(row.observed, 12)) {
        errors.push(`${row.rule}: нужен статус и конкретное наблюдение`)
        continue
      }
      if (row.status === 'fail' || row.status === 'blocked') errors.push(`${row.rule}: ${row.status} — ${row.observed}`)
      if (!evidencePath.test(row.evidence || '') || row.evidence === brandReviewFile || !nonempty(row.locator, 3, 240)) {
        errors.push(`${row.rule}: нужен файл результата и точное место проверки (экран, селектор или строка)`)
        continue
      }
      try {
        readLocal(dir, row.evidence, 8 * 1024 * 1024, false)
        files.push(row.evidence)
      } catch (error) { errors.push(`${row.rule}: ${error.message}`) }
    }
    for (const check of plan.checks) if (!seen.has(check.id)) errors.push(`${check.id}: нет результата`)
  } catch (error) { errors.push(error.message) }
  return { ...plan, ok: errors.length === 0, errors, files }
}
