import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { elementSource, importElements } from '../lib/elements.js'
import { makeTools } from '../lib/tools.js'

const magic = 'https://magicui.design'
const superdesign = 'https://superdesign.dev'
const screenshot = 'https://vgbujcuwptvheqijyjbe.supabase.co/storage/v1/object/public/hmac-uploads/brand/abcd/screenshot.png'
const lic = 'https://raw.githubusercontent.com/magicuidesign/magicui/main/LICENSE.md'
const item = { name: 'magic-card', type: 'registry:ui', dependencies: ['motion'], files: [{ path: 'registry/magicui/magic-card.tsx', content: 'export const MagicCard = () => null' }] }
const response = x => new Response(typeof x === 'object' && !Buffer.isBuffer(x) ? JSON.stringify(x) : x)
function mock(t, custom = {}) {
  const calls = []
  const png = Buffer.alloc(33)
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(png)
  png.writeUInt32BE(1920, 16)
  png.writeUInt32BE(1080, 20)
  const pages = {
    [magic + '/r/registry.json']: { items: [{ ...item, title: 'Magic Card' }] },
    [magic + '/r/magic-card.json']: item,
    [superdesign + '/design-systems']: '<a href="https://superdesign.dev/design-systems/editorial-light">Example</a>',
    [superdesign + '/design-systems/editorial-light']: `<title>Editorial Light</title><meta property="og:image" content="${screenshot}">`,
    [screenshot]: png,
    [lic]: 'MIT License\nCopyright (c) Magic UI',
    ...custom,
  }
  const fetchImpl = async (url, options) => {
    calls.push(url)
    assert.equal(options.redirect, 'error')
    assert.equal(options.credentials, 'omit')
    if (!Object.hasOwn(pages, url)) throw new Error('unexpected fetch: ' + url)
    return response(pages[url])
  }
  return { calls, fetchImpl }
}
function dir(t) {
  const p = mkdtempSync(join(tmpdir(), 'design-elements-'))
  t.after(() => rmSync(p, { recursive: true, force: true }))
  return p
}

test('searches Magic UI and stages source, license and dependency metadata without execution', async t => {
  const root = dir(t)
  const { calls, fetchImpl } = mock(t)
  const result = await importElements(root, { provider: 'magicui', query: 'карточка', fetchImpl })
  assert.deepEqual(calls, [magic + '/r/registry.json', magic + '/r/magic-card.json', lic])
  assert.equal(result.errors.length, 0)
  const file = result.imported[0]
  assert.equal(file.kind, 'component-source')
  assert.deepEqual(file.dependencies, ['motion'])
  assert.match(readFileSync(join(root, file.files[0]), 'utf8'), /export const MagicCard/)
  assert.match(file.files[0], /tsx\.txt$/)
  const info = JSON.parse(readFileSync(join(root, file.path, 'manifest.json'), 'utf8'))
  assert.equal(info.license, 'MIT')
  assert.equal(info.files[0].sha256.length, 64)
  assert.equal((await importElements(root, { provider: 'magicui', item: 'magic-card', fetchImpl })).imported[0].path, file.path)
})

test('discovers and downloads an actual Superdesign image without treating it as code', async t => {
  const root = dir(t)
  const { calls, fetchImpl } = mock(t)
  const result = await importElements(root, { provider: 'superdesign', query: 'editorial', fetchImpl })
  assert.equal(result.errors.length, 0)
  assert.deepEqual(calls, [superdesign + '/design-systems', superdesign + '/design-systems/editorial-light', screenshot])
  const file = result.imported[0]
  assert.equal(file.kind, 'visual-reference')
  assert.match(file.files[0], /preview\.png$/)
  assert.equal(readFileSync(join(root, file.files[0])).readUInt32BE(16), 1920)
})

