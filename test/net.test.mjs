import { test } from 'node:test'
import assert from 'node:assert/strict'
import { collectLive, extractPage, fetchPage } from '../lib/net.js'

const html = `<!doctype html><html><head>
<title>Test &amp; Co</title>
<meta name="description" content="A description">
<meta property="og:title" content="OG title">
</head><body>
<h1>Hello <em>world</em></h1><h2>Second</h2>
<a href="/pricing">Pricing</a>
<script>bad()</script>
<style>.x{color:red}</style>
<p>Body text here.</p>
</body></html>`

test('extractPage pulls title, meta, headings, links and text', () => {
  const page = extractPage(html, 'https://example.com/base')
  assert.equal(page.title, 'Test & Co')
  assert.equal(page.description, 'A description')
  assert.deepEqual(page.headings.map((h) => h.text), ['Hello world', 'Second'])
  assert.equal(page.links[0].url, 'https://example.com/pricing')
  assert.equal(page.links[0].text, 'Pricing')
  assert.match(page.text, /Body text here/)
  assert.doesNotMatch(page.text, /bad\(\)|color:red/)
})

test('fetchPage reads a mocked response and caps bytes', async () => {
  const mock = async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } })
  const page = await fetchPage('https://example.com', { fetchImpl: mock })
  assert.equal(page.status, 200)
  assert.equal(page.ok, true)
  assert.equal(page.title, 'Test & Co')
  assert.equal(page.truncated, false)

  const tiny = await fetchPage('https://example.com', { fetchImpl: mock, maxBytes: 40 })
  assert.equal(tiny.truncated, true)
  assert.ok(tiny.html.length <= 40)
})

test('fetchPage rejects non-http URLs', async () => {
  await assert.rejects(() => fetchPage('file:///etc/passwd', { fetchImpl: async () => new Response('') }))
})

test('collectLive keeps failures per source instead of throwing', async () => {
  const mock = async (url) => {
    if (url.includes('bad')) throw new Error('boom')
    return new Response(html, { status: 200 })
  }
  const live = await collectLive([
    { id: 'good', url: 'https://good.example', title: 'Good' },
    { id: 'bad', url: 'https://bad.example', title: 'Bad' },
  ], { fetchImpl: mock })
  assert.equal(live.results.length, 2)
  assert.equal(live.results[0].ok, true)
  assert.equal(live.results[1].ok, false)
  assert.match(live.results[1].error, /boom/)
})
