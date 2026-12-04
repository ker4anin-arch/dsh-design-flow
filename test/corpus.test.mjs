import { test } from 'node:test'
import assert from 'node:assert/strict'
import { designSystem, search, stats, tokenize, normalizeQuery } from '../lib/search.js'
import { parseCsv } from '../lib/csv.js'

test('CSV parser handles quotes, commas and newlines inside fields', () => {
  const rows = parseCsv('name,notes\n"A, B","line 1\nline 2"\nC,"say ""hi"""\n')
  assert.equal(rows.length, 2)
  assert.equal(rows[0].name, 'A, B')
  assert.equal(rows[0].notes, 'line 1\nline 2')
  assert.equal(rows[1].notes, 'say "hi"')
})

test('vendored corpus has the expected row counts', () => {
  assert.deepEqual(stats(), {
    products: 194,
    styles: 89,
    colors: 194,
    typography: 74,
    landing: 34,
    motion: 20,
    ux: 141,
    charts: 25,
    icons: 105,
    app: 32,
    reasoning: 194,
  })
})

test('Russian product query resolves to a complete design system', () => {
  const ds = designSystem('финтех банк дашборд для аналитики')
  assert.ok(ds, 'design system expected')
  assert.equal(ds.product['Product Type'], 'Financial Dashboard')
  assert.match(ds.palette.Primary, /^#[0-9A-F]{6}$/i)
  assert.match(ds.palette.Background, /^#[0-9A-F]{6}$/i)
  assert.ok(ds.typography['Heading Font'])
  assert.ok(ds.typography['Body Font'])
  assert.ok(ds.landing['Pattern Name'])
  assert.ok(ds.motion.length >= 1)
  assert.ok(ds.ux.length >= 1, 'UX rules must not be empty')
  assert.ok(ds.ux.some((u) => ['Critical', 'High'].includes(u.Severity)))
})

test('English query works and keeps source traceability', () => {
  const ds = designSystem('food delivery marketplace checkout')
  assert.ok(ds.product['Product Type'])
  assert.ok(ds.style['Style Category'])
  assert.ok(ds.palette.Notes || ds.palette.Primary)
})

test('normalizeQuery translates Russian design terms', () => {
  assert.match(normalizeQuery('маркетплейс доставки еды'), /marketplace/)
  assert.match(normalizeQuery('финтех'), /fintech/)
  assert.ok(tokenize('онбординг пользователя').includes('onboarding'))
})

test('domain search finds a style by name', () => {
  const rows = search('styles', 'glassmorphism', 3)
  assert.ok(rows.length >= 1)
  assert.ok(rows.some((r) => /glass/i.test(r['Style Category'])))
})
