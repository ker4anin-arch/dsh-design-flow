import { mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'

export const comparisonFile = 'visual/compare.html'
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c])

export function writeComparison(dir, proof) {
  const visual = realpathSync(join(dir, 'visual'))
  if (!visual.startsWith(realpathSync(dir) + sep)) throw new Error('Папка visual должна находиться внутри проекта.')
  const article = ({ id, name, layout, hero, uses }) => {
    const slug = id.toLowerCase()
    return `<article><h2>${esc(id)} · ${esc(name)}</h2><p>${esc(layout)}. ${esc(hero)}</p>
    <div class="frames"><figure><a href="${slug}.html"><img src="${slug}-desktop.png" alt="Вариант ${id}, desktop"></a><figcaption>Desktop · открыть HTML</figcaption></figure>
    <figure><img src="${slug}-mobile.png" alt="Вариант ${id}, mobile"><figcaption>Мобильный экран</figcaption></figure></div>
    <h3>Что перенесено</h3>${uses.map(({ ref, apply, target }) => {
      const source = proof.references.find((r) => r.id === ref)
      return `<div class="transfer"><img loading="lazy" src="../${esc(source.screenshot)}" alt="Кадр источника"><div><a href="${esc(source.url)}" rel="noreferrer">${esc(source.screen)}</a>
      <p>${esc(apply)}</p><a href="${slug}.html#${esc(target)}">Увидеть этот блок ↗</a></div></div>`
    }).join('')}</article>`
  }
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Сравнение направлений A/B</title>
  <style>*{box-sizing:border-box}body{margin:0;padding:clamp(16px,4vw,48px);background:#f2f1e9;color:#14251e;font:16px/1.5 system-ui,sans-serif}main{max-width:1480px;margin:auto}h1{font-size:clamp(32px,5vw,62px);line-height:1;letter-spacing:-.05em;margin:0 0 16px}article{min-width:0;background:#fff;padding:clamp(14px,2vw,24px);border:1px solid #cdd1c8}h2{margin:0 0 10px}.options,.frames,.transfer{display:grid;gap:14px}.options{grid-template-columns:repeat(2,minmax(0,1fr));margin-top:24px}.frames{grid-template-columns:2fr 1fr}.transfer{grid-template-columns:minmax(0,1fr) minmax(0,2fr);border-top:1px solid #cdd1c8;padding:14px 0}.transfer p{margin:6px 0}figure{margin:0}img{display:block;width:100%;height:auto;border:1px solid #cdd1c8}a{color:#14563e;overflow-wrap:anywhere}figcaption{font-size:13px;margin-top:6px}@media(max-width:850px){.options{grid-template-columns:1fr}}</style></head>
  <body><main><h1>Два направления</h1><p>Слева и справа — варианты одного прототипа. Ниже каждого кадра — исходный пример и что перенесли из него.</p><div class="options">${proof.candidates.map(article).join('')}</div></main></body></html>\n`
  const temp = mkdtempSync(join(visual, '.comparison-'))
  try {
    writeFileSync(join(temp, 'compare.html'), html, { encoding: 'utf8', mode: 0o644 })
    renameSync(join(temp, 'compare.html'), join(visual, 'compare.html'))
  } finally { rmSync(temp, { recursive: true, force: true }) }
  return comparisonFile
}
