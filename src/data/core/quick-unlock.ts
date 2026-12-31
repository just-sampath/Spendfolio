import { b64, decrypt, encrypt, un64 } from './crypto'
import { must } from '../../domain/core/math'

export interface QuickBinding {
  generation: string
  header: { version: 1; salt: string; check: string }
}
export interface QuickEnvelope extends QuickBinding {
  version: 1
  origin: string
  rpId: string
  credentialId: string
  prfSalt: string
  wrapped: string
}

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const random = () => crypto.getRandomValues(new Uint8Array(32))
const url64 = (bytes: Uint8Array<ArrayBuffer> | ArrayBuffer) =>
  b64(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
const fromUrl64 = (s: string) =>
  un64(s.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (s.length % 4)) % 4))
const bytes = (v: BufferSource) =>
  v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength)
const same = (a: Uint8Array<ArrayBuffer>, b: Uint8Array<ArrayBuffer>) =>
  a.length === b.length && a.every((v, i) => v === b[i])
const abortCheck = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new DOMException('Quick unlock cancelled.', 'AbortError')
}
const supportMessage = 'Device quick unlock is not available here. Use your vault passphrase.'
const notVerified = 'Device verification did not supply a valid encryption secret. Use your vault passphrase.'

export async function quickUnlockSupported(): Promise<boolean> {
  try {
    if (!(
      currentOrigin() &&
      typeof PublicKeyCredential !== 'undefined' &&
      typeof navigator.credentials?.create === 'function' &&
      typeof navigator.credentials?.get === 'function' &&
      typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function' &&
      (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())
    ))
      return false
    const api = PublicKeyCredential as typeof PublicKeyCredential & {
      getClientCapabilities?: () => Promise<Record<string, boolean>>
    }
    // Capability discovery is advisory; absent keys are unknown. Actual output
    // is still required from the specific credential on both enrollment/unlock.
    if (typeof api.getClientCapabilities === 'function') {
      const capabilities = await api.getClientCapabilities().catch(() => ({}) as Record<string, boolean>)
      if (capabilities['extension:prf'] === false) return false
    }
    return true
  } catch {
    return false
  }
}

function canonicalBase64(v: unknown, n?: number, max = 4096): v is string {
  if (typeof v !== 'string' || v.length === 0 || v.length > max) return false
  try {
    const b = un64(v)
    return (n === undefined || b.length === n) && b64(b) === v
  } catch {
    return false
  }
}
function credentialIdValid(v: unknown): v is string {
  if (typeof v !== 'string' || v.length === 0 || v.length > 4096 || !/^[A-Za-z0-9_-]+$/.test(v)) return false
  try {
    return url64(fromUrl64(v)) === v
  } catch {
    return false
  }
}
function currentOrigin() {
  if (typeof window === 'undefined' || window.isSecureContext !== true) return undefined
  const { origin, hostname: rpId } = window.location
  // WebAuthn relying-party IDs must be domain names. Loopback localhost is
  // a secure-context exception; numeric IP literals are not suitable RP IDs.
  if (!rpId || rpId.includes(':') || /^\d+(?:\.\d+){3}$/.test(rpId)) return undefined
  return { origin, rpId }
}

function validBinding(b: QuickBinding) {
  return (
    typeof b.generation === 'string' &&
    b.generation.length > 0 &&
    b.generation.length <= 200 &&
    b.header?.version === 1 &&
    canonicalBase64(b.header.salt, 16) &&
    canonicalBase64(b.header.check, undefined, 200)
  )
}
export function quickEnvelopeMatches(value: unknown, binding: QuickBinding): value is QuickEnvelope {
  const where = currentOrigin()
  if (!where || !value || typeof value !== 'object' || !validBinding(binding)) return false
  const q = value as Partial<QuickEnvelope>
  if (
    Object.keys(q).sort().join(',') !== 'credentialId,generation,header,origin,prfSalt,rpId,version,wrapped' ||
    !q.header ||
    Object.keys(q.header).sort().join(',') !== 'check,salt,version'
  )
    return false
  return (
    q.version === 1 &&
    q.origin === where.origin &&
    q.rpId === where.rpId &&
    q.generation === binding.generation &&
    q.header?.version === binding.header.version &&
    q.header.salt === binding.header.salt &&
    q.header.check === binding.header.check &&
    credentialIdValid(q.credentialId) &&
    canonicalBase64(q.prfSalt, 32) &&
    canonicalBase64(q.wrapped, 60)
  )
}
// Deliberately serialize fields explicitly: database reserialization cannot change AAD.
function aad(q: Omit<QuickEnvelope, 'wrapped'>) {
  return JSON.stringify([
    'spendfolio/local-quick-unlock/v1',
    q.version,
    q.origin,
    q.rpId,
    q.generation,
    q.header.version,
    q.header.salt,
    q.header.check,
    q.credentialId,
    q.prfSalt,
  ])
}
async function wrappingKey(prf: Uint8Array<ArrayBuffer>, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const root = await crypto.subtle.importKey('raw', prf, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode('spendfolio/quick-unlock/v1/wrapping') },
    root,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}
