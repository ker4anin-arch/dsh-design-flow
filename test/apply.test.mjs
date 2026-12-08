import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Writable } from 'node:stream'
import { apply } from '../lib/index.js'

function fakeCtx() {
  const registered = { tools: [], providers: [], routes: [] }
  const ctx = {
    effect: (fn) => fn(),
    skills: { registerProvider: (factory) => { registered.providers.push(factory()); return () => {} } },
    tools: { register: (tool) => { registered.tools.push(tool); return () => {} } },
    inject: (deps, callback) => {
      if (deps.includes('webServer')) {
        callback({
          effect: (fn) => fn(),
          webServer: { register: (route) => { registered.routes.push(route); return () => {} } },
        })
      }
    },
    get: () => null,
  }
  return { ctx, registered }
}

function fakeRes() {
  const chunks = []
  const out = { status: 0, headers: null, body: '' }
  const res = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(Buffer.from(chunk))
      cb()
    },
  })
  res.writeHead = (status, headers) => {
    out.status = status
    out.headers = headers
  }
  res.on('finish', () => {
    out.body = Buffer.concat(chunks).toString('utf8')
  })
  res.out = out
  const done = new Promise((resolve) => res.on('finish', resolve))
  return { res, out, done }
}

test('apply registers the skill provider, seventeen tools and the web route', async () => {
  const { ctx, registered } = fakeCtx()
  apply(ctx)
  assert.equal(registered.providers.length, 1)
  assert.equal(registered.tools.length, 17)
  assert.deepEqual(registered.tools.map((t) => t.name).sort(), [
    'design_advance', 'design_brand', 'design_compare', 'design_direction', 'design_doctor', 'design_elements', 'design_gate', 'design_handoff', 'design_list', 'design_motion', 'design_palette', 'design_resolve', 'design_scaffold', 'design_sources', 'design_start', 'design_status', 'design_visual_check',
  ])
  assert.equal(registered.routes.length, 1)
  assert.equal(registered.routes[0].path, '/design-flow')
  const candidates = await registered.providers[0].list()
  assert.equal(candidates.length, 20)
  const loaded = await registered.providers[0].get(candidates.find((c) => c.name === 'handoff-spec'))
  assert.match(loaded.content, /В плагине design-flow/)
})

test('catalog route returns a project and file route serves only project files', async () => {
  const root = mkdtempSync(join(tmpdir(), 'design-flow-route-'))
  const { ctx, registered } = fakeCtx()
  apply(ctx)
  const route = registered.routes[0]
  try {
    const start = registered.tools.find((t) => t.name === 'design_start')
    await start.execute({ title: 'Роут-тест', root }, { agent: null, signal: null })

    const catalog = fakeRes()
    await route.handler({ url: `/design-flow/api/catalog?root=${encodeURIComponent(root)}`, method: 'GET' }, catalog.res)
    await catalog.done
    assert.equal(catalog.out.status, 200)
    const body = JSON.parse(catalog.out.body)
    assert.equal(body.projects.length, 1)
    assert.equal(body.projects[0].slug, 'rout-test')

    const file = fakeRes()
    await route.handler({ url: `/design-flow/files?root=${encodeURIComponent(root)}&slug=rout-test&file=${encodeURIComponent('README.md')}`, method: 'GET' }, file.res)
    await file.done
    assert.equal(file.out.status, 200)
    assert.match(file.out.headers['content-type'], /markdown/)
    assert.match(file.out.body, /Роут-тест/)

    const escape = fakeRes()
    await route.handler({ url: `/design-flow/files?root=${encodeURIComponent(root)}&slug=rout-test&file=${encodeURIComponent('../project.json')}`, method: 'GET' }, escape.res)
    await escape.done
    assert.equal(escape.out.status, 403)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('comparison viewer keeps its screenshots, reference images and section anchors on the file route', async t => {
  const { references, variants } = await import('../support/fixtures.mjs')
  const { visualDirections } = await import('../lib/review.js')
  const { writeComparison } = await import('../lib/comparison.js')
  const root = mkdtempSync(join(tmpdir(), 'design-flow-compare-route-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const { ctx, registered } = fakeCtx()
  apply(ctx)
  const { slug, path } = await registered.tools.find((x) => x.name === 'design_start').execute({ root, title: 'Board' }, {})
  references(path)
  variants(path)
  writeComparison(path, visualDirections(path))
  const query = new URLSearchParams({ root, slug, file: 'visual/compare.html' })
  const file = fakeRes()
  await registered.routes[0].handler({ url: '/design-flow/files?' + query, method: 'GET' }, file.res)
  await file.done
  assert.equal(file.out.status, 200)
  assert.match(file.out.body, /file=visual%2Fa-desktop\.png/)
  assert.match(file.out.body, /file=references%2Fevidence%2Fagenda\.png/)
  assert.match(file.out.body, /file=visual%2Fa\.html#agenda/)
  assert.match(file.out.headers['content-security-policy'], /default-src 'none'/)
})

test('private brand extracts stay out of web artifact files', async t => {
  const root = mkdtempSync(join(tmpdir(), 'design-flow-brand-route-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const { ctx, registered } = fakeCtx()
  apply(ctx)
  const { slug, path } = await registered.tools.find((x) => x.name === 'design_start').execute({ root, title: 'Brand test' }, {})
  mkdirSync(join(path, 'brand/sources'), { recursive: true })
  writeFileSync(join(path, 'brand/sources/private.md'), 'Private brand source')
  const handler = registered.routes[0].handler
  const files = fakeRes()
  const ref = new URLSearchParams({ root, slug, file: 'brand/sources/private.md' })
  await handler({ url: '/design-flow/files?' + ref, method: 'GET' }, files.res)
  await files.done
  assert.equal(files.out.status, 403)
  const project = fakeRes()
  await handler({ url: '/design-flow/api/project?' + ref, method: 'GET' }, project.res)
  await project.done
  assert.ok(!JSON.parse(project.out.body).files.includes('brand/sources/private.md'))
})
