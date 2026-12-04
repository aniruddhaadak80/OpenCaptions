import { createStore as createIdb, get, set } from 'idb-keyval'
import { createLocalSigner, type LocalSigner } from './cert'
import { coseSign1 } from './cose'
import { buildManifest, type ProvenanceInfo } from './manifest'

/**
 * Embed Content Credentials into an exported MP4, entirely in the browser.
 *
 * The C2PA SDK (@contentauth/c2pa-web, MIT, ~9 MB of WebAssembly) is only downloaded the first
 * time someone turns this on. The claim is signed with a P-256 key made on this device (see
 * cert.ts) and kept in IndexedDB as a non-extractable CryptoKey, so the same signer is reused.
 * No certificate authority vouches for it: verify tools show the signature as valid but the
 * signer as unknown / untrusted.
 */

const MAX_SIGN_BYTES = 1024 * 1024 * 1024 // the SDK refuses assets over 1 GB
const RESERVE = 12_000 // bytes reserved for the COSE signature (two certificates + padding)

const db = typeof indexedDB !== 'undefined' ? createIdb('opencaptions-c2pa', 'kv') : undefined
const SIGNER_KEY = 'signer:v1'

let signerPromise: Promise<LocalSigner> | null = null

/** The device's signing identity, created on first use and stored in IndexedDB. */
export function localSigner(): Promise<LocalSigner> {
  signerPromise ??= (async () => {
    const stored = db ? await get<LocalSigner>(SIGNER_KEY, db).catch(() => undefined) : undefined
    const fourYears = 4 * 365 * 24 * 3600 * 1000
    if (stored?.key && Array.isArray(stored.chain) && Date.now() - stored.createdAt < fourYears) return stored
    const fresh = await createLocalSigner()
    if (db) await set(SIGNER_KEY, fresh, db).catch(() => undefined)
    return fresh
  })().catch((e) => {
    signerPromise = null
    throw e
  })
  return signerPromise
}

type C2paModule = typeof import('@contentauth/c2pa-web')
let sdk: Promise<{ mod: C2paModule; c2pa: Awaited<ReturnType<C2paModule['createC2pa']>> }> | null = null

function loadSdk() {
  sdk ??= (async () => {
    const [mod, wasm] = await Promise.all([import('@contentauth/c2pa-web'), import('@contentauth/c2pa-web/resources/c2pa.wasm?url')])
    const c2pa = await mod.createC2pa({ wasmSrc: wasm.default })
    return { mod, c2pa }
  })().catch((e) => {
    sdk = null
    throw e
  })
  return sdk
}

export class C2paError extends Error {
  constructor(
    message: string,
    readonly code: 'unsupported-format' | 'too-large' | 'failed',
  ) {
    super(message)
    this.name = 'C2paError'
  }
}

/** Sign an MP4 Blob. Resolves to a new MP4 with the manifest embedded. */
export async function signMp4(video: Blob, info: ProvenanceInfo): Promise<Blob> {
  const type = video.type || 'video/mp4'
  if (type !== 'video/mp4') throw new C2paError('Content Credentials can only be added to MP4 exports', 'unsupported-format')
  if (video.size > MAX_SIGN_BYTES) throw new C2paError('This export is too large to sign in the browser (over 1 GB)', 'too-large')
  const [{ mod, c2pa }, signer] = await Promise.all([loadSdk(), localSigner()])
  const plan = buildManifest(info)
  const builder = await mod.Builder.fromDefinition(c2pa, plan.definition as Parameters<C2paModule['Builder']['fromDefinition']>[1])
  try {
    if (plan.ingredient) await builder.addIngredient(plan.ingredient as Parameters<typeof builder.addIngredient>[0])
    const bytes = await builder.sign(
      {
        alg: 'es256',
        reserveSize: async () => RESERVE,
        sign: (data: Uint8Array<ArrayBuffer>, reserveSize: number) => coseSign1(data, signer.key, signer.chain, reserveSize),
      },
      'video/mp4',
      video,
    )
    return new Blob([bytes], { type: 'video/mp4' })
  } catch (e) {
    throw e instanceof C2paError ? e : new C2paError(`Could not add Content Credentials: ${(e as Error)?.message ?? e}`, 'failed')
  } finally {
    await builder.free().catch(() => undefined)
  }
}

export interface ManifestSummary {
  signer: string | null
  issuer: string | null
  actions: string[]
  aiVoice: boolean
  editedWith: string | null
  /** C2PA validation status codes (e.g. signingCredential.untrusted). */
  status: string[]
  state: string | null
}

/** Read back the active manifest of a signed file (used by tests and the export summary). */
export async function readManifest(file: Blob): Promise<ManifestSummary | null> {
  const { mod, c2pa } = await loadSdk()
  const reader = await mod.Reader.fromBlob(c2pa, file.type || 'video/mp4', file)
  if (!reader) return null
  try {
    const store = (await reader.manifestStore()) as unknown as {
      active_manifest?: string
      manifests: Record<string, { signature_info?: { common_name?: string; issuer?: string }; assertions?: { label: string; data: Record<string, unknown> }[] }>
      validation_status?: { code: string }[]
      validation_state?: string
    }
    const m = store.active_manifest ? store.manifests[store.active_manifest] : undefined
    if (!m) return null
    const actions = (m.assertions ?? [])
      .filter((a) => a.label.startsWith('c2pa.actions'))
      .flatMap((a) => ((a.data.actions as { action: string; description?: string }[]) ?? []).map((x) => x.description ?? x.action))
    const custom = m.assertions?.find((a) => a.label === 'org.opencaptions.export')?.data
    return {
      signer: m.signature_info?.common_name ?? null,
      issuer: m.signature_info?.issuer ?? null,
      actions,
      aiVoice: custom?.aiVoice === true,
      editedWith: typeof custom?.editedWith === 'string' ? custom.editedWith : null,
      status: (store.validation_status ?? []).map((s) => s.code),
      state: store.validation_state ?? null,
    }
  } finally {
    await reader.free().catch(() => undefined)
  }
}

/** Public verifier the export dialog links to. */
export const VERIFY_URL = 'https://contentcredentials.org/verify'
