// @vitest-environment node
// The cases the package shares with the contract (spec/fixtures/cases): the client runs the ones
// it has a rule for — the language it shows and the envelope check. Release choice and rebase are
// the backend's (the contract runs them).
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { SduiEnvelope, pickLanguage, utf8 } from '../src/core'
import { webCryptoEd25519 } from '../src/browser'

const read = (name: string) => JSON.parse(readFileSync(`spec/fixtures/cases/${name}`, 'utf8'))
const b64 = (s: string) => Uint8Array.from(Buffer.from(s, 'base64'))

describe('shared cases', () => {
  it('languages', () => {
    const file = read('languages.json')
    expect(file.cases.length).toBeGreaterThan(5)
    for (const c of file.cases) {
      expect(pickLanguage(c.wanted, c.available, c.fallback), c.name).toBe(c.expected)
    }
  })

  it('envelopes', async () => {
    const file = read('envelope.json')
    const verifier = await webCryptoEd25519(b64(file.publicKeyRaw))
    for (const c of file.sign) {
      const envelope = SduiEnvelope.fromJSON(utf8(c.envelope))
      expect(envelope.keyId, c.name).toBe(file.keyId)
      expect(Buffer.from(envelope.payload).toString('utf8'), c.name).toBe(c.payload)
      expect(await verifier.verify(envelope.payload, envelope.signature), c.name).toBe(true)
    }
    for (const c of file.verify) {
      expect(await verifier.verify(b64(c.payload), b64(c.signature)), c.name).toBe(c.valid)
    }
  })
})

describe('operations (spec/operations.json)', () => {
  it('the client calls the delivery operations of the spec with their placeholders', () => {
    const spec = JSON.parse(readFileSync('spec/operations.json', 'utf8')).operations as Record<string, { api: string; methods: string[]; placeholders: string[] }>
    // browser/index.ts: `const NEEDS = { screen: ['space', 'key'], … } as const`
    const source = readFileSync('src/browser/index.ts', 'utf8')
    const needs = /const NEEDS = \{(.*?)\} as const/.exec(source)![1]!
    const entries = [...needs.matchAll(/(\w+): \[([^\]]*)\]/g)].map((m) => [m[1]!, m[2]!.split(',').map((s) => s.trim().replace(/'/g, ''))] as const)
    expect(entries.length).toBe(4)
    for (const [op, placeholders] of entries) {
      expect(spec[op], op).toBeDefined()
      expect(spec[op]!.api, op).toBe('delivery')
      expect(spec[op]!.methods, op).toEqual(['GET'])
      expect(placeholders, op).toEqual(spec[op]!.placeholders)
    }
  })
})
