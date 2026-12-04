// @vitest-environment node
import { X509Certificate } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createLocalSigner, toPem } from './cert'
import { cbor, coseSign1 } from './cose'
import { int, oid, time } from './der'
import { buildManifest, CUSTOM_ASSERTION, IPTC } from './manifest'

describe('DER helpers', () => {
  it('encodes OIDs, integers and times', () => {
    expect([...oid('1.2.840.10045.4.3.2')]).toEqual([0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02])
    expect([...int(2)]).toEqual([0x02, 0x01, 0x02])
    expect([...int(128)]).toEqual([0x02, 0x02, 0x00, 0x80])
    expect(new TextDecoder().decode(time(new Date(Date.UTC(2026, 11, 4, 9, 5, 7))).slice(2))).toBe('261204090507Z')
    expect(time(new Date(Date.UTC(2051, 0, 1)))[0]).toBe(0x18) // GeneralizedTime after 2049
  })
})

describe('local signing identity', () => {
  it('issues a leaf from a local root that X.509 parsers accept', async () => {
    const s = await createLocalSigner({ now: new Date('2026-12-04T00:00:00Z') })
    expect(s.chain).toHaveLength(2)
    const leaf = new X509Certificate(toPem(s.chain[0]))
    const root = new X509Certificate(toPem(s.chain[1]))
    expect(leaf.subject).toContain('CN=OpenCaptions user')
    expect(leaf.issuer).toBe(root.subject)
    expect(leaf.ca).toBe(false)
    expect(root.ca).toBe(true)
    expect(leaf.verify(root.publicKey)).toBe(true)
    expect(root.verify(root.publicKey)).toBe(true)
    expect(leaf.keyUsage).toContain('1.3.6.1.5.5.7.3.36') // document signing EKU
    expect(new Date(leaf.validTo).getTime()).toBeGreaterThan(new Date('2030-01-01').getTime())
  })
})

describe('COSE_Sign1', () => {
  it('encodes CBOR deterministically', () => {
    expect([...cbor(new Map<number, number>([[1, -7]]))]).toEqual([0xa1, 0x01, 0x26])
    expect([...cbor({ tag: 18, value: [] })]).toEqual([0xd2, 0x80])
    expect([...cbor(new Uint8Array(24))].slice(0, 2)).toEqual([0x58, 24])
  })

  it('signs detached claims, verifiable with the leaf key, padded to the reserved size', async () => {
    const s = await createLocalSigner({ extractable: true })
    const claim = new TextEncoder().encode('claim bytes')
    const sig = await coseSign1(claim, s.key, s.chain, 9000)
    expect(sig.length).toBe(9000)
    expect(sig[0]).toBe(0xd2) // tag 18
    // Re-derive Sig_structure and check the ECDSA signature (last 64 bytes, raw r||s).
    const leaf = new X509Certificate(toPem(s.chain[0]))
    const spki = leaf.publicKey.export({ type: 'spki', format: 'der' })
    const pub = await crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    const protectedBytes = cbor(
      new Map<number, Uint8Array | Uint8Array[] | number>([
        [1, -7],
        [33, s.chain as Uint8Array[]],
      ]),
    )
    const toBeSigned = cbor(['Signature1', protectedBytes, new Uint8Array(0), claim])
    const raw = sig.slice(sig.length - 64)
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, raw, toBeSigned)).toBe(true)
    // Unpadded when no reserve is given.
    expect((await coseSign1(claim, s.key, s.chain)).length).toBeLessThan(9000)
  })
})

describe('manifest', () => {
  it('records the edit, the source and AI voice use', () => {
    const { definition, ingredient } = buildManifest({
      title: 'clip.mp4',
      source: { name: 'raw.mov', type: 'video/quicktime' },
      captions: true,
      cuts: true,
      aiVoice: true,
    })
    const assertions = definition.assertions as { label: string; data: Record<string, unknown> }[]
    const actions = assertions[0].data.actions as Record<string, unknown>[]
    expect(actions.map((a) => a.action)).toEqual(['c2pa.opened', 'c2pa.edited', 'c2pa.edited', 'c2pa.edited'])
    expect(actions[3].digitalSourceType).toBe(IPTC.trainedAlgorithmicMedia)
    expect(assertions[1]).toMatchObject({ label: CUSTOM_ASSERTION, data: { editedWith: 'OpenCaptions', aiVoice: true } })
    expect(ingredient).toMatchObject({ relationship: 'parentOf', format: 'video/quicktime' })
  })

  it('has no AI action when no AI voice was used', () => {
    const { definition, ingredient } = buildManifest({ title: 'x.mp4', captions: true, cuts: false, aiVoice: false, source: null })
    const actions = (definition.assertions as { data: { actions?: Record<string, unknown>[] } }[])[0].data.actions!
    expect(actions.some((a) => a.digitalSourceType === IPTC.trainedAlgorithmicMedia)).toBe(false)
    expect(ingredient).toBeNull()
  })
})
