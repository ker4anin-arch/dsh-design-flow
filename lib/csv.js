// Минимальный RFC 4180 CSV-парсер: кавычки, удвоенные кавычки, переводы строк
// внутри полей. Данные ui-ux-pro-max содержат и то, и другое, поэтому
// split(',') здесь не годится.
export function parseCsv(text) {
  const src = String(text).replace(/^\uFEFF/, '')
  const rows = []
  let row = []
  let field = ''
  let quoted = false

  for (let i = 0; i < src.length; i += 1) {
    const c = src[i]
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          quoted = false
        }
      } else {
        field += c
      }
      continue
    }
    if (c === '"') {
      quoted = true
    } else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else if (c !== '\r') {
      field += c
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  const header = (rows.shift() || []).map((k) => k.trim())
  return rows
    .filter((r) => r.some((v) => v.trim() !== ''))
    .map((r) => {
      const out = {}
      header.forEach((key, i) => {
        out[key] = (r[i] ?? '').trim()
      })
      return out
    })
}
