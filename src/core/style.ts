import type { SduiNode } from './node'

// The bounded style layer: a small, closed set of visual props the built-in
// components read. A color is a hex string or a semantic theme token, a weight is
// a known name, a size/radius is a number — validated at render time and simply
// ignored when unrecognized (render-what-you-can). Never author-supplied CSS.

export interface SduiRGBA {
  red: number
  green: number
  blue: number
  alpha: number
}

/// Parse `#RGB`, `#RRGGBB`, or `#RRGGBBAA` (the leading `#` is optional).
export function parseHexColor(hex: string): SduiRGBA | undefined {
  let s = hex.trim()
  if (s.startsWith('#')) s = s.slice(1)
  if (s.length === 0 || !/^[0-9A-Fa-f]+$/.test(s)) return undefined
  const channel = (value: number, shift: number) => ((value >>> shift) & 0xff) / 255
  switch (s.length) {
    case 3: {
      const n = parseInt([...s].map((c) => c + c).join(''), 16)
      return { red: channel(n, 16), green: channel(n, 8), blue: channel(n, 0), alpha: 1 }
    }
    case 6: {
      const n = parseInt(s, 16)
      return { red: channel(n, 16), green: channel(n, 8), blue: channel(n, 0), alpha: 1 }
    }
    case 8: {
      const n = parseInt(s, 16)
      return { red: channel(n, 24), green: channel(n, 16), blue: channel(n, 8), alpha: channel(n, 0) }
    }
    default:
      return undefined
  }
}

/// v1.1 — semantic color tokens; each resolves to `var(--sdui-color-<name>, <fallback>)`
/// so a host theme (dark mode, brand) restyles every screen.
export const COLOR_TOKENS: Readonly<Record<string, string>> = {
  primary: '#0A66C2',
  onPrimary: '#FFFFFF',
  secondary: '#5B6B7F',
  surface: '#F2F4F7',
  onSurface: '#111827',
  background: '#FFFFFF',
  muted: '#6B7280',
  border: '#D1D5DB',
  success: '#15803D',
  warning: '#B45309',
  danger: '#B91C1C'
}

/// A CSS color for a hex string or a semantic token, or `undefined`.
export function color(value: string): string | undefined {
  if (Object.prototype.hasOwnProperty.call(COLOR_TOKENS, value)) return `var(--sdui-color-${value}, ${COLOR_TOKENS[value]})`
  const c = parseHexColor(value)
  if (!c) return undefined
  const to255 = (v: number) => Math.round(v * 255)
  return `rgba(${to255(c.red)}, ${to255(c.green)}, ${to255(c.blue)}, ${+c.alpha.toFixed(4)})`
}

/// A known font weight name, as a CSS `font-weight`, or `undefined`.
export function fontWeight(name: string): number | undefined {
  switch (name) {
    case 'ultralight': return 100
    case 'thin': return 200
    case 'light': return 300
    case 'regular': return 400
    case 'medium': return 500
    case 'semibold': return 600
    case 'bold': return 700
    case 'heavy': return 800
    case 'black': return 900
    default: return undefined
  }
}

/// The text styles, at the platform's default type sizes.
export function textStyle(style: string): { size: number; weight: number } {
  switch (style) {
    case 'title': return { size: 28, weight: 700 }
    case 'headline': return { size: 17, weight: 600 }
    case 'caption': return { size: 12, weight: 400 }
    default: return { size: 16, weight: 400 }
  }
}

/// spec 2.3 — a text's typography beyond size / weight: `font` (a NAME — never CSS: a host
/// maps it with `--sdui-font-<name>`; rounded / serif / mono have built-in stacks; any other
/// identifier falls back to the inherited font), `transform`, `letterSpacing` (px, -5…20) and
/// `lineHeight` (a multiple of the size, 0.8…3). Out-of-range or unknown values are ignored.
export const FONT_STACKS: Readonly<Record<string, string>> = {
  rounded: 'ui-rounded, "SF Pro Rounded", "Nunito", system-ui, sans-serif',
  serif: 'ui-serif, Georgia, "Times New Roman", serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
}
const TRANSFORMS = ['uppercase', 'lowercase', 'capitalize']