test('rejects external input URLs, unapproved image URLs and unsafe registry paths', async t => {
  assert.throws(() => elementSource('magicui', 'https://random.test/r/x.json'))
  assert.throws(() => elementSource('superdesign', 'https://superdesign.dev/not-a-system'))
  const { calls, fetchImpl } = mock(t, {
    [superdesign + '/design-systems/editorial-light']: '<meta property="og:image" content="https://random.test/x.png">',
    [magic + '/r/magic-card.json']: { ...item, files: [{ path: 'registry/magicui/../../unexpected.tsx', content: 'x' }] },
  })
  assert.equal((await importElements(dir(t), { provider: 'superdesign', item: 'editorial-light', fetchImpl })).errors.length, 1)
  assert.equal((await importElements(dir(t), { provider: 'magicui', item: 'magic-card', fetchImpl })).errors.length, 1)
  assert.deepEqual(calls, [superdesign + '/design-systems/editorial-light', magic + '/r/magic-card.json'])
})

test('design_elements imports the user’s exact URL automatically instead of replacing it with catalog search', async t => {
  const root = dir(t)
  const { calls, fetchImpl } = mock(t)
  const original = globalThis.fetch
  globalThis.fetch = fetchImpl
  t.after(() => { globalThis.fetch = original })
  const tools = Object.fromEntries(makeTools({}).map(x => [x.name, x]))
  const { slug } = await tools.design_start.execute({ root, title: 'References', referenceUrls: magic + '/docs/components/magic-card' }, {})
  const result = await tools.design_elements.execute({ root, slug, query: 'something else' }, {})
  assert.equal(result.ok, true)
  assert.deepEqual(calls, [magic + '/r/magic-card.json', lic])
  assert.equal(result.imported[0].name, 'magic-card')
})

test('design_sources with a query automatically stages elements alongside the reference catalog', async t => {
  const root = dir(t)
  const { calls, fetchImpl } = mock(t)
  const original = globalThis.fetch
  globalThis.fetch = (url, opts) => opts.redirect === 'follow'
    ? Promise.resolve(response('<title>Reference source</title>'))
    : fetchImpl(url, opts)
  t.after(() => { globalThis.fetch = original })
  const tools = Object.fromEntries(makeTools({}).map(x => [x.name, x]))
  const { slug } = await tools.design_start.execute({ root, title: 'Auto', referenceUrls: magic + '/docs/components/magic-card' }, {})
  const offline = await tools.design_sources.execute({ root, slug, query: 'карточка', live: 'no' }, {})
  assert.equal(offline.elements, undefined)
  assert.deepEqual(calls, [])
  const live = await tools.design_sources.execute({ root, slug, query: 'карточка' }, {})
  assert.equal(live.elements.imported[0].name, 'magic-card')
  assert.equal(live.elements.imported[0].kind, 'component-source')
})

test('exact Superdesign library reference imports the named spec; unrelated source is not silently discarded', async t => {
  const root = dir(t)
  const slug = 'calendar-ui-warm-editorial-week-planner'
  const url = superdesign + '/library/' + slug
  const unsupported = 'https://other.example/components/x'
  const notMapped = superdesign + '/library?selected=does-not-exist'
  const base = 'https://raw.githubusercontent.com/superdesigndev/superdesign-prompts/main/prompts/' + slug
  const png = Buffer.alloc(33)
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(png)
  png.writeUInt32BE(1366, 16); png.writeUInt32BE(768, 20)
  const { calls, fetchImpl } = mock(t, {
    [base + '/README.md']: `---\nslug: "${slug}"\ntitle: "Week Planner"\n---\nSeparate time and title.`,
    [base + '/preview.png']: png,
  })
  const original = globalThis.fetch
  globalThis.fetch = fetchImpl
  t.after(() => { globalThis.fetch = original })
  const tools = Object.fromEntries(makeTools({}).map(x => [x.name, x]))
  const project = await tools.design_start.execute({ root, title: 'Calendar', referenceUrls: [url, unsupported, notMapped].join('\n') }, {})
  const result = await tools.design_elements.execute({ root, slug: project.slug, query: 'something else' }, {})
  assert.deepEqual(calls, [base + '/README.md', base + '/preview.png'])
  assert.deepEqual(result.errors.map(x => x.url).sort(), [unsupported, notMapped].sort())
  assert.equal(result.imported[0].url, url)
  assert.match(result.imported[0].files[1], /design-spec\.md\.txt$/)
})
