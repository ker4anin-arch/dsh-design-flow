import { test } from 'node:test'
import assert from 'node:assert/strict'
import { prototypeHtml, skeletonHtml, visualHtml } from '../lib/templates.js'

test('visual template consumes project tokens and toggles theme', () => {
  const html = visualHtml({ title: 'Демо', screen: 'checkout' })
  assert.match(html, /href="\.\.\/\.\.\/tokens\.css"/)
  assert.match(html, /var\(--color-primary/)
  assert.match(html, /var\(--color-background/)
  assert.match(html, /id="theme-toggle"/)
  assert.match(html, /data-theme/)
  assert.doesNotMatch(html, /--brand:/)
})

test('skeleton and prototype keep semantics and dialog focus', () => {
  const skeleton = skeletonHtml({ title: 'Демо', screen: 'checkout' })
  assert.match(skeleton, /data-region="header"/)
  assert.match(skeleton, /data-region="main"/)
  assert.match(skeleton, /<a class="skip" href="#main">/)

  const prototype = prototypeHtml({ title: 'Демо', screen: 'checkout' })
  assert.match(prototype, /role="tablist"/)
  assert.match(prototype, /role="tabpanel"/)
  assert.match(prototype, /<dialog/)
  assert.match(prototype, /prefers-reduced-motion/)
})
