import { existsSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { generatePalette } from '../lib/palette.js'
import { buildTokens, tokensCss, vuetifyTheme } from '../lib/handoff.js'
import { makeTools } from '../lib/tools.js'
import { readProject, slugify } from '../lib/state.js'

import { picker, exec, variants, prepareVisual } from '../support/fixtures.mjs'

const ctx = picker()
const tools = Object.fromEntries(makeTools(ctx).map((t) => [t.name, t]))
const run = (name, args) => tools[name].execute(args, exec)

test('any brand yields AA-safe light and dark palettes', () => {
  for (const brand of ['#2563EB', '#FACC15', '#16A34A', '#DB2777', '#111827', '#F97316']) {
    const p = generatePalette({ brand, accent: '#F59E0B', mode: 'both' })
    for (const mode of ['light', 'dark']) {
      const pairs = [...p.contrast[mode].text, ...p.contrast[mode].ui]
      const failed = pairs.filter((x) => !x.pass)
      assert.deepEqual(failed, [], `${brand} ${mode}: ${failed.map((x) => `${x.foreground}/${x.background} ${x.ratio}`).join(', ')}`)
    }
    assert.notEqual(p.light.background, p.dark.background)
    assert.notEqual(p.light.foreground, p.dark.foreground)
    assert.match(p.light.primary, /^#[0-9A-F]{6}$/)
    assert.match(p.dark.primary, /^#[0-9A-F]{6}$/)
    assert.ok(p.scales.primary[500])
  }
})

test('light and dark tokens, CSS and Vuetify theme are emitted', () => {
  const { light, dark } = generatePalette({ brand: '#2563EB' })
  const project = { title: 'Токены', slug: 'tokens', stack: { framework: 'vue3-vuetify' }, designSystem: { palette: light, darkPalette: dark } }
  const tokens = buildTokens(project)
  assert.ok(tokens.colorDark, 'colorDark group expected')
  assert.equal(tokens.colorDark.primary.$value, dark.primary)
  const css = tokensCss(project)
  assert.match(css, /\[data-theme="dark"\]/)
  assert.match(css, /--color-on-primary/)
  assert.match(css, /--color-link/)
  const js = vuetifyTheme(project)
  assert.match(js, /export const dark = \{/)
  assert.match(js, /dark: true/)
  assert.match(js, /designFlowTheme = \{ light, dark \}/)
})

test('design_palette applies a custom brand to the project', async () => {
  const root = mkdtempSync(join(tmpdir(), 'design-flow-palette-'))
  const slug = slugify('Свой бренд')
  try {
    await run('design_start', { title: 'Свой бренд', root })
    const result = await run('design_palette', { brand: '#DB2777', accent: '#F59E0B', slug, root })
    assert.equal(result.ok, true)
    assert.equal(result.applied, true)
    assert.equal(result.failed.length, 0)
    const project = readProject(root, slug)
    assert.equal(project.designSystem.paletteSource, 'brand')
    assert.equal(project.designSystem.palette.primary, result.light.primary)
    assert.equal(project.designSystem.darkPalette.primary, result.dark.primary)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('design_resolve with mode=light skips the dark palette', async () => {
  const root = mkdtempSync(join(tmpdir(), 'design-flow-resolve-'))
  const slug = slugify('Только светлая')
  try {
    await run('design_start', { title: 'Только светлая', root })
    const result = await run('design_resolve', { query: 'финтех дашборд', slug, mode: 'light', root })
    assert.equal(result.ok, true)
    assert.equal(result.summary.dark, false)
    const project = readProject(root, slug)
    assert.equal(project.designSystem.darkPalette, null)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('design_resolve with a brand generates a dark palette by default', async () => {
  const root = mkdtempSync(join(tmpdir(), 'design-flow-resolve-brand-'))
  const slug = slugify('Бренд и база')
  try {
    await run('design_start', { title: 'Бренд и база', root })
    const result = await run('design_resolve', { query: 'маркетплейс доставки', brand: '#16A34A', slug, root })
    assert.equal(result.ok, true)
    assert.equal(result.summary.dark, true)
    const project = readProject(root, slug)
    assert.equal(project.designSystem.paletteSource, 'brand')
    assert.ok(project.designSystem.darkPalette)
    assert.equal(project.designSystem.darkPalette.background, result.summary.darkPalette.background)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('generated Vuetify theme with dark is valid ESM', async () => {
  const { light, dark } = generatePalette({ brand: '#2563EB' })
  const project = { title: 'Тема', slug: 'theme', designSystem: { palette: light, darkPalette: dark } }
  const dir = mkdtempSync(join(tmpdir(), 'design-flow-theme-'))
  try {
    const file = join(dir, 'theme.mjs')
    writeFileSync(file, vuetifyTheme(project), 'utf8')
    const mod = await import(pathToFileURL(file).href)
    assert.equal(mod.light.dark, false)
    assert.equal(mod.dark.dark, true)
    assert.equal(mod.dark.colors.primary, dark.primary)
    assert.equal(mod.dark.colors['on-primary'], dark.onPrimary)
    assert.equal(mod.designFlowTheme.dark.colors.background, dark.background)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('visual scaffold writes dark tokens and refreshes them on palette change', async () => {
  const root = mkdtempSync(join(tmpdir(), 'design-flow-visual-'))
  const slug = slugify('Визуал и темы')
  try {
    await run('design_start', { title: 'Визуал и темы', screens: 'home', root })
    await run('design_palette', { brand: '#16A34A', slug, root })
    const dir = join(root, 'design-flow', slug)
    await prepareVisual(run, root, slug)
    variants(dir)
    assert.equal((await run('design_direction', { slug, root })).status, 'approved')
    assert.equal((await run('design_scaffold', { slug, screen: 'home', kind: 'visual', root })).ok, true)
    const first = readFileSync(join(dir, 'tokens.css'), 'utf8')
    assert.match(first, /\[data-theme="dark"\]/)
    assert.match(first, /--color-on-primary/)
    assert.equal(existsSync(join(dir, 'screens', 'home', 'index.html')), false)

    await run('design_palette', { brand: '#DB2777', slug, root })
    const second = readFileSync(join(dir, 'tokens.css'), 'utf8')
    assert.notEqual(first, second)
    assert.match(second, /#DB2777|#DE3B83/i)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
