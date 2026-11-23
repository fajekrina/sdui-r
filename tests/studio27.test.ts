// spec 2.7 phase 4 — the Studio: per-corner radii folded under cornerRadius, `overlap` on a vstack
// child only, and warnings for an overlap the client ignores.
import { describe, expect, it } from 'vitest'
import { SduiNode } from '../src/core'
import { layoutWarnings, mountTemplateBuilder } from '../src/builder'

const tree = (children: object[], props: object = {}) => SduiNode.decode({ type: 'vstack', id: 'root', props, children })

describe('layoutWarnings', () => {
  it('nothing to say about a working overlap', () => {
    expect(layoutWarnings(tree([{ type: 'vstack', id: 'hero' }, { type: 'vstack', id: 'card', props: { overlap: 96 } }]))).toEqual([])
  })

  it('first child, negative spacing, pin, outside a vstack, too big', () => {
    expect(layoutWarnings(tree([{ type: 'text', id: 'a', props: { overlap: 10 } }]))[0]).toMatch(/text #a: overlap on the first child/)
    expect(layoutWarnings(tree([{ type: 'text', id: 'a' }, { type: 'text', id: 'b', props: { overlap: 10 } }], { spacing: -8 }))[0]).toMatch(/negative vstack spacing/)
    expect(layoutWarnings(tree([{ type: 'text', id: 'a', props: { pin: 'top' } }, { type: 'text', id: 'b', props: { overlap: 10 } }]))[0]).toMatch(/with pin/)
    expect(layoutWarnings(tree([{ type: 'hstack', id: 'row', children: [{ type: 'text', id: 'a' }, { type: 'text', id: 'b', props: { overlap: 10 } }] }]))[0]).toMatch(/only inside a vstack \(its parent is a hstack\)/)
    expect(layoutWarnings(tree([{ type: 'text', id: 'a' }, { type: 'text', id: 'b', props: { overlap: 500 } }]))[0]).toMatch(/above 400/)
  })
})

describe('Studio inspector (spec 2.7)', () => {
  const setup = () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const studio = mountTemplateBuilder(host)
    studio.document.importJSON({ schemaVersion: '2.7', template: { key: 't', version: 1, root: { type: 'vstack', id: 'root', order: 0, children: [
      { type: 'vstack', id: 'hero', order: 0, props: { background: '#C2EFEB' } },
      { type: 'vstack', id: 'card', order: 1, children: [{ type: 'hstack', id: 'row', order: 0, children: [{ type: 'text', id: 'label', order: 0, props: { value: 'x' } }] }] }
    ] } } })
    return { host, studio, done: () => { studio.destroy(); host.remove() } }
  }
  const labelled = (host: Element, text: string) => [...host.querySelectorAll('.insp label')].find((l) => l.firstChild?.textContent === text)
  const input = (host: Element, text: string) => labelled(host, text)?.querySelector('input') as HTMLInputElement | undefined
  const change = (e: HTMLInputElement, value: string) => { e.value = value; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')) }

  it('the corners fold under cornerRadius (closed while none is set) and write their props', () => {
    const { host, studio, done } = setup()
    studio.document.select('hero')
    const box = host.querySelector('.insp details.corners') as HTMLDetailsElement
    expect(box.open).toBe(false)
    expect(box.previousElementSibling?.firstChild?.textContent).toBe('cornerRadius')
    expect([...box.querySelectorAll('label')].map((l) => l.firstChild?.textContent)).toEqual(['cornerRadiusTopLeading', 'cornerRadiusTopTrailing', 'cornerRadiusBottomLeading', 'cornerRadiusBottomTrailing'])
    change(input(host, 'cornerRadiusBottomLeading')!, '24')
    expect(studio.document.root.children[0]!.props.cornerRadiusBottomLeading).toBe(24)
    expect((host.querySelector('.insp details.corners') as HTMLDetailsElement).open).toBe(true)
    done()
  })

  it('overlap is offered to a vstack child only (Layout), and an ignored one is warned about', () => {
    const { host, studio, done } = setup()
    studio.document.select('card')
    const field = labelled(host, 'overlap')!
    expect(field.closest('details.grp')?.querySelector('summary')?.textContent).toBe('Layout')
    studio.document.select('label')            // a text in a hstack: not offered
    expect(labelled(host, 'overlap')).toBeUndefined()
    studio.document.select('hero')              // first child: offered, but warned once set
    change(input(host, 'overlap')!, '20')
    expect(host.querySelector('.json .issues')!.textContent).toMatch(/vstack #hero: overlap on the first child/)
    done()
  })
})
