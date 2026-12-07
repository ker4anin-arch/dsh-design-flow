import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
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

export function visualDirections(dir, required = []) {
  const files = ['visual/directions.json', 'visual/a.html', 'visual/b.html']
  try {
    const refs = referenceReview(dir, required)
    if (!refs.ok) throw new Error(refs.error)
    const knownRefs = new Set(refs.refs.map(r => r.id))
    files.push(...refs.files)
    const candidates = JSON.parse(readFileSync(join(dir, files[0]), 'utf8'))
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
      const html = readFileSync(join(dir, files[idx + 1]), 'utf8')
      if (!/<(?:main|body)\b/i.test(html)) throw new Error(`нет HTML-превью варианта ${candidate.id}`)
    }
    for (const field of ['layout', 'hero']) {
      if (candidates[0][field].trim().toLowerCase() === candidates[1][field].trim().toLowerCase()) {
        throw new Error(`варианты должны отличаться по ${field}, не только по цвету`)
      }
    }
    if (readFileSync(join(dir, files[1])).equals(readFileSync(join(dir, files[2])))) throw new Error('HTML-превью идентичны')
    return { ok: true, files, candidates, digest: digestFiles(dir, files) }
  } catch (e) {
    return { ok: false, error: `Нужны два превью (visual/a.html и visual/b.html) и visual/directions.json: ${e.message}` }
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
    if (answer.id !== question.id || answer.custom || answer.selected?.length !== 1) return null
    return question.options.some(({ label }) => label === answer.selected[0]) ? answer.selected[0] : null
  } catch {
    return null // no UI, cancelled, suspended or otherwise not approved
  }
}
