// Контракт вывода: каждый инструмент обязан возвращать ровно то, что объявил
// в output.schema. Дополнительные поля ломают рендер и валидацию хоста,
// поэтому такие расхождения ловятся здесь, а не в живой сессии.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { makeTools } from '../lib/tools.js'
import { slugify } from '../lib/state.js'

import { picker, exec, references, variants, visualEvidence, finishStatic, legacyProject } from '../support/fixtures.mjs'

const ctx = picker()
const tools = Object.fromEntries(makeTools(ctx).map((t) => [t.name, t]))
const run = (name, args) => tools[name].execute(args, exec)

function typeError(value, type, nullable = false) {
  // null допустим только для необязательных полей (live, cached, darkPalette).
  // Для required-поля null — такое же нарушение контракта, как отсутствие.
  if (value === null) return !nullable
  const ok = {
    object: value !== null && typeof value === 'object' && !Array.isArray(value),
    array: Array.isArray(value),
    string: typeof value === 'string',
    boolean: typeof value === 'boolean',
    integer: Number.isInteger(value),
    number: typeof value === 'number',
  }[type]
  return ok === undefined ? false : !ok
}

function validate(value, schema, path = 'value', errors = [], nullable = false) {
  if (!schema) return errors
  if (schema.type && typeError(value, schema.type, nullable)) {
    errors.push(`${path}: ожидался ${schema.type}, получено ${Array.isArray(value) ? 'array' : typeof value}`)
    return errors
  }
  if (schema.type === 'object') {
    for (const key of schema.required || []) {
      if (!(key in value)) errors.push(`${path}.${key}: объявлен required, но отсутствует`)
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(schema.properties || {})[key]) errors.push(`${path}.${key}: есть в ответе, но не объявлен в схеме`)
      }
    }
    for (const [key, sub] of Object.entries(schema.properties || {})) {
      if (key in value) {
        const required = (schema.required || []).includes(key)
        validate(value[key], sub, `${path}.${key}`, errors, !required)
      }
    }
  }
  if (schema.type === 'array' && schema.items) {
    value.forEach((item, i) => validate(item, schema.items, `${path}[${i}]`, errors, false))
  }
  return errors
}

function assertContract(name, result) {
  const schema = tools[name].output?.schema
  assert.ok(schema, `${name}: нет объявленной схемы вывода`)
  assert.deepEqual(validate(result, schema), [], `${name}: ответ не совпадает со схемой`)
}

const call = async (name, args) => {
  const result = await run(name, args)
  assertContract(name, result)
  return result
}

test('каждый инструмент возвращает только объявленные поля', async () => {
  const root = mkdtempSync(join(tmpdir(), 'design-flow-contract-'))
  const slug = slugify('Контракт вывода')
  const dir = join(root, 'design-flow', slug)

  try {
    await call('design_start', { title: 'Контракт вывода', root })
    await call('design_list', { root })
    await call('design_status', { slug, root })
    await call('design_doctor', { root })

    // Заблокированный переход тоже обязан попадать в схему.
    await call('design_advance', { slug, root })

    await call('design_resolve', { query: 'лендинг мероприятия', root })
    await call('design_palette', { brand: '#21A038', root })
    // live=no — без сети; ответ всё равно обязан совпасть со схемой.
    await call('design_sources', { live: 'no', root })

    writeFileSync(join(dir, '00-brief.md'), '# бриф\n')
    await call('design_advance', { slug, root })
    writeFileSync(join(dir, '01-audience.md'), '# ца\n')
    await call('design_advance', { slug, root })
    writeFileSync(join(dir, '02-flows.md'), '# пути\n')
    await call('design_advance', { slug, root })

    mkdirSync(join(dir, 'references'), { recursive: true })
    writeFileSync(join(dir, 'references', 'ref-1.md'), '# реф 1\n')
    writeFileSync(join(dir, 'references', 'ref-2.md'), '# реф 2\n')
    references(dir)
    await call('design_gate', { slug, gate: 'g0-direction', root })
    await call('design_advance', { slug, root })

    await call('design_scaffold', { slug, screen: 'home', kind: 'skeleton', root })
    await call('design_gate', { slug, gate: 'g1-skeleton', root })
    await call('design_advance', { slug, root })

    await call('design_scaffold', { slug, screen: 'home', kind: 'prototype', root })
    await call('design_gate', { slug, gate: 'g2-prototype', root })
    await call('design_advance', { slug, root })

    await call('design_resolve', { query: 'лендинг мероприятия', brand: '#21A038', slug, root })
    const projectDir = join(root, 'design-flow', slug)
    legacyProject(root, slug)
    variants(projectDir)
    await call('design_direction', { slug, root })
    await call('design_scaffold', { slug, screen: 'home', kind: 'visual', root })
    await finishStatic(call, { slug, root }, projectDir, 'home')
    visualEvidence(projectDir, 'home')
    await call('design_gate', { slug, gate: 'g3-visual', root })
    await call('design_advance', { slug, root })

    mkdirSync(join(dir, 'qc'), { recursive: true })
    writeFileSync(join(dir, 'qc', 'report.md'), '# отчёт\n')
    await call('design_gate', { slug, gate: 'g4-wcag', root })
    await call('design_advance', { slug, root })

    await call('design_handoff', { slug, root })
    await call('design_gate', { slug, gate: 'g5-handoff', root })
    const done = await call('design_advance', { slug, root })
    assert.equal(done.status, 'complete')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
