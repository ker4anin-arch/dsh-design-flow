// Цветовая математика: hex ↔ HSL, WCAG-контраст, подбор читаемого цвета.
// Без зависимостей — всё, что нужно для генерации светлой и тёмной палитры.
export function normalizeHex(value) {
  const v = String(value || '').trim()
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v)
  if (!m) return null
  const hex = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1]
  return `#${hex.toUpperCase()}`
}

export function hexToRgb(hex) {
  const h = normalizeHex(hex)
  if (!h) return null
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
}

export function rgbToHex(r, g, b) {
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)))
  return `#${[r, g, b].map((v) => clamp(v).toString(16).padStart(2, '0')).join('')}`.toUpperCase()
}

export function rgbToHsl(r, g, b) {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  let h = 0
  let s = 0
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h /= 6
  }
  return { h: h * 360, s, l }
}

export function hslToRgb(h, s, l) {
  const hh = (((h % 360) + 360) % 360) / 360
  if (s === 0) {
    const v = l * 255
    return [v, v, v]
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const hue = (t) => {
    let v = t
    if (v < 0) v += 1
    if (v > 1) v -= 1
    if (v < 1 / 6) return p + (q - p) * 6 * v
    if (v < 1 / 2) return q
    if (v < 2 / 3) return p + (q - p) * (2 / 3 - v) * 6
    return p
  }
  return [hue(hh + 1 / 3) * 255, hue(hh) * 255, hue(hh - 1 / 3) * 255]
}

export function hexToHsl(hex) {
  const rgb = hexToRgb(hex)
  return rgb ? rgbToHsl(...rgb) : null
}

export function hslToHex(h, s, l) {
  const [r, g, b] = hslToRgb(h, s, l)
  return rgbToHex(r, g, b)
}

export function luminance(hex) {
  const rgb = hexToRgb(hex)
  if (!rgb) return null
  const lin = rgb.map((c) => {
    const v = c / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
}

export function contrastRatio(a, b) {
  const la = luminance(a)
  const lb = luminance(b)
  if (la === null || lb === null) return null
  const light = Math.max(la, lb)
  const dark = Math.min(la, lb)
  return (light + 0.05) / (dark + 0.05)
}

export function mix(a, b, t) {
  const ca = hexToRgb(a)
  const cb = hexToRgb(b)
  if (!ca || !cb) return normalizeHex(a) || normalizeHex(b)
  return rgbToHex(
    ca[0] + (cb[0] - ca[0]) * t,
    ca[1] + (cb[1] - ca[1]) * t,
    ca[2] + (cb[2] - ca[2]) * t,
  )
}

export function bestOn(background) {
  const black = contrastRatio('#000000', background)
  const white = contrastRatio('#FFFFFF', background)
  return black >= white ? '#000000' : '#FFFFFF'
}

// Двигает светлоту, пока контраст не достигнет цели. Направление — от фона:
// на светлом фоне цвет темнеет, на тёмном светлеет.
export function ensureContrast(foreground, background, target = 4.5) {
  const fg = normalizeHex(foreground)
  const bg = normalizeHex(background)
  if (!fg || !bg) return fg || bg
  if (contrastRatio(fg, bg) >= target) return fg
  const hsl = hexToHsl(fg)
  const darken = (luminance(bg) ?? 1) > 0.5
  let l = hsl.l
  for (let i = 0; i < 100; i += 1) {
    l += darken ? -0.015 : 0.015
    if (l <= 0 || l >= 1) break
    const candidate = hslToHex(hsl.h, hsl.s, l)
    if (contrastRatio(candidate, bg) >= target) return candidate
  }
  return bestOn(bg)
}

export function tonalScale(hex) {
  const hsl = hexToHsl(hex)
  if (!hsl) return null
  const stops = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]
  const lightness = [97, 93, 85, 75, 64, 50, 42, 34, 27, 20, 14]
  const out = {}
  stops.forEach((stop, i) => {
    const s = stop <= 100 ? Math.max(0.1, hsl.s * 0.7) : stop >= 900 ? Math.min(1, hsl.s * 1.05) : hsl.s
    out[stop] = hslToHex(hsl.h, s, lightness[i] / 100)
  })
  return out
}
