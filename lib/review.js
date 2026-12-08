import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { join, sep } from 'node:path'
import { referenceReview } from './reference-review.js'

export const directionOptions = ['A', 'B']
export const chooseAgain = 'Нужны другие варианты'
export const approveLabel = 'Утвердить'
export const changesLabel = 'Вернуть на правки'

export function digestFiles(dir, paths) {
  const hash = createHash('sha256')
  for (const path of [...new Set(paths)].sort()) {
    const file = join(dir, path)
    if (!lstatSync(file).isFile()) throw new Error(`Артефакт не является обычным файлом: ${path}`)
    hash.update(JSON.stringify([path, createHash('sha256').update(readFileSync(file)).digest('hex')]))
  }
  return hash.digest('hex')
}

const directionFields = ['name', 'productCue', 'layout', 'hero', 'typography', 'assets', 'motion', 'avoid']

function assertInside(dir, path) {
  const full = join(dir, path)
  if (!realpathSync(full).startsWith(realpathSync(dir) + sep) || !lstatSync(full).isFile()) {
    throw new Error(`артефакт должен быть обычным файлом внутри проекта: ${path}`)
  }
  return full
}

function variantScreenshot(dir, path, min, max) {
  const bytes = readFileSync(assertInside(dir, path))
  if (bytes.length < 33 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
      bytes.toString('ascii', 12, 16) !== 'IHDR' || bytes.readUInt32BE(16) < min ||
      bytes.readUInt32BE(16) > max || bytes.readUInt32BE(20) < 280) {
    throw new Error(`${path}: нужен браузерный PNG (${min}–${max}px по ширине)`)
  }
}

export function visualDirections(dir, required = []) {
  const files = ['visual/directions.json', 'visual/a.html', 'visual/b.html']
  try {
    const refs = referenceReview(dir, required)
    if (!refs.ok) throw new Error(refs.error)
    const knownRefs = new Set(refs.refs.map(r => r.id))
    files.push(...refs.files)
    const candidates = JSON.parse(readFileSync(assertInside(dir, files[0]), 'utf8'))
    if (!Array.isArray(candidates) || candidates.length !== 2) throw new Error('нужны ровно два направления')
    for (const [idx, candidate] of candidates.entries()) {
      if (candidate?.id !== directionOptions[idx]) throw new Error('порядок и id вариантов: A, B')
      for (const field of directionFields) {
        if (typeof candidate[field] !== 'string' || !candidate[field].trim() || candidate[field].length > 600) {
          throw new Error(`${candidate.id}.${field} должно содержать конкретное описание (до 600 знаков)`)
        }
      }
      if (!Array.isArray(candidate.uses) || !candidate.uses.length || !candidate.uses.every(use =>
        knownRefs.has(use?.ref) && typeof use.apply === 'string' && use.apply.trim().length >= 12 && use.apply.length <= 600
      )) throw new Error(`${candidate.id}.uses: нужны id разобранного референса и конкретная адаптация для этого экрана`)
      const html = readFileSync(assertInside(dir, files[idx + 1]), 'utf8')
      const screen = candidate.id.toLowerCase()
      const desktop = `visual/${screen}-desktop.png`, mobile = `visual/${screen}-mobile.png`
      variantScreenshot(dir, desktop, 960, 2400)
      variantScreenshot(dir, mobile, 320, 520)
      files.push(desktop, mobile)
      if (!candidate.uses.every(({ target }) => typeof target === 'string' &&
        /^[a-z][a-z0-9_-]{0,59}$/i.test(target) &&
        [...html.matchAll(/<[a-z][^<>]*?\s+id\s*=\s*(?:"([^"]+)"|'([^']+)')/gi)].some(match => (match[1] || match[2]) === target)
      )) throw new Error(`${candidate.id}.uses: target должен совпасть с id блока на HTML-превью`)
      if (!/<(?:main|body)\b/i.test(html)) throw new Error(`нет HTML-превью варианта ${candidate.id}`)
    }
    for (const field of ['layout', 'hero']) {
      if (candidates[0][field].trim().toLowerCase() === candidates[1][field].trim().toLowerCase()) {
        throw new Error(`варианты должны отличаться по ${field}, не только по цвету`)
      }
    }
    if (readFileSync(join(dir, files[1])).equals(readFileSync(join(dir, files[2])))) throw new Error('HTML-превью идентичны')
    return { ok: true, files, candidates, references: refs.refs, digest: digestFiles(dir, files) }
  } catch (e) {
    return { ok: false, error: `Нужны два превью (visual/a.html и visual/b.html) с desktop/mobile PNG и visual/directions.json: ${e.message}` }
  }
}

export function selectedDirection(project, dir) {
  const options = visualDirections(dir, project.referenceUrls)
  const selection = project.visualDirection
  if (!options.ok || !selection || selection.digest !== options.digest) return null
  return options.candidates.find((c) => c.id === selection.id) || null
}

// A model may request the question, but its arguments never authorize a transition.
export async function askHuman(ctx, exec, question) {
  if (!exec?.agent || exec.signal?.aborted) return null
  try {
    const service = ctx?.userQuestions ?? ctx?.get?.('userQuestions')
    if (typeof service?.ask !== 'function') return null
    const response = await service.ask({
      agent: exec.agent,
      signal: exec.signal,
      questions: [question],
    })
    if (exec.signal?.aborted || response?.answers?.length !== 1) return null
    const answer = response.answers[0]
    if (answer?.id !== question.id) return null
    const custom = typeof answer.custom === 'string' ? answer.custom.trim() : ''
    const label = (value) => question.options.find((option) => option.label === value)?.label
    if (custom) {
      // Text wins over a simultaneously supplied selection. Prose always means revision/key clarification.
      const exact = label(custom) || (['a', 'b', 'а', 'б', 'в'].includes(custom.toLowerCase())
        ? label(({ a:'A', b:'B', а:'A', б:'B', в:'B' })[custom.toLowerCase()]) : undefined)
      return exact ? { label: exact, feedback: null } : { label: null, feedback: custom.slice(0, 4000) }
    }
    const selected = answer.selected?.length === 1 && label(answer.selected[0])
    return selected ? { label: selected, feedback: null } : null
  } catch {
    return null // no UI, cancelled, suspended or otherwise not approved
  }
}
