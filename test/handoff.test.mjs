import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { contrastRatio, buildTokens, tokensCss, vuetifyTheme, handoffDoc, qaChecklist, contrastReport } from '../lib/handoff.js'

const project = {
  slug: 'demo',
  title: 'Демо',
  stack: { framework: 'vue3-vuetify' },
  designSystem: {
    productType: 'Financial Dashboard',
    style: 'Minimalism & Swiss Style',
    styleId: 'minimalism-and-swiss-style',
    palette: {
      primary: '#2563EB', onPrimary: '#FFFFFF', secondary: '#3B82F6', onSecondary: '#000000',
      accent: '#EA580C', onAccent: '#000000', background: '#F8FAFC', foreground: '#1E293B',
      card: '#FFFFFF', cardForeground: '#1E293B', muted: '#E9EFF8', mutedForeground: '#475569',
      border: '#E2E8F0', destructive: '#DC2626', onDestructive: '#FFFFFF', ring: '#2563EB',
    },
    fonts: { heading: 'IBM Plex Sans', body: 'IBM Plex Sans', url: null, import: null },
    typographyName: 'Technical Precision',
    landing: 'Real-Time / Operations Landing',
    motion: [{ category: 'Hover Micro-interaction', duration: '150-200ms', easing: 'power1.out' }],
    antiPatterns: 'Excessive animation',
    ux: [{ issue: 'Keyboard Navigation', severity: 'High', do: 'Support Tab order' }],
  },
}

test('WCAG contrast math', () => {
  assert.equal(Math.round(contrastRatio('#000000', '#FFFFFF') * 100) / 100, 21)
  assert.equal(Math.round(contrastRatio('#FFFFFF', '#FFFFFF') * 100) / 100, 1)
  assert.equal(contrastRatio('not-a-color', '#fff'), null)
  const report = contrastReport(project)
  assert.ok(report.text.every((p) => p.pass), JSON.stringify(report.text.filter((p) => !p.pass)))
  assert.ok(report.ui.every((p) => typeof p.ratio === 'number'))
})

test('DTCG tokens carry $value and $type', () => {
  const tokens = buildTokens(project)
  assert.equal(tokens.color.primary.$value, '#2563EB')
  assert.equal(tokens.color.primary.$type, 'color')
  assert.equal(tokens.color['on-primary'].$value, '#FFFFFF')
  assert.equal(tokens.font.family.heading.$value, 'IBM Plex Sans')
  assert.ok(tokens.dimension['space-1'].$value.endsWith('px'))
  assert.ok(tokens.duration['duration-200'].$value.endsWith('ms'))
})

test('CSS output has variables, focus and reduced motion', () => {
  const css = tokensCss(project)
  assert.match(css, /--color-primary: #2563EB/)
  assert.match(css, /--font-heading: 'IBM Plex Sans'/)
  assert.match(css, /:focus-visible/)
  assert.match(css, /prefers-reduced-motion: reduce/)
})

test('Vuetify theme is a usable Vuetify 3 theme object', () => {
  const js = vuetifyTheme(project)
  assert.match(js, /export const light = \{/)
  assert.match(js, /designFlowTheme/)
  assert.match(js, /["']on-primary["']:\s*["']#FFFFFF["']/)
  assert.match(js, /variables:/)
})

test('handoff documents include contrast table and QA checklist', () => {
  const report = contrastReport(project)
  const doc = handoffDoc(project, report)
  assert.match(doc, /WCAG AA/)
  assert.match(doc, /createVuetify/)
  assert.match(doc, /tokens\.json/)
  assert.match(doc, /prefers-reduced-motion/)
  const qa = qaChecklist(project)
  assert.match(qa, /Контраст/)
  assert.match(qa, /Клавиатура/)
})

test('failing contrast is reported, not hidden', () => {
  const bad = {
    ...project,
    designSystem: {
      ...project.designSystem,
      palette: { ...project.designSystem.palette, foreground: '#F8FAFC', background: '#F8FAFC' },
    },
  }
  const report = contrastReport(bad)
  const failed = report.text.filter((p) => !p.pass)
  assert.ok(failed.length >= 1)
  const doc = handoffDoc(bad, report)
  assert.match(doc, /Есть непройденные пары/)
})

test('generated Vuetify theme is valid ESM with real values', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'df-theme-'))
  try {
    const file = join(dir, 'theme.mjs')
    writeFileSync(file, vuetifyTheme(project))
    const mod = await import(pathToFileURL(file).href)
    assert.equal(mod.light.dark, false)
    assert.equal(mod.light.colors.primary, '#2563EB')
    assert.equal(mod.light.colors['on-primary'], '#FFFFFF')
    assert.equal(mod.designFlowTheme.light.colors.background, '#F8FAFC')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