export function typography(node: SduiNode): Record<string, string> {
  const out: Record<string, string> = {}
  const font = node.string('font')
  if (/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(font)) out.fontFamily = `var(--sdui-font-${font}, ${FONT_STACKS[font] ?? 'inherit'})`
  const transform = node.string('transform')
  if (TRANSFORMS.includes(transform)) out.textTransform = transform
  const spacing = num(node, 'letterSpacing')
  if (spacing !== undefined && spacing >= -5 && spacing <= 20) out.letterSpacing = `${spacing}px`
  const line = num(node, 'lineHeight')
  if (line !== undefined && line >= 0.8 && line <= 3) out.lineHeight = String(line)
  return out
}

/// spec 2.7 — the per-corner radius props (`cornerRadius<Corner>`) and their logical CSS longhands
export const CORNERS = ['TopLeading', 'TopTrailing', 'BottomLeading', 'BottomTrailing'] as const
const CORNER_CSS = ['borderStartStartRadius', 'borderStartEndRadius', 'borderEndStartRadius', 'borderEndEndRadius'] as const

const num = (node: SduiNode, key: string): number | undefined => {
  const v = node.value(key)
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

/// The shared container style props (`padding`, `background`, `cornerRadius`,
/// `foreground`), applied only when present.
export function sharedStyle(node: SduiNode, defaults: { padding?: number; background?: string; cornerRadius?: number } = {}): Record<string, string> {
  const style: Record<string, string> = {}
  const padding = num(node, 'padding') ?? defaults.padding
  // spec 2.2 — paddingHorizontal / paddingVertical override `padding` on their sides
  const ph = num(node, 'paddingHorizontal')
  const pv = num(node, 'paddingVertical')
  if (ph !== undefined || pv !== undefined) style.padding = `${pv ?? padding ?? 0}px ${ph ?? padding ?? 0}px`
  else if (padding !== undefined) style.padding = `${padding}px`
  const background = color(node.string('background')) ?? (defaults.background !== undefined ? color(defaults.background) : undefined)
  if (background) style.background = background
  const radius = num(node, 'cornerRadius') ?? defaults.cornerRadius
  // spec 2.7 — one radius per corner (0–200), each overriding `cornerRadius` there; written as
  // the four logical longhands only (no shorthand beside them), so leading / trailing follow
  // the text direction
  const corners = CORNERS.map((c) => { const v = num(node, `cornerRadius${c}`); return v !== undefined && v >= 0 && v <= 200 ? v : undefined })
  if (corners.some((v) => v !== undefined)) {
    CORNER_CSS.forEach((k, i) => { style[k] = `${corners[i] ?? radius ?? 0}px` })
    style.overflow = 'hidden'
  } else if (radius !== undefined) {
    style.borderRadius = `${radius}px`
    style.overflow = 'hidden'
  }
  const foreground = color(node.string('foreground'))
  if (foreground) style.color = foreground
  // spec 2.2 — an outline: borderColor (+ borderWidth, default 1; a width alone uses `border`)
  const borderColor = color(node.string('borderColor'))
  const borderWidth = num(node, 'borderWidth')
  if (borderColor || (borderWidth !== undefined && borderWidth > 0)) {
    style.border = `${borderWidth !== undefined && borderWidth >= 0 ? borderWidth : 1}px solid ${borderColor ?? color('border')}`
  }
  const shadow = SHADOWS[node.string('shadow')]
  if (shadow) style.boxShadow = shadow
  // spec 2.2 — pin: stays on screen at the bottom (or top) of the page while it scrolls
  const pin = node.string('pin')
  if (pin === 'bottom' || pin === 'top') {
    style.position = 'sticky'
    style[pin] = '0'
    style.zIndex = '1'
    if (pin === 'bottom') style.marginTop = 'auto'
  }
  return style
}

/// spec 2.2 — `shadow`: small · medium (below the component) · top (above it: a pinned footer)
const SHADOWS: Readonly<Record<string, string>> = {
  small: '0 1px 3px rgba(0, 0, 0, 0.12)',
  medium: '0 4px 16px rgba(0, 0, 0, 0.12)',
  top: '0 -4px 12px rgba(0, 0, 0, 0.06)'
}

export { num as numberProp }
