// sdui-r 2.8 — languages. A template and a value set may name the language of their texts
// (`language`) and carry `locales`: per language, the props that differ from that default, by
// component id. The backend signs one document per language (each without `locales`) and
// delivery answers the one the app asks for (`Accept-Language`), else the default — so a
// screen the engine gets is already in one language. `resolveTemplateLanguage` /
// `resolveValuesLanguage` do the same here (the Studio's preview, a document read unsigned).
import { SduiError } from './errors'
import { SduiNode } from './node'
import { SduiValue, type SduiProps } from './value'

/// per language: component id → the props that differ from the default language
export type Locales = Readonly<Record<string, { readonly components: Readonly<Record<string, { readonly props?: SduiProps }>> }>>

const LANGUAGE = /^[a-z]{2,3}(-[A-Z]{2})?$/

export const isLanguage = (value: unknown): value is string => typeof value === 'string' && LANGUAGE.test(value)

/// `locales` of a decoded document (shape only; ids are checked against the template by the validator)
export function decodeLocales(raw: unknown, path: string): Locales {
  if (raw == null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) throw SduiError.decode(`${path}: expected an object`)
  const out: Record<string, { components: Record<string, { props?: SduiProps }> }> = {}
  for (const [lang, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!isLanguage(lang)) throw SduiError.decode(`${path}.${lang}: not a language tag (id, en, en-US)`)
    const e = entry as { components?: unknown } | null
    if (typeof e !== 'object' || e === null || typeof e.components !== 'object' || e.components === null || Array.isArray(e.components)) {
      throw SduiError.decode(`${path}.${lang}.components: required object is missing`)
    }
    const components: Record<string, { props?: SduiProps }> = {}
    for (const [id, value] of Object.entries(e.components as Record<string, unknown>)) {
      const v = value as { props?: unknown } | null
      if (typeof v !== 'object' || v === null) throw SduiError.decode(`${path}.${lang}.components.${id}: expected an object`)
      components[id] = v.props == null ? {} : { props: SduiValue.decodeObject(v.props, `${path}.${lang}.components.${id}.props`) }
    }
    out[lang] = { components }
  }
  return out
}

/// `locales` as JSON (languages and ids sorted; a component without props left out)
export function localesJSON(locales: Locales): Record<string, unknown> | undefined {
  const langs = Object.keys(locales).sort()
  if (langs.length === 0) return undefined
  const out: Record<string, unknown> = {}
  for (const lang of langs) {
    const components: Record<string, unknown> = {}
    for (const id of Object.keys(locales[lang]!.components).sort()) {
      const props = locales[lang]!.components[id]!.props
      if (props && Object.keys(props).length > 0) components[id] = { props }
    }
    out[lang] = { components }
  }
  return out
}

/// The language to answer for an app that asks for `wanted` (most wanted first, e.g. from
/// `Accept-Language` or `navigator.languages`), among `available`; else `fallback`. `en-US`
/// matches `en-US`, then `en`; letter case does not matter (`EN-us` is `en-US`), like the backend.
export function pickLanguage(wanted: readonly string[], available: readonly string[], fallback: string): string {
  for (const tag of wanted) {
    const [lang, region] = tag.split('-')
    const w = region === undefined ? lang!.toLowerCase() : `${lang!.toLowerCase()}-${region.toUpperCase()}`
    if (available.includes(w)) return w
    const primary = w.split('-')[0]!
    if (available.includes(primary)) return primary
  }
  return fallback
}

/// a node tree with `overrides[id].props` merged over each node's props (shallow; null removes)
export function applyNodeLocale(node: SduiNode, overrides: Readonly<Record<string, { readonly props?: SduiProps }>>): SduiNode {
  const own = node.id !== undefined ? overrides[node.id]?.props : undefined
  const props: SduiProps = { ...node.props }
  for (const [key, value] of Object.entries(own ?? {})) {
    if (value === null) delete props[key]
    else props[key] = value
  }
  return new SduiNode({ id: node.id, order: node.order, type: node.type, props, action: node.action, children: node.children.map((c) => applyNodeLocale(c, overrides)) })
}
