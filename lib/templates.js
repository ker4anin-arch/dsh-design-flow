// Стартовые шаблоны экранов. Это каркас, а не финальный дизайн: модель
// заменяет контент и блоки, но семантика, фокус и reduced-motion уже верные.

const WIRE_CSS = `
:root { --wire: #e5e7eb; --wire-strong: #9ca3af; --ink: #111827; --bg: #ffffff; --muted: #6b7280; }
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; color: var(--ink); background: var(--bg); line-height: 1.5; }
.skip { position: absolute; left: -999px; }
.skip:focus { left: 12px; top: 12px; z-index: 10; background: #fff; padding: 8px 12px; border: 2px solid var(--ink); }
.wrap { max-width: 1200px; margin: 0 auto; padding: 16px; }
header, nav, main, aside, footer { border: 2px dashed var(--wire-strong); padding: 16px; margin: 8px 0; }
[data-region]::before { content: attr(data-region); display: block; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); margin-bottom: 8px; }
h1 { font-size: 32px; margin: 0 0 8px; }
.row { display: grid; gap: 12px; grid-template-columns: repeat(12, 1fr); }
.col-4 { grid-column: span 4; } .col-6 { grid-column: span 6; } .col-8 { grid-column: span 8; } .col-12 { grid-column: span 12; }
.block { background: var(--wire); border-radius: 8px; min-height: 88px; }
.block.tall { min-height: 180px; }
.stack { display: grid; gap: 12px; }
.muted { color: var(--muted); font-size: 14px; }
@media (max-width: 768px) { .col-4, .col-6, .col-8 { grid-column: span 12; } h1 { font-size: 26px; } }
`

const BASE_JS = `
const dialog = document.querySelector('dialog')
document.querySelectorAll('[data-open-dialog]').forEach((b) => b.addEventListener('click', () => dialog && dialog.showModal()))
document.querySelectorAll('[data-tab]').forEach((tab) => tab.addEventListener('click', () => {
  const group = tab.closest('[role="tablist"]')
  if (!group) return
  group.querySelectorAll('[role="tab"]').forEach((t) => t.setAttribute('aria-selected', String(t === tab)))
  group.querySelectorAll('[role="tab"]').forEach((t) => { t.tabIndex = t === tab ? 0 : -1 })
  const panel = document.getElementById(tab.getAttribute('aria-controls'))
  if (panel) panel.hidden = false
  group.querySelectorAll('[role="tab"]').forEach((t) => {
    const p = document.getElementById(t.getAttribute('aria-controls'))
    if (p && t !== tab) p.hidden = true
  })
}))
`

function page({ title, screen, css, body, js = '', head = '' }) {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} — ${escapeHtml(screen)}</title>
${head}
<style>${css}</style>
</head>
<body>
<a class="skip" href="#main">К основному содержимому</a>
<div class="wrap">
${body}
</div>
<script>${js}</script>
</body>
</html>
`
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

export function skeletonHtml({ title, screen }) {
  return page({
    title,
    screen,
    css: WIRE_CSS,
    body: `<header data-region="header">
  <div class="row">
    <div class="col-8"><h1>${escapeHtml(title)}</h1><p class="muted">Скелетон экрана «${escapeHtml(screen)}»: структура без визуала.</p></div>
    <div class="col-4"><div class="block" style="min-height:48px"></div></div>
  </div>
</header>
<nav data-region="nav" aria-label="Основная навигация">
  <div class="row"><div class="col-12"><div class="block" style="min-height:48px"></div></div></div>
</nav>
<main id="main" data-region="main">
  <section class="stack">
    <h2>Заголовок секции</h2>
    <div class="row">
      <div class="col-8"><div class="block tall"></div></div>
      <div class="col-4"><div class="block tall"></div></div>
    </div>
  </section>
  <section class="stack">
    <h2>Ключевые блоки</h2>
    <div class="row">
      <div class="col-4"><div class="block"></div></div>
      <div class="col-4"><div class="block"></div></div>
      <div class="col-4"><div class="block"></div></div>
    </div>
  </section>
</main>
<aside data-region="aside" aria-label="Дополнительно"><div class="block"></div></aside>
<footer data-region="footer"><p class="muted">Футер</p></footer>`,
  })
}

export function prototypeHtml({ title, screen }) {
  return page({
    title,
    screen,
    css: WIRE_CSS + `
