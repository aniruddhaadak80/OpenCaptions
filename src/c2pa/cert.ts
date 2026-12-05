import { bits, bool, concat, ecdsaRawToDer, explicit, implicit, int, octets, oid, seq, set, time, uint, utf8, type Bytes } from './der'

/**
 * A local, self-issued signing identity for Content Credentials: a P-256 root made on this
 * device plus an end-entity certificate it issues. C2PA validators reject a self-signed leaf,
 * so the claim is signed by the leaf and the chain carries the root. Nobody vouches for this
 * root, so viewers show the signer as unknown / untrusted; the manifest is still intact and
 * tamper-evident.
 */
export interface LocalSigner {
  /** Private key of the end-entity certificate (non-extractable in the browser). */
  key: CryptoKey
  /** DER certificates, leaf first. */
  chain: Bytes[]
  createdAt: number
}

const OID = {
  ecPublicKey: '1.2.840.10045.2.1',
  p256: '1.2.840.10045.3.1.7',
  ecdsaSha256: '1.2.840.10045.4.3.2',
  cn: '2.5.4.3',
  o: '2.5.4.10',
  ou: '2.5.4.11',
  basicConstraints: '2.5.29.19',
  keyUsage: '2.5.29.15',
  extKeyUsage: '2.5.29.37',
  ski: '2.5.29.14',
  aki: '2.5.29.35',
  emailProtection: '1.3.6.1.5.5.7.3.4',
  documentSigning: '1.3.6.1.5.5.7.3.36',
} as const

const ALG = seq(oid(OID.ecdsaSha256))

function name(cn: string, ou: string): Bytes {
  const rdn = (type: string, value: string) => set(seq(oid(type), utf8(value)))
  return seq(rdn(OID.o, 'OpenCaptions (self-issued, unverified)'), rdn(OID.ou, ou), rdn(OID.cn, cn))
}

function ext(id: string, critical: boolean, value: Uint8Array): Bytes {
  return critical ? seq(oid(id), bool(true), octets(value)) : seq(oid(id), octets(value))
}

async function keyId(spki: Uint8Array): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest('SHA-1', spki as Bytes)).slice(0, 20)
}

function serial(): Bytes {
  const s = crypto.getRandomValues(new Uint8Array(16))
  s[0] &= 0x7f
  s[0] |= 0x01
  return uint(s)
}

interface CertInput {
  subject: Bytes
  issuer: Bytes
  spki: Uint8Array
  skid: Uint8Array
  akid: Uint8Array
  ca: boolean
  notBefore: Date
  notAfter: Date
  signWith: CryptoKey
}

async function certificate(c: CertInput): Promise<Bytes> {
  const extensions = c.ca
    ? [
        ext(OID.basicConstraints, true, seq(bool(true), int(0))),
        // keyCertSign (bit 5) + cRLSign (bit 6) → 0b0000_0110, 1 unused bit.
        ext(OID.keyUsage, true, bits(Uint8Array.of(0x06), 1)),
        ext(OID.ski, false, octets(c.skid)),
      ]
    : [
        ext(OID.basicConstraints, true, seq()),
        // digitalSignature (bit 0) → 0b1000_0000, 7 unused bits.
        ext(OID.keyUsage, true, bits(Uint8Array.of(0x80), 7)),
        ext(OID.extKeyUsage, false, seq(oid(OID.emailProtection), oid(OID.documentSigning))),
        ext(OID.ski, false, octets(c.skid)),
        ext(OID.aki, false, seq(implicit(0, c.akid))),
      ]
  const tbs = seq(
    explicit(0, int(2)),
    serial(),
    ALG,
    c.issuer,
    seq(time(c.notBefore), time(c.notAfter)),
    c.subject,
    c.spki,
    explicit(3, seq(...extensions)),
  )
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, c.signWith, tbs))
  return seq(tbs, ALG, bits(ecdsaRawToDer(sig)))
}

const EC = { name: 'ECDSA', namedCurve: 'P-256' } as const

/** Make a fresh root + leaf. `extractable` is for tests only. */
export async function createLocalSigner(opts: { now?: Date; extractable?: boolean } = {}): Promise<LocalSigner> {
  const now = opts.now ?? new Date()
  const notBefore = new Date(now.getTime() - 60 * 60 * 1000)
  const notAfter = new Date(now.getTime() + 5 * 365 * 24 * 60 * 60 * 1000)
  const root = await crypto.subtle.generateKey(EC, false, ['sign', 'verify'])
  const leaf = await crypto.subtle.generateKey(EC, opts.extractable ?? false, ['sign', 'verify'])
  const rootSpki = new Uint8Array(await crypto.subtle.exportKey('spki', root.publicKey))
  const leafSpki = new Uint8Array(await crypto.subtle.exportKey('spki', leaf.publicKey))
  const rootId = await keyId(rootSpki)
  const leafId = await keyId(leafSpki)
  const rootName = name('OpenCaptions local root', 'Local device')
  const rootCert = await certificate({
    subject: rootName,
    issuer: rootName,
    spki: rootSpki,
    skid: rootId,
    akid: rootId,
    ca: true,
    notBefore,
    notAfter,
    signWith: root.privateKey,
  })
  const leafCert = await certificate({
    subject: name('OpenCaptions user', 'Content Credentials'),
    issuer: rootName,
    spki: leafSpki,
    skid: leafId,
    akid: rootId,
    ca: false,
    notBefore,
    notAfter,
    signWith: root.privateKey,
  })
  // The root key is thrown away: it only ever issues this one leaf.
  return { key: leaf.privateKey, chain: [leafCert, rootCert], createdAt: now.getTime() }
}

export function toPem(der: Uint8Array): string {
  let bin = ''
  for (const b of der) bin += String.fromCharCode(b)
  const b64 = btoa(bin).replace(/(.{64})/g, '$1\n')
  return `-----BEGIN CERTIFICATE-----\n${b64.trim()}\n-----END CERTIFICATE-----\n`
}

export { concat }
