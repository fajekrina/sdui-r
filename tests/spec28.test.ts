// spec 2.8 — languages: a template and a value set name their `language` and carry `locales`
// (per language, the props that differ from the default). The document in one language, the
// Studio's helpers (edit a page or a template in one language), the language picked for an app,
// and the engine showing an unsigned document in the app's language.
import { describe, expect, it } from 'vitest'
import { devEngine, fixture } from './helpers'
import { TemplateDocument, ValuesDocument, pickLanguage, utf8 } from '../src/core'
import { languagesOf, mergePage, mergePageIn, splitPage, splitPageIn, splitTemplateIn } from '../src/builder'
import { acceptLanguage } from '../src/browser'
import { SchemaValidator } from '../src/core'

const promoJSON = JSON.parse(new TextDecoder().decode(fixture('valid/template_promo.json'))) as { schemaVersion: string; template: Record<string, unknown> }
const promo = TemplateDocument.decode({
  schemaVersion: '2.8',
  template: { ...promoJSON.template, language: 'id', locales: { en: { components: { headline: { props: { value: 'Title' } }, cta: { props: { title: 'See' } } } } } }
})
const page = ValuesDocument.decode({
  schemaVersion: '2.8',
  values: {
    screen: 'p', template: { key: 'promoCard', version: 1 }, language: 'id',
    components: { headline: { props: { value: 'Promo Jakarta' } } },
    locales: { en: { components: { headline: { props: { value: 'Jakarta deals' } } } } }
  }
})
const text = (doc: TemplateDocument, id: string, prop: string): unknown => {
  let out: unknown
  const walk = (n: { id?: string; props: Record<string, unknown>; children: readonly unknown[] }): void => {
    if (n.id === id) out = n.props[prop]
    n.children.forEach((c) => walk(c as never))
  }
  walk(doc.template.root as never)
  return out
}

describe('languages (spec 2.8)', () => {
  it('a document keeps its language and locales through decode / toJSON', () => {
    const t = TemplateDocument.decode(promo.toJSON())
    expect(t.template.language).toBe('id')
    expect(t.template.locales.en?.components.headline?.props).toEqual({ value: 'Title' })
    expect(ValuesDocument.decode(page.toJSON()).toJSON()).toEqual(page.toJSON())
    expect(() => TemplateDocument.decode({ schemaVersion: '2.8', template: { ...promoJSON.template, language: 'English' } })).toThrow(/language tag/)
  })

  it('the schema accepts language and locales on both documents', () => {
    const v = new SchemaValidator()
    expect(() => v.validateTemplate(promo)).not.toThrow()
    expect(() => v.validateValues(page, promo)).not.toThrow()
  })

  it('a document in one language: its locale over the defaults, without locales; an unknown language: the defaults', () => {
    const en = promo.inLanguage('en')
    expect(text(en, 'headline', 'value')).toBe('Title')
    expect(text(en, 'headline', 'style')).toBe('title')
    expect(en.template.locales).toEqual({})
    expect(en.template.language).toBe('en')
    expect(text(promo.inLanguage('fr'), 'headline', 'value')).toBe('Judul')
    expect(page.inLanguage('en').values.components.headline?.props).toEqual({ value: 'Jakarta deals' })
    expect(page.inLanguage('fr').values.components.headline?.props).toEqual({ value: 'Promo Jakarta' })
  })

  it('the language for an app: the first wanted it has (en-US → en), else the default', () => {
    expect(pickLanguage(['en-US', 'id'], ['en'], 'id')).toBe('en')
    expect(pickLanguage(['fr'], ['en'], 'id')).toBe('id')
    expect(pickLanguage([], ['en'], 'id')).toBe('id')
    expect(acceptLanguage(['en-US', 'en', 'id'])).toBe('en-US, en;q=0.9, id;q=0.8')
    expect(acceptLanguage([])).toBeUndefined()
  })

  it('the Konten tab in English stores only what differs from the page\'s default texts', () => {
    const tree = mergePageIn(promo, page, 'en').document
    expect(text(tree, 'headline', 'value')).toBe('Jakarta deals')
    expect(text(tree, 'cta', 'title')).toBe('See')
    // the maker changes the English button text
    const edited = TemplateDocument.decode(JSON.parse(JSON.stringify(tree.toJSON()).replace('"See"', '"Show me"')))
    const out = splitPageIn(edited, promo, page, 'en').values
    expect(out.components).toEqual(page.values.components)
    expect(out.locales.en?.components).toEqual({ headline: { props: { value: 'Jakarta deals' } }, cta: { props: { title: 'Show me' } } })
    // nothing differs from the defaults any more: the language is gone
    const plain = mergePageIn(promo, page, 'en').document
    const back = TemplateDocument.decode(JSON.parse(JSON.stringify(plain.toJSON()).replace('"Jakarta deals"', '"Promo Jakarta"')))
    // (the English button text is the template's, not the page's)
    expect(languagesOf(splitPageIn(back, promo, page, 'en'))).toEqual([])
  })

  it('editing the default texts keeps the page\'s languages', () => {
    const tree = mergePage(promo, page).document
    const out = splitPage(tree, promo, 'p', page)
    expect(out.values.locales).toEqual(page.values.locales)
    expect(out.values.language).toBe('id')
  })

  it('the Template tab in English stores what differs from the template\'s defaults', () => {
    const tree = promo.inLanguage('en')
    const edited = TemplateDocument.decode(JSON.parse(JSON.stringify(tree.toJSON()).replace('"Title"', '"Headline"')))
    const out = splitTemplateIn(edited, promo, 'en')
    expect(out.template.locales.en?.components).toEqual({ headline: { props: { value: 'Headline' } }, cta: { props: { title: 'See' } } })
    expect(text(out, 'headline', 'value')).toBe('Judul')
  })

  it('the engine shows an unsigned document with locales in the app\'s language', async () => {
    const bundle = utf8(JSON.stringify({ template: promo.toJSON(), values: page.toJSON() }))
    const en = await devEngine({ languages: () => ['en-GB', 'en'] }).materialize(bundle)
    const id = await devEngine().materialize(bundle)
    const value = (s: { root: unknown }, idOf: string): unknown => {
      let out: unknown
      const walk = (n: { id?: string; props: Record<string, unknown>; children: readonly unknown[] }): void => { if (n.id === idOf) out = n.props.value ?? n.props.title; n.children.forEach((c) => walk(c as never)) }
      walk(s.root as never)
      return out
    }
    expect(value(en, 'headline')).toBe('Jakarta deals')
    expect(value(en, 'cta')).toBe('See')
    expect(value(id, 'headline')).toBe('Promo Jakarta')
  })
})
