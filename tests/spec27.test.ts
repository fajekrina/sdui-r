// spec 2.7 — per-corner radii and `overlap` on a vstack child.
import { describe, expect, it } from 'vitest'
import { devEngine } from './helpers'
import { ScreenSource } from '../src/core'

async function render(root: object, seed: Record<string, unknown> = {}) {
  const screen = devEngine().screen(ScreenSource.inline({ schemaVersion: '2.7', screen: { key: 's', root } }), { seed: seed as never })
  await screen.load()
  return screen.render().nodes[0]!
}

const text = (id: string, props: object = {}) => ({ type: 'text', id, props: { value: id, ...props } })
const stack = (children: object[], props: object = {}) => ({ type: 'vstack', id: 'root', props: { spacing: 0, ...props }, children })

describe('per-corner radii (spec 2.7)', () => {
  it('a corner overrides cornerRadius there; the rest keep it; logical longhands only', async () => {
    const v = await render({ type: 'vstack', props: { cornerRadius: 12, cornerRadiusBottomLeading: 24, cornerRadiusBottomTrailing: 24 }, children: [] })
    expect(v.style.borderRadius).toBeUndefined()
    expect([v.style.borderStartStartRadius, v.style.borderStartEndRadius, v.style.borderEndStartRadius, v.style.borderEndEndRadius]).toEqual(['12px', '12px', '24px', '24px'])
    expect(v.style.overflow).toBe('hidden')
  })

  it('without cornerRadius the other corners are square', async () => {
    const v = await render({ type: 'vstack', props: { cornerRadiusTopTrailing: 8 }, children: [] })
    expect([v.style.borderStartStartRadius, v.style.borderStartEndRadius, v.style.borderEndStartRadius, v.style.borderEndEndRadius]).toEqual(['0px', '8px', '0px', '0px'])
  })

  it('out of range or not a number: ignored (cornerRadius alone stays the shorthand)', async () => {
    const v = await render({ type: 'vstack', props: { cornerRadius: 6, cornerRadiusTopLeading: -4, cornerRadiusTopTrailing: 900, cornerRadiusBottomLeading: '8' }, children: [] })
    expect(v.style.borderRadius).toBe('6px')
    expect(v.style.borderStartStartRadius).toBeUndefined()
  })

  it('works on a card (its default radius fills the unset corners)', async () => {
    const v = await render({ type: 'card', props: { cornerRadiusTopLeading: 0 }, children: [] })
    expect([v.style.borderStartStartRadius, v.style.borderEndEndRadius]).toEqual(['0px', '12px'])
  })
})

describe('overlap (spec 2.7)', () => {
  it('the child moves up over the previous one, whose bottom padding grows by as much', async () => {
    const root = await render(stack([
      { type: 'vstack', id: 'hero', props: { background: '#C2EFEB', paddingVertical: 8, paddingHorizontal: 4 }, children: [] },
      { type: 'vstack', id: 'card', props: { overlap: 96 }, children: [] }
    ]))
    const [hero, card] = root.children
    expect(hero!.style.padding).toBeUndefined()
    expect([hero!.style.paddingTop, hero!.style.paddingRight, hero!.style.paddingBottom, hero!.style.paddingLeft]).toEqual(['8px', '4px', '104px', '4px'])
    expect(card!.style.marginTop).toBe('-96px')
    expect(card!.style.position).toBe('relative')
  })

  it('a sibling without padding grows from 0; the vstack gap stays', async () => {
    const root = await render(stack([text('a'), text('b', { overlap: 20 })], { spacing: 12 }))
    expect(root.style.gap).toBe('12px')
    expect(root.children[0]!.style.paddingBottom).toBe('20px')
    expect(root.children[1]!.style.marginTop).toBe('-20px')
  })

  it('skips a hidden sibling: the previous VISIBLE one grows', async () => {
    const root = await render(stack([
      text('a'),
      text('hidden', { visibleWhen: { state: 'x', equals: 'on' } }),
      text('c', { overlap: 10 })
    ]))
    expect(root.children.map((c) => c.key)).toEqual(['a', 'c'])
    expect(root.children[0]!.style.paddingBottom).toBe('10px')
  })

  it('ignored: first child, out of range, pin, negative spacing, outside a vstack', async () => {
    const first = await render(stack([text('a', { overlap: 10 })]))
    expect(first.children[0]!.style.marginTop).toBeUndefined()
    const big = await render(stack([text('a'), text('b', { overlap: 900 })]))
    expect(big.children[1]!.style.marginTop).toBeUndefined()
    const pinned = await render(stack([text('a', { pin: 'top' }), text('b', { overlap: 10 })]))
    expect(pinned.children[1]!.style.marginTop).toBeUndefined()
    const negative = await render(stack([text('a'), text('b', { overlap: 10 })], { spacing: -4 }))
    expect(negative.children[1]!.style.marginTop).toBe('-4px')
    expect(negative.children[0]!.style.paddingBottom).toBeUndefined()
    const row = await render({ type: 'hstack', props: { spacing: 0 }, children: [text('a'), text('b', { overlap: 10 })] })
    expect(row.children[1]!.style.marginTop).toBeUndefined()
  })

  it('a fixed-height (border-box) sibling grows by the overlap', async () => {
    const root = await render(stack([{ type: 'vstack', id: 'hero', props: { height: 200, padding: 10 }, children: [] }, text('b', { overlap: 50 })]))
    expect(root.children[0]!.style.height).toBe('250px')
    expect(root.children[0]!.style.paddingBottom).toBe('60px')
  })
})
