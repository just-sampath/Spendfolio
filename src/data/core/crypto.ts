import { must } from '../../domain/core/math'
import { bytesHex } from './repository'

const encoder = new TextEncoder()
export const decoder = new TextDecoder('utf-8', { fatal: true })
export const PBKDF2_ROUNDS = 600_000
export interface Keys {
  data: CryptoKey
  lookup: CryptoKey
}
export function b64(input: Uint8Array<ArrayBuffer> | ArrayBuffer): string {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input)
  let raw = ''
  for (let i = 0; i < b.length; i += 8192) raw += String.fromCharCode(...b.subarray(i, i + 8192))
  return btoa(raw)
}
export function un64(s: string) {
  const text = atob(s)
  const b = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) b[i] = text.charCodeAt(i)
  return b
}
/** The existing PBKDF2 root is only held as bytes during derivation or
 * explicit, passphrase-verified local device enrollment. Never persist it raw. */
export async function deriveVaultSeed(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  must(passphrase.length >= 12 && passphrase.length <= 1024, 'Use a passphrase between 12 and 1,024 characters.')
  must(salt.length === 16, 'The vault has an invalid salt.')
  const pass = encoder.encode(passphrase)
  try {
    const base = await crypto.subtle.importKey('raw', pass, 'PBKDF2', false, ['deriveBits'])
    return new Uint8Array(
      await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ROUNDS }, base, 256),
    )
  } finally {
    pass.fill(0)
  }
}
export async function keysFromVaultSeed(seed: Uint8Array<ArrayBuffer>, salt: Uint8Array<ArrayBuffer>): Promise<Keys> {
  must(seed.length === 32 && salt.length === 16, 'The vault key is invalid.')
  const root = await crypto.subtle.importKey('raw', seed, 'HKDF', false, ['deriveKey'])
  const info = (x: string) => ({ name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode('spendfolio/v1/' + x) })
  const [data, lookup] = await Promise.all([
    crypto.subtle.deriveKey(info('records'), root, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
    crypto.subtle.deriveKey(info('indices'), root, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']),
  ])
  return { data, lookup }
}
export async function makeKeys(passphrase: string, salt: Uint8Array<ArrayBuffer>): Promise<Keys> {
  const seed = await deriveVaultSeed(passphrase, salt)
  try {
    return await keysFromVaultSeed(seed, salt)
  } finally {
    seed.fill(0)
  }
}
export const blind = async (k: Keys, text: string) =>
  bytesHex(await crypto.subtle.sign('HMAC', k.lookup, encoder.encode(text)))
export async function encrypt(key: CryptoKey, bytes: Uint8Array<ArrayBuffer>, ad: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(ad), tagLength: 128 },
    key,
    bytes,
  )
  const result = new Uint8Array(iv.length + ciphertext.byteLength)
  result.set(iv)
  result.set(new Uint8Array(ciphertext), iv.length)
  return result.buffer
}
export async function decrypt(key: CryptoKey, source: ArrayBuffer, ad: string) {
  must(source.byteLength >= 28, 'The encrypted record is incomplete.')
  const iv = new Uint8Array(source, 0, 12)
  return new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: encoder.encode(ad), tagLength: 128 },
      key,
      source.slice(12),
    ),
  )
}
export const seal = (key: CryptoKey, value: unknown, ad: string) =>
  encrypt(key, encoder.encode(JSON.stringify(value)), ad)
export const unseal = async <T>(key: CryptoKey, bytes: ArrayBuffer, ad: string): Promise<T> =>
  JSON.parse(decoder.decode(await decrypt(key, bytes, ad))) as T
