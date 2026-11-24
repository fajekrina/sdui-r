// The Smart Insight templates open with the customer's earlier 👍 / 👎: `load: myFeedback` and
// `state.feedback.initial = {{myFeedback.vote}}` (spec 2.3 state, re-resolved when the load lands).
import { describe, expect, it, vi } from 'vitest'
import { ActionDispatcher, ScreenSource, type RenderNode } from '../src/core'
import { devEngine, fixtureJSON, flush } from './helpers'

const byKey = (node: RenderNode | undefined, key: string): RenderNode | undefined =>
  !node ? undefined : node.key === key ? node : node.children.map((c) => byKey(c, key)).find(Boolean)
const bytes = (json: string) => new TextEncoder().encode(json)

type Template = { schemaVersion: string; template: { key: string; load: unknown; state: unknown; root: unknown } }

async function open(file: string, answer: (request: string) => Promise<Uint8Array>) {
  const t = (fixtureJSON(`valid/template_smart_insight_${file}.json`) as Template)
  const perform = vi.fn((request: { rawValue: string }) => answer(request.rawValue))
  const engine = devEngine({ actionDispatcher: new ActionDispatcher({ network: { perform: perform as never } }) })
  const s = engine.screen(ScreenSource.inline({ schemaVersion: t.schemaVersion, screen: { key: t.template.key, load: t.template.load, state: t.template.state, root: t.template.root } }))
  await s.load()
  for (let i = 0; i < 5; i++) await flush()
  return { s, perform }
}

describe('Smart Insight: the earlier vote', () => {
  it.each(['v1', 'v1cta', 'v2', 'v2cta'])('%s asks myFeedback when it opens', async (file) => {
    const t = fixtureJSON(`valid/template_smart_insight_${file}.json`) as Template
    expect(t.template.load).toEqual([{ request: 'myFeedback' }])
    expect(t.template.state).toEqual({ feedback: { initial: '{{myFeedback.vote}}' } })
  })

  it('a stored like: only 👍 shows, already picked', async () => {
    const { s, perform } = await open('v2', async (name) => bytes(name === 'myFeedback' ? '{"vote":"like"}' : '{"items":[]}'))
    expect(perform.mock.calls.map((c) => (c[0] as { rawValue: string }).rawValue)).toContain('myFeedback')
    const root = s.render().nodes[0]!
    expect(byKey(root, 'dislike')).toBeUndefined()
    expect(byKey(root, 'like')!.attrs['aria-pressed']).toBe('true')
  })

  it('no vote yet (or the load failed, e.g. a guest): both buttons', async () => {
    for (const answer of [async () => bytes('{"vote":""}'), async () => { throw new Error('401') }]) {
      const { s } = await open('v1', answer)
      const root = s.render().nodes[0]!
      expect(byKey(root, 'like')).toBeDefined()
      expect(byKey(root, 'dislike')).toBeDefined()
    }
  })
})
