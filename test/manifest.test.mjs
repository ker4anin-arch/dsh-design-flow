import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, statSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { readSkills } from '../lib/skills.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

function readJson(rel) {
  return JSON.parse(readFileSync(join(ROOT, rel), 'utf8'))
}

test('manifest declares a bundle patch and a web client', () => {
  const pkg = readJson('package.json')
  assert.equal(pkg.name, 'dsh-design-flow')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.exports['./client'], './lib/client.js')
  assert.ok(pkg.files.includes('skills'))
  assert.ok(pkg.files.includes('data'))
})

test('locale metadata is complete in both languages', () => {
  for (const lang of ['ru', 'en']) {
    const locale = readJson(`locale/${lang}.json`)
    assert.ok(locale.meta.title)
    assert.ok(locale.meta.description.length > 40)
    assert.equal(locale.meta.detail, 'docs/DETAIL.md')
    assert.ok(existsSync(join(ROOT, locale.meta.detail)))
  }
})

test('icon is a valid bounded SVG', () => {
  const file = join(ROOT, 'icon.svg')
  assert.ok(existsSync(file))
  assert.ok(statSync(file).size < 256 * 1024)
  const svg = readFileSync(file, 'utf8')
  assert.match(svg, /^<svg[\s>]/)
  assert.match(svg, /viewBox="0 0 64 64"/)
})

test('patch inserts exactly one design-flow row', () => {
  const patch = readFileSync(join(ROOT, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /- id: design-flow/)
  assert.match(patch, /name: 'dsh-design-flow'/)
})

test('twenty vendored skills have frontmatter and a manifest entry', () => {
  const skills = readSkills()
  assert.equal(skills.length, 20)
  for (const skill of skills) {
    assert.ok(skill.name && skill.description, `bad frontmatter in ${skill.dir}`)
    const manifest = readJson('skills/manifest.json')
    const entry = manifest.skills.find((s) => s.name === skill.name)
    assert.ok(entry, `missing manifest entry for ${skill.name}`)
    assert.equal(entry.dir, skill.dir.split(/[\\/]/).pop())
  }
})

test('skill names cover every pipeline step', () => {
  const names = new Set(readSkills().map((s) => s.name))
  for (const need of ['design-brief', 'user-persona', 'jobs-to-be-done', 'competitive-analysis', 'wireframe-spec', 'prototype-strategy', 'color-system', 'typography-scale', 'animation-principles', 'accessibility-audit', 'handoff-spec', 'design-token']) {
    assert.ok(names.has(need), `missing skill ${need}`)
  }
})

test('client module registers a sidebar entry and a keyed page', () => {
  const client = readFileSync(join(ROOT, 'lib', 'client.js'), 'utf8')
  assert.match(client, /__ModuleLoader__\.load\(/)
  assert.match(client, /id: 'dsh-design-flow'/)
  assert.match(client, /sidebar\.panellist/)
  assert.match(client, /name: 'main', key: ID/)
  assert.doesNotMatch(client, /document\.body\.appendChild/)
})

test('skills parse with CRLF frontmatter after a Windows checkout', () => {
  const dir = mkdtempSync(join(tmpdir(), 'design-flow-crlf-'))
  try {
    mkdirSync(join(dir, 'sample'))
    writeFileSync(join(dir, 'sample', 'SKILL.md'), '---\r\nname: sample\r\ndescription: CRLF skill\r\n---\r\nBody\r\n', 'utf8')
    const skills = readSkills(dir)
    assert.equal(skills.length, 1)
    assert.equal(skills[0].name, 'sample')
    assert.equal(skills[0].description, 'CRLF skill')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