.tablist { display: flex; gap: 8px; }
[role="tab"] { border: 2px solid var(--wire-strong); background: #fff; padding: 8px 12px; border-radius: 999px; cursor: pointer; }
[role="tab"][aria-selected="true"] { background: var(--ink); color: #fff; }
[role="tab"]:focus-visible, button:focus-visible { outline: 3px solid #2563eb; outline-offset: 2px; }
dialog { border: 2px solid var(--ink); border-radius: 12px; padding: 24px; max-width: 480px; }
dialog::backdrop { background: rgb(0 0 0 / .4); }
button { min-height: 44px; padding: 10px 16px; border-radius: 8px; border: 2px solid var(--ink); background: #fff; cursor: pointer; }
button.primary { background: var(--ink); color: #fff; }
@media (prefers-reduced-motion: no-preference) { dialog[open] { animation: pop 160ms ease-out; } @keyframes pop { from { opacity: 0; transform: translateY(4px) } to { opacity: 1; transform: none } } }
`,
    body: `<header data-region="header">
  <div class="row">
    <div class="col-8"><h1>${escapeHtml(title)}</h1><p class="muted">Прототип: кликабельные состояния без финального визуала.</p></div>
    <div class="col-4"><button class="primary" data-open-dialog type="button">Открыть диалог</button></div>
  </div>
</header>
<nav data-region="nav" aria-label="Основная навигация">
  <div class="tablist" role="tablist" aria-label="Разделы">
    <button role="tab" id="tab-1" aria-controls="panel-1" aria-selected="true" type="button">Обзор</button>
    <button role="tab" id="tab-2" aria-controls="panel-2" aria-selected="false" tabindex="-1" type="button">Детали</button>
  </div>
</nav>
<main id="main" data-region="main">
  <section id="panel-1" role="tabpanel" aria-labelledby="tab-1">
    <h2>Обзор</h2>
    <div class="row">
      <div class="col-8"><div class="block tall"></div></div>
      <div class="col-4"><div class="block tall"></div></div>
    </div>
  </section>
  <section id="panel-2" role="tabpanel" aria-labelledby="tab-2" hidden>
    <h2>Детали</h2>
    <div class="row"><div class="col-12"><div class="block tall"></div></div></div>
  </section>
</main>
<dialog aria-labelledby="dlg-title">
  <h2 id="dlg-title">Подтверждение</h2>
  <p>Проверьте состояние: диалог закрывается по Escape и возвращает фокус.</p>
  <form method="dialog" style="display:flex; gap:8px; justify-content:flex-end; margin-top:16px">
    <button value="cancel" type="submit">Отмена</button>
    <button class="primary" value="ok" type="submit">Подтвердить</button>
  </form>
</dialog>`,
    js: BASE_JS,
  })
}

export function visualHtml({ title, screen }) {
  const themeJs = `
const themeButton = document.getElementById('theme-toggle')
if (themeButton) themeButton.addEventListener('click', () => {
  const isDark = document.documentElement.dataset.theme === 'dark'
  document.documentElement.dataset.theme = isDark ? 'light' : 'dark'
  themeButton.setAttribute('aria-pressed', String(!isDark))
  themeButton.textContent = isDark ? 'Тёмная тема' : 'Светлая тема'
})
`
  return page({
    title,
    screen,
    head: '<link rel="stylesheet" href="../../tokens.css">',
    css: `
* { box-sizing: border-box; }
html[data-theme="dark"] { color-scheme: dark; }
html[data-theme="light"] { color-scheme: light; }
body { margin: 0; font-family: var(--font-body, system-ui, sans-serif); color: var(--color-foreground, #111827); background: var(--color-background, #ffffff); line-height: 1.5; }
h1, h2, h3 { font-family: var(--font-heading, system-ui, sans-serif); line-height: 1.25; margin: 0 0 8px; }
h1 { font-size: clamp(30px, 5vw, 56px); letter-spacing: -0.02em; }
.wrap { max-width: 1120px; margin: 0 auto; padding: 24px; }
.skip { position: absolute; left: -999px; } .skip:focus { left: 12px; top: 12px; background: var(--color-card, #fff); padding: 8px 12px; border: 2px solid var(--color-foreground, #111); }
header { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; padding: 20px 0; border-bottom: 1px solid var(--color-border, #e5e7eb); }
.brand { font-weight: 700; letter-spacing: -0.01em; }
nav { display: flex; gap: 12px; flex-wrap: wrap; }
a { color: var(--color-link, var(--color-primary, #2563eb)); }
.hero { display: grid; gap: 24px; grid-template-columns: 1.2fr .8fr; align-items: center; padding: 56px 0; }
.hero p { color: var(--color-muted-foreground, #6b7280); font-size: 18px; max-width: 56ch; }
.actions { display: flex; gap: 12px; margin-top: 20px; flex-wrap: wrap; }
button, .btn { min-height: 44px; padding: 10px 18px; border-radius: 999px; border: 1px solid var(--color-border, #e5e7eb); background: var(--color-card, #fff); color: var(--color-foreground, #111); font: inherit; cursor: pointer; }
.btn.primary, button.primary { background: var(--color-primary, #2563eb); border-color: var(--color-primary, #2563eb); color: var(--color-on-primary, #fff); }
.theme-toggle { min-height: 36px; padding: 6px 12px; font-size: 13px; }
:where(a, button, .btn):focus-visible { outline: 3px solid var(--color-ring, var(--color-primary, #2563eb)); outline-offset: 3px; }
.cards { display: grid; gap: 16px; grid-template-columns: repeat(3, 1fr); padding: 24px 0; }
.card { border: 1px solid var(--color-border, #e5e7eb); border-radius: 16px; padding: 20px; background: var(--color-card, #fff); }
.card h3 { font-size: 18px; } .card p { color: var(--color-muted-foreground, #6b7280); margin: 0; }
.stats { display: grid; gap: 16px; grid-template-columns: repeat(4, 1fr); padding: 24px 0; border-top: 1px solid var(--color-border, #e5e7eb); }
.stat b { display: block; font-size: 28px; } .stat span { color: var(--color-muted-foreground, #6b7280); font-size: 14px; }
footer { border-top: 1px solid var(--color-border, #e5e7eb); padding: 24px 0; color: var(--color-muted-foreground, #6b7280); font-size: 14px; }
dialog { border: 1px solid var(--color-border, #e5e7eb); border-radius: 16px; padding: 24px; background: var(--color-card, #fff); color: var(--color-foreground, #111); }
dialog::backdrop { background: rgb(0 0 0 / .45); }
@media (max-width: 900px) { .hero, .cards, .stats { grid-template-columns: 1fr; } }
@media (prefers-reduced-motion: no-preference) {
  .card { transition: transform 180ms cubic-bezier(0,0,.2,1), box-shadow 180ms; }
  .card:hover { transform: translateY(-2px); box-shadow: 0 8px 24px rgb(0 0 0 / .12); }
  .hero h1 { animation: rise 360ms cubic-bezier(0,0,.2,1) both; }
  @keyframes rise { from { opacity: 0; transform: translateY(8px) } to { opacity: 1; transform: none } }
}
`,
    body: `<header>
  <div class="brand">${escapeHtml(title)}</div>
  <nav aria-label="Основная навигация"><a href="#features">Возможности</a> · <a href="#contact">Контакты</a></nav>
  <button id="theme-toggle" class="theme-toggle" type="button" aria-pressed="false">Тёмная тема</button>
</header>
<main id="main">
  <section class="hero">
    <div>
      <p class="muted">${escapeHtml(screen)}</p>
      <h1>${escapeHtml(title)}</h1>
      <p>Визуальный слой: палитра, типографика и движение из дизайн-системы проекта. Замените текст на реальный.</p>
      <div class="actions">
        <button class="primary" type="button" data-open-dialog>Основное действие</button>
        <a class="btn" href="#features">Узнать больше</a>
      </div>
    </div>
    <div class="card" aria-hidden="true"><div style="height:220px;border-radius:12px;background:linear-gradient(135deg,var(--color-primary,#2563eb),var(--color-accent,#7c3aed));opacity:.18"></div></div>
  </section>
  <section id="features" class="cards" aria-label="Ключевые возможности">
    <article class="card"><h3>Быстро</h3><p>Короткий путь к первой ценности.</p></article>
    <article class="card"><h3>Понятно</h3><p>Один экран — одно решение.</p></article>
    <article class="card"><h3>Доступно</h3><p>Контраст AA и клавиатура.</p></article>
  </section>
  <section class="stats" aria-label="Показатели">
    <div class="stat"><b>4.5:1</b><span>минимум контраста</span></div>
    <div class="stat"><b>44px</b><span>тач-цель</span></div>
    <div class="stat"><b>200ms</b><span>типовая анимация</span></div>
    <div class="stat"><b>2</b><span>темы из токенов</span></div>
  </section>
</main>
<footer id="contact">© ${new Date().getFullYear()} ${escapeHtml(title)}. Прототип design-flow.</footer>
<dialog aria-labelledby="dlg-title">
  <h2 id="dlg-title">Действие</h2>
  <p>Проверьте фокус: Escape закрывает диалог и возвращает фокус на кнопку.</p>
  <form method="dialog"><button class="primary" value="ok">Закрыть</button></form>
</dialog>`,
    js: BASE_JS + themeJs,
  })
}

export function templateFor(kind, data) {
  if (kind === 'skeleton') return skeletonHtml(data)
  if (kind === 'prototype') return prototypeHtml(data)
  if (kind === 'visual') return visualHtml(data)
  throw new Error(`неизвестный шаблон: ${kind} (skeleton / prototype / visual)`)
}