function checkClientData(
  credential: PublicKeyCredential,
  expected: { challenge: Uint8Array<ArrayBuffer>; origin: string; type: string },
) {
  must(
    credential.type === 'public-key' && credential.rawId.byteLength > 0 && credential.rawId.byteLength <= 3072,
    notVerified,
  )
  const raw = credential.response.clientDataJSON
  must(raw.byteLength > 0 && raw.byteLength <= 8192, notVerified)
  const data = JSON.parse(decoder.decode(raw)) as {
    challenge?: string
    origin?: string
    type?: string
    crossOrigin?: boolean
    topOrigin?: string
  }
  must(
    data.challenge === url64(expected.challenge) &&
      data.origin === expected.origin &&
      data.type === expected.type &&
      (data.crossOrigin === undefined || data.crossOrigin === false) &&
      (data.topOrigin === undefined || data.topOrigin === expected.origin),
    notVerified,
  )
}
async function assertPrf(q: Omit<QuickEnvelope, 'wrapped'>, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  abortCheck(signal)
  const challenge = random()
  const credential = (await navigator.credentials.get({
    publicKey: {
      challenge,
      rpId: q.rpId,
      allowCredentials: [{ type: 'public-key', id: fromUrl64(q.credentialId), transports: ['internal'] }],
      userVerification: 'required',
      timeout: 60_000,
      extensions: { prf: { eval: { first: un64(q.prfSalt) } } },
    },
    signal,
  })) as PublicKeyCredential | null
  must(credential, notVerified)
  const output = credential.getClientExtensionResults().prf?.results?.first
  const result = output ? bytes(output) : undefined
  try {
    abortCheck(signal)
    checkClientData(credential, { challenge, origin: q.origin, type: 'webauthn.get' })
    must(url64(credential.rawId) === q.credentialId, notVerified)
    const response = credential.response as AuthenticatorAssertionResponse
    const auth = bytes(response.authenticatorData)
    const rpHash = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(q.rpId)))
    abortCheck(signal)
    // Authenticator data: SHA-256(RP ID), flags (user presence + user verification),
    // signature counter. The browser mediates the assertion. The PRF output itself
    // must be correct to authenticate/decrypt the stored AES-GCM envelope.
    must(auth.length >= 37 && same(auth.subarray(0, 32), rpHash) && (auth[32] & 0x05) === 0x05, notVerified)
    must(result && result.length === 32, notVerified)
    return result
  } catch (error) {
    result?.fill(0)
    throw error
  }
}
export async function enrollQuickUnlock(
  seed: Uint8Array<ArrayBuffer>,
  binding: QuickBinding,
  signal?: AbortSignal,
): Promise<QuickEnvelope> {
  abortCheck(signal)
  must(seed.length === 32 && validBinding(binding), 'Invalid vault key binding.')
  must(await quickUnlockSupported(), supportMessage)
  abortCheck(signal)
  const where = currentOrigin()
  must(where, supportMessage)
  const challenge = random(),
    salt = random()
  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: { id: where.rpId, name: 'Spendfolio' },
      user: { id: random(), name: 'Spendfolio vault', displayName: 'Spendfolio device unlock' },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        residentKey: 'preferred',
        userVerification: 'required',
      },
      attestation: 'none',
      timeout: 60_000,
      extensions: { prf: { eval: { first: salt } } },
    },
    signal,
  })) as PublicKeyCredential | null
  must(credential, notVerified)
  const creationPrf = credential.getClientExtensionResults().prf
  if (creationPrf?.results?.first) bytes(creationPrf.results.first).fill(0)
  abortCheck(signal)
  checkClientData(credential, { challenge, origin: where.origin, type: 'webauthn.create' })
  must(creationPrf?.enabled !== false, supportMessage)
  const q: Omit<QuickEnvelope, 'wrapped'> = {
    version: 1,
    ...where,
    generation: binding.generation,
    header: { version: binding.header.version, salt: binding.header.salt, check: binding.header.check },
    credentialId: url64(credential.rawId),
    prfSalt: b64(salt),
  }
  // Always request an assertion to prove the created credential actually supplies
  // the PRF during later sign-ins; a creation-time support flag is insufficient.
  const prf = await assertPrf(q, signal)
  try {
    const key = await wrappingKey(prf, salt)
    abortCheck(signal)
    const wrapped = b64(await encrypt(key, seed, aad(q)))
    abortCheck(signal)
    return { ...q, wrapped }
  } finally {
    prf.fill(0)
  }
}
export async function unwrapQuickUnlock(
  q: QuickEnvelope,
  binding: QuickBinding,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  abortCheck(signal)
  must(quickEnvelopeMatches(q, binding), 'Quick unlock no longer matches this vault. Use the passphrase.')
  must(await quickUnlockSupported(), supportMessage)
  abortCheck(signal)
  const prf = await assertPrf(q, signal)
  try {
    const key = await wrappingKey(prf, un64(q.prfSalt))
    abortCheck(signal)
    const seed = await decrypt(key, un64(q.wrapped).buffer, aad(q))
    try {
      abortCheck(signal)
      must(seed.length === 32, notVerified)
      return seed
    } catch (e) {
      seed.fill(0)
      throw e
    }
  } finally {
    prf.fill(0)
  }
}
