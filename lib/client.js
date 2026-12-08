// design-flow · браузерная половина: панель состояния пайплайна.
// Только чтение: согласование идёт в чате, поэтому панель не пишет project.json.
window.__ModuleLoader__.load({
  id: 'dsh-design-flow',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const ID = 'design-flow'

    const LABEL = {
      ru: {
        title: 'Design Flow',
        subtitle: '9 шагов: бриф → ЦА → JTBD → референсы → скелетон → прототип → визуал → WCAG → handoff',
        refresh: 'Обновить',
        empty: 'Проектов пока нет. Создайте первый: design_start в чате.',
        emptyHint: 'Например: «Сделай дизайн оформления заказа для маркетплейса».',
        loading: 'Загружаем проекты…',
        error: 'Не удалось загрузить каталог',
        next: 'Дальше',
        gate: 'Гейт',
        staticGate: 'Статика',
        motionGate: 'Моушн',
        approved: 'принят',
        pending: 'ждёт решения',
        changes: 'нужны правки',
        artifacts: 'Артефакты',
        open: 'Открыть',
        stage: 'шаг',
        searchTitle: 'Подобрать дизайн-систему',
        searchPlaceholder: 'финтех дашборд, маркетплейс доставки еды…',
        search: 'Найти',
        searchEmpty: 'Ничего не найдено',
        palette: 'Палитра',
        darkPalette: 'Тёмная тема',
        fonts: 'Шрифты',
        style: 'Стиль',
        landing: 'Паттерн',
        done: 'готово',
        inProgress: 'в работе',
      },
      en: {
        title: 'Design Flow',
        subtitle: '9 steps: brief → audience → JTBD → references → skeleton → prototype → visual → WCAG → handoff',
        refresh: 'Refresh',
        empty: 'No projects yet. Create one with design_start in chat.',
        emptyHint: 'For example: “Design a marketplace checkout”.',
        loading: 'Loading projects…',
        error: 'Could not load the catalog',
        next: 'Next',
        gate: 'Gate',
        staticGate: 'Static design',
        motionGate: 'Motion',
        approved: 'approved',
        pending: 'awaiting decision',
        changes: 'changes needed',
        artifacts: 'Artifacts',
        open: 'Open',
        stage: 'step',
        searchTitle: 'Resolve a design system',
        searchPlaceholder: 'fintech dashboard, food delivery marketplace…',
        search: 'Search',
        searchEmpty: 'Nothing found',
        palette: 'Palette',
        darkPalette: 'Dark theme',
        fonts: 'Fonts',
        style: 'Style',
        landing: 'Pattern',
        done: 'done',
        inProgress: 'in progress',
      },
    }
    let lang = /^en\b/i.test(navigator.language) ? 'en' : 'ru'

    const CSS = `
.df-root { height: 100%; overflow: auto; background: var(--dsw-alias-bg-base, #fff); color: var(--dsw-alias-label-primary, #111); }
.df-head { position: sticky; top: 0; z-index: 2; display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; padding: 18px 22px; background: var(--dsw-specific-sidebar-fill, var(--dsw-alias-bg-layer-1, #fff)); border-bottom: 1px solid var(--dsw-alias-border-l1, #e5e7eb); }
.df-title { font-size: 16px; font-weight: 600; margin: 0; letter-spacing: -0.01em; }
.df-sub { font-size: 12px; color: var(--dsw-alias-label-secondary, #6b7280); margin: 4px 0 0; max-width: 66ch; }
.df-body { padding: 18px 22px 40px; display: grid; gap: 16px; }
.df-btn { min-height: 32px; padding: 0 12px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2, #d1d5db); background: var(--dsw-alias-bg-layer-1, #fff); color: inherit; font: inherit; font-size: 13px; cursor: pointer; }
.df-btn:hover { background: var(--dsw-alias-bg-layer-2, #f3f4f6); }
.df-btn:focus-visible, .df-card a:focus-visible, .df-input:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #2563eb); outline-offset: 2px; }
.df-card { border: 1px solid var(--dsw-alias-border-l1, #e5e7eb); border-radius: 14px; padding: 16px; background: var(--dsw-alias-bg-layer-1, #fff); display: grid; gap: 12px; }
.df-card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.df-card-title { margin: 0; font-size: 15px; font-weight: 600; }
.df-slug { font-size: 12px; color: var(--dsw-alias-label-secondary, #6b7280); font-family: ui-monospace, monospace; }
.df-badge { font-size: 11px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1, #e5e7eb); color: var(--dsw-alias-label-secondary, #6b7280); white-space: nowrap; }
.df-badge.done { color: var(--dsw-alias-state-success-primary, #15803d); border-color: currentColor; }
.df-steps { display: grid; grid-template-columns: repeat(9, minmax(0, 1fr)); gap: 6px; }
.df-step { border: 1px solid var(--dsw-alias-border-l1, #e5e7eb); border-radius: 8px; padding: 6px; min-height: 58px; display: grid; gap: 2px; align-content: start; font-size: 10px; color: var(--dsw-alias-label-secondary, #6b7280); }
.df-step b { font-size: 11px; color: var(--dsw-alias-label-primary, #111); font-weight: 600; }
.df-step.active { border-color: var(--dsw-alias-brand-primary, #2563eb); box-shadow: inset 0 0 0 1px var(--dsw-alias-brand-primary, #2563eb); }
.df-step.done { border-color: var(--dsw-alias-state-success-primary, #15803d); }
.df-step.gated { border-style: dashed; }
.df-step .df-gate { font-size: 10px; }
.df-step .df-gate.ok { color: var(--dsw-alias-state-success-primary, #15803d); }
.df-step .df-gate.wait { color: var(--dsw-alias-state-warn-primary, #b45309); }
.df-step .df-gate.chg { color: var(--dsw-alias-state-error-primary, #dc2626); }
.df-next { display: flex; gap: 8px; align-items: baseline; font-size: 13px; }
.df-next b { color: var(--dsw-alias-brand-primary, #2563eb); white-space: nowrap; }
.df-files { display: flex; flex-wrap: wrap; gap: 6px; }
.df-file { font-size: 12px; padding: 3px 8px; border-radius: 6px; border: 1px solid var(--dsw-alias-border-l1, #e5e7eb); color: inherit; text-decoration: none; }
.df-file:hover { background: var(--dsw-alias-bg-layer-2, #f3f4f6); }
.df-muted { color: var(--dsw-alias-label-secondary, #6b7280); font-size: 12px; }
.df-empty { border: 1px dashed var(--dsw-alias-border-l2, #d1d5db); border-radius: 14px; padding: 24px; text-align: center; display: grid; gap: 6px; }
.df-search { display: flex; gap: 8px; }
.df-input { flex: 1; min-height: 32px; padding: 0 10px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2, #d1d5db); background: var(--dsw-alias-bg-layer-1, #fff); color: inherit; font: inherit; font-size: 13px; }
.df-result { display: grid; gap: 10px; border-top: 1px solid var(--dsw-alias-border-l1, #e5e7eb); padding-top: 12px; }
.df-swatches { display: flex; flex-wrap: wrap; gap: 6px; }
.df-swatch { width: 44px; height: 28px; border-radius: 6px; border: 1px solid var(--dsw-alias-border-l1, #e5e7eb); }
.df-code { font-size: 11px; font-family: ui-monospace, monospace; color: var(--dsw-alias-label-secondary, #6b7280); }
.df-error { color: var(--dsw-alias-state-error-primary, #dc2626); font-size: 13px; }
.df-row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
@media (max-width: 900px) { .df-steps { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
`

    function Icon(props) {
      const s = (props && props.size) || 18
      return h('svg', { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
        h('path', { d: 'M4 6h6v4H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z' }),
        h('path', { d: 'M10 8h4M7 10v4M14 10v4M10 17h4' }))
    }

    function gateLabel(state, L) {
      if (state === 'approved') return { text: L.approved, cls: 'ok' }
      if (state === 'changes') return { text: L.changes, cls: 'chg' }
      return { text: L.pending, cls: 'wait' }
    }

    function fileUrl(p, file) {
      return `/design-flow/files?root=${encodeURIComponent(p.root)}&slug=${encodeURIComponent(p.slug)}&file=${encodeURIComponent(file)}`
    }

    function ProjectCard({ p, L }) {
      const gate = p.next?.gate || null
      return h('article', { className: 'df-card' },
        h('div', { className: 'df-card-head' },
          h('div', null,
            h('h3', { className: 'df-card-title' }, p.title),
            h('div', { className: 'df-slug' }, p.slug)),
          h('span', { className: 'df-badge' + (p.status === 'complete' ? ' done' : '') }, p.status === 'complete' ? L.done : `${L.stage} ${p.stageNo}/9`)),
        h('div', { className: 'df-steps', role: 'list' },
          p.stages.map((s) => {
            const g = s.gate ? gateLabel(s.gateStatus, L) : null
            return h('div', { key: s.id, role: 'listitem', className: 'df-step' + (s.id === p.stage ? ' active' : '') + (s.done ? ' done' : '') + (s.gate ? ' gated' : '') },
              h('b', null, `${s.no}. ${s.title}`),
              g ? h('span', { className: 'df-gate ' + g.cls }, `${L.gate}: ${g.text}`) : h('span', null, '—'))
          })),
        p.next ? h('div', { className: 'df-next' }, h('b', null, L.next + ':'), h('span', null, p.next.text)) : null,
        p.stage === 'visual' ? h('div', { className: 'df-row' },
          ...[['g3-static', L.staticGate], ['g3-visual', L.motionGate]].map(([id, title]) => {
            const status = gateLabel(p.gates[id], L)
            return h('span', { key: id, className: 'df-badge' + (status.cls === 'ok' ? ' done' : '') }, `${title}: ${status.text}`)
          })) : null,
        gate ? h('div', { className: 'df-muted' }, `${L.gate} ${gate}`) : null,
        h('div', { className: 'df-row' },
          h('span', { className: 'df-muted' }, L.artifacts + ':'),
          (p.stages.find((s) => s.id === p.stage)?.artifacts || []).flatMap((a) => a.files).map((file) =>
            h('a', { key: file, className: 'df-file', href: fileUrl(p, file), target: '_blank', rel: 'noreferrer' }, `↗ ${file}`)),
          (p.stages.find((s) => s.id === p.stage)?.artifacts || []).every((a) => a.count === 0)
            ? h('span', { className: 'df-muted' }, 'пока нет') : null))
    }

    function SearchBox({ L }) {
      const [q, setQ] = React.useState('')
      const [state, setState] = React.useState({ loading: false, data: null, error: null })
      const run = () => {
        if (!q.trim()) return
        setState({ loading: true, data: null, error: null })
        fetch(`/design-flow/api/search?q=${encodeURIComponent(q)}`)
          .then((r) => r.json().then((body) => ({ ok: r.ok, body })))
          .then(({ ok, body }) => setState({ loading: false, data: ok ? body : null, error: ok ? null : (body.error || L.searchEmpty) }))
          .catch((e) => setState({ loading: false, data: null, error: String(e) }))
      }
      const d = state.data
      return h('section', { className: 'df-card' },
        h('h3', { className: 'df-card-title' }, L.searchTitle),
        h('div', { className: 'df-search' },
          h('input', { className: 'df-input', value: q, placeholder: L.searchPlaceholder, 'aria-label': L.searchTitle, onChange: (e) => setQ(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter') run() } }),
          h('button', { className: 'df-btn', type: 'button', onClick: run }, L.search)),
        state.loading ? h('div', { className: 'df-muted', role: 'status' }, '…') : null,
        state.error ? h('div', { className: 'df-error', role: 'status' }, state.error) : null,
        d ? h('div', { className: 'df-result' },
          h('div', null, h('b', null, d.product), d.style ? h('span', { className: 'df-muted' }, ` · ${d.style}`) : null),
          d.palette ? h('div', null,
            h('div', { className: 'df-muted' }, L.palette),
            h('div', { className: 'df-swatches' }, Object.entries(d.palette).filter(([, v]) => v).map(([k, v]) => h('div', { key: k, className: 'df-swatch', style: { background: v }, title: `${k}: ${v}` })))) : null,
          d.palette ? h('div', { className: 'df-code' }, Object.entries(d.palette).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(' · ')) : null,
          d.dark ? h('div', null,
            h('div', { className: 'df-muted' }, L.darkPalette),
            h('div', { className: 'df-swatches' }, Object.entries(d.dark).filter(([, v]) => v).map(([k, v]) =>
              h('div', { key: 'd-' + k, className: 'df-swatch', style: { background: v }, title: `dark ${k}: ${v}` })))) : null,
          d.fonts ? h('div', null, h('span', { className: 'df-muted' }, L.fonts + ': '), `${d.fonts.heading} / ${d.fonts.body}`) : null,
          d.landing ? h('div', null, h('span', { className: 'df-muted' }, L.landing + ': '), d.landing) : null) : null)
    }

    function Panel() {
      const L = LABEL[lang] || LABEL.ru
      const [state, setState] = React.useState({ loading: true, data: null, error: null })
      const load = () => {
        setState((s) => ({ ...s, loading: true, error: null }))
        fetch('/design-flow/api/catalog')
          .then((r) => r.json().then((body) => ({ ok: r.ok, body })))
          .then(({ ok, body }) => setState({ loading: false, data: ok ? body : null, error: ok ? null : (body.error || L.error) }))
          .catch((e) => setState({ loading: false, data: null, error: String(e) }))
      }
      React.useEffect(load, [])
      const data = state.data
      return h('div', { className: 'df-root' },
        h('style', null, CSS),
        h('header', { className: 'df-head' },
          h('div', null,
            h('h1', { className: 'df-title' }, L.title),
            h('p', { className: 'df-sub' }, L.subtitle)),
          h('button', { className: 'df-btn', type: 'button', onClick: load }, L.refresh)),
        h('div', { className: 'df-body' },
          state.loading ? h('div', { className: 'df-muted', role: 'status' }, L.loading) : null,
          state.error ? h('div', { className: 'df-error', role: 'alert' }, state.error) : null,
          data && data.projects.length === 0 ? h('div', { className: 'df-empty' },
            h('div', null, L.empty),
            h('div', { className: 'df-muted' }, L.emptyHint)) : null,
          data ? data.projects.map((p) => h(ProjectCard, { key: p.root + p.slug, p, L })) : null,
          h(SearchBox, { L })))
    }

    function apply(ctx) {
      ctx.inject(['locale'], (c) => {
        const push = (snap) => { lang = snap.active }
        push(c.locale.getSnapshot())
        c.on('locale/change', push)
      })
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register({ name: 'sidebar.panellist', id: ID, order: 7, label: () => (LABEL[lang] || LABEL.ru).title }, Icon))
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: ID }, Panel))
    }

    exports.isPlugin = true
    exports.inject = ['slots']
    exports.apply = apply
    return module.exports
  },
})
