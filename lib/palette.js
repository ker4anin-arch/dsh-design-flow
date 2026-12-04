// Генератор палитр: любой brand-цвет → семантическая светлая и тёмная палитра.
// Контраст не «на глаз»: каждая пара текста проходит проверку WCAG AA.
import { bestOn, contrastRatio, ensureContrast, hexToHsl, hslToHex, mix, normalizeHex, tonalScale } from './color.js'

function semantic(light) {
  return {
    primary: light.primary,
    onPrimary: bestOn(light.primary),
    secondary: light.secondary,
    onSecondary: bestOn(light.secondary),
    accent: light.accent,
    onAccent: bestOn(light.accent),
    background: light.background,
    foreground: light.foreground,
    card: light.card,
    cardForeground: light.cardForeground,
    muted: light.muted,
    mutedForeground: light.mutedForeground,
    border: light.border,
    destructive: light.destructive,
    onDestructive: bestOn(light.destructive),
    success: light.success,
    onSuccess: bestOn(light.success),
    warning: light.warning,
    onWarning: bestOn(light.warning),
    ring: light.ring,
    link: light.link,
  }
}

function finish(p) {
  const out = semantic(p)
  // Явная проверка: если шрифт на карточке не проходит, правим только текст.
  out.cardForeground = ensureContrast(out.cardForeground, out.card, 4.5)
  out.mutedForeground = ensureContrast(out.mutedForeground, out.background, 4.5)
  out.link = ensureContrast(out.link, out.background, 4.5)
  out.ring = ensureContrast(out.ring, out.background, 3)
  return out
}

export function lightPalette(brand, accent, background = '#FFFFFF') {
  const bg = normalizeHex(background) || '#FFFFFF'
  const primary = ensureContrast(brand, bg, 3)
  const accentColor = ensureContrast(accent || mix(primary, '#F59E0B', 0.55), bg, 3)
  const secondary = ensureContrast(mix(primary, bg, 0.35), bg, 3)
  const foreground = ensureContrast('#0F172A', bg, 4.5)
  const card = mix(bg, '#FFFFFF', 0.4)
  return finish({
    primary,
    secondary,
    accent: accentColor,
    background: bg,
    foreground,
    card,
    cardForeground: foreground,
    muted: mix(bg, foreground, 0.06),
    mutedForeground: mix(foreground, bg, 0.45),
    border: mix(bg, foreground, 0.14),
    destructive: ensureContrast('#DC2626', bg, 3),
    success: ensureContrast('#15803D', bg, 4.5),
    warning: ensureContrast('#B45309', bg, 4.5),
    ring: primary,
    link: primary,
  })
}

export function darkPalette(brand, accent) {
  const hsl = hexToHsl(brand) || { h: 220, s: 0.7 }
  const bg = hslToHex(hsl.h, 0.25, 0.07)
  const card = hslToHex(hsl.h, 0.18, 0.11)
  const foreground = ensureContrast('#F8FAFC', bg, 4.5)
  const primary = ensureContrast(brand, bg, 4.5)
  const secondary = ensureContrast(mix(brand, '#FFFFFF', 0.25), bg, 4.5)
  const accentColor = ensureContrast(accent || mix(brand, '#F59E0B', 0.5), bg, 4.5)
  return finish({
    primary,
    secondary,
    accent: accentColor,
    background: bg,
    foreground,
    card,
    cardForeground: foreground,
    muted: hslToHex(hsl.h, 0.14, 0.15),
    mutedForeground: hslToHex(hsl.h, 0.08, 0.72),
    border: hslToHex(hsl.h, 0.16, 0.24),
    destructive: ensureContrast('#F87171', bg, 4.5),
    success: ensureContrast('#4ADE80', bg, 4.5),
    warning: ensureContrast('#FBBF24', bg, 4.5),
    ring: primary,
    link: primary,
  })
}

export function generatePalette({ brand, accent, background, mode = 'both' } = {}) {
  const b = normalizeHex(brand)
  if (!b) throw new Error('brand должен быть hex-цветом, например #2563EB')
  const a = accent ? normalizeHex(accent) : null
  if (accent && !a) throw new Error('accent должен быть hex-цветом')
  const light = lightPalette(b, a, background)
  const dark = mode === 'light' ? null : darkPalette(b, a)
  return {
    brand: b,
    accent: a,
    light,
    dark,
    scales: { primary: tonalScale(b), ...(a ? { accent: tonalScale(a) } : {}) },
    contrast: {
      light: report(light),
      dark: dark ? report(dark) : null,
    },
  }
}

export const TEXT_PAIRS = [
  ['foreground', 'background', 'Основной текст'],
  ['foreground', 'card', 'Текст на карточке'],
  ['cardForeground', 'card', 'Текст карточки (роль)'],
  ['mutedForeground', 'background', 'Вторичный текст'],
  ['onPrimary', 'primary', 'Текст на primary'],
  ['onSecondary', 'secondary', 'Текст на secondary'],
  ['onAccent', 'accent', 'Текст на accent'],
  ['onDestructive', 'destructive', 'Текст на destructive'],
  ['link', 'background', 'Ссылка на фоне'],
]

export const UI_PAIRS = [
  ['ring', 'background', 'Кольцо фокуса на фоне'],
  ['ring', 'card', 'Кольцо фокуса на карточке'],
]

export function pairReport(palette, pairs, threshold) {
  return pairs.map(([fg, bg, label]) => {
    const ratio = contrastRatio(palette[fg], palette[bg])
    return {
      foreground: fg,
      background: bg,
      label,
      ratio: ratio === null ? null : Math.round(ratio * 100) / 100,
      threshold,
      pass: ratio !== null && ratio >= threshold,
    }
  })
}

export function report(palette) {
  if (!palette) return null
  return { text: pairReport(palette, TEXT_PAIRS, 4.5), ui: pairReport(palette, UI_PAIRS, 3) }
}

export function failedPairs(contrast, mode = 'light') {
  const group = contrast?.[mode]?.text ? contrast[mode] : mode === 'light' ? contrast : contrast?.dark
  if (!group?.text || !group?.ui) return []
  return [...group.text, ...group.ui].filter((p) => !p.pass).map((p) => ({ ...p, mode }))
}
