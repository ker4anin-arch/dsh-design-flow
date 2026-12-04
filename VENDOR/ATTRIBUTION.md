# Вендорные материалы

Плагин содержит снимки сторонних материалов. Оба источника — MIT; тексты лицензий лежат рядом.

## ui-ux-pro-max

- Источник: https://github.com/nextlevelbuilder/ui-ux-pro-max-skill
- Лицензия: MIT, Copyright (c) 2024 Next Level Builder — см. `VENDOR/ui-ux-pro-max-LICENSE`.
- Снимок: 2026-12-04, ветка `main`.
- Что взято (`data/ui-ux-pro-max/`):
  - `styles.csv`, `colors.csv`, `typography.csv`, `products.csv`, `ui-reasoning.csv`, `ux-guidelines.csv`, `landing.csv`, `motion.csv`, `charts.csv`, `icons.csv`, `app-interface.csv`, `catalog-summary.json`
  - `stacks/vue.csv`, `stacks/react.csv`, `stacks/html-tailwind.csv`
- Что не взято: `google-fonts.csv`, `phosphor-icons-upstream.json`, `data-provenance.json`, `google-font-licenses.json` — крупные каталоги, для пайплайна не нужны.
- Изменения: файлы не менялись. Разбор CSV и BM25 — собственная реализация плагина (`lib/csv.js`, `lib/search.js`), не код upstream.

## designer-skills

- Источник: https://github.com/owl-listener/designer-skills
- Автор: MC Dean / Owl-Listener.
- Лицензия: MIT — см. `VENDOR/designer-skills-LICENSE`.
- Снимок: 2026-12-04, ветка `main`.
- Что взято: 20 файлов `SKILL.md` (полный список — `skills/manifest.json`).
- Изменения: файлы не менялись. При загрузке в каталог навыков плагин добавляет в конец текста раздел «В плагине design-flow» (`lib/skills.js`); на диске снимок остаётся исходным.

## Источники референсов

Шесть сайтов из `lib/sources.js` не вендорятся: плагин хранит URL, назначение и правило использования, а по запросу скачивает страницы и кэширует снимки в проекте (`references/live/`). Локальные выгрузки в `ref-inspect/` принадлежат пользователю и не входят в пакет.
