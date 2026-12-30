import type { Adapter, Page, Store, Write } from './repository'
import type { Keys } from './crypto'
import {
  b64,
  blind,
  decrypt,
  deriveVaultSeed,
  encrypt,
  keysFromVaultSeed,
  makeKeys,
  seal,
  un64,
  unseal,
} from './crypto'
import { stores, digest, Ledger } from './repository'
import { receiptRecord, validateIntegrity, type RecordSource } from './integrity'
import type { Entry } from '../domain/model'
import type { Operation } from './repository'
import { referenceTerms } from './references'
import { enrollQuickUnlock, quickEnvelopeMatches, quickUnlockSupported, unwrapQuickUnlock } from './quick-unlock'
import type { QuickEnvelope } from './quick-unlock'
import { must, newId, RuleError } from '../domain/math'
import { rebuildRepaymentProjections } from './repayment-projection'

export const FORMAT = 1
/** The longest line a backup may hold. The writer fills chunks against the same
 * limit the reader enforces, so it can never save a file it could not open. */
export const LINE_LIMIT = 12 * 1024 * 1024
// Sealing adds 28 bytes, and base64 turns every 3 bytes into 4 characters.
const FRAME_BYTES = Math.floor(LINE_LIMIT / 4) * 3 - 64
const FRAME_ROWS = 256
/** The export finished, but reading it back failed. The file is kept, so the
 * person can still choose to save it. */
export class BackupCheckError extends RuleError {
  constructor(
    message: string,
    readonly file: Blob,
  ) {
    super(message)
    this.name = 'BackupCheckError'
  }
}
export const DATABASE = 'spendfolio-money-book'
// V2 readers cannot maintain the repaired projections. Bump the physical
// version to close old tabs and prevent an old cached build writing them back.
const DATABASE_VERSION = 3
const REPAYMENT_PROJECTION_VERSION = 1
interface Header {
  version: 1
  salt: string
  check: string
}
interface State {
  generation: string
  revision: number
  header: Header
  indexed?: 2
  repaymentProjection?: typeof REPAYMENT_PROJECTION_VERSION
  legacy?: boolean
  lastBackup?: ArrayBuffer
  quick?: QuickEnvelope
  quickEpoch?: string
}
export interface WorkerAccess {
  generation: string
  keys: Keys
}
interface Row {
  pk: string
  g: string
  id: string
  b: string
  o: string
  data: ArrayBuffer
  x?: string[]
}
interface PackedRow {
  id: string
  b: string
  o: string
  data: string
}
interface ArchiveFrame {
  end?: boolean
  count?: number
  store?: Store
  rows?: PackedRow[]
  manifest?: { chain: string; counts: Record<Store, number>; frames: number; revision: number; prepared: string }
}
const active = 'active'
const rowKey = (g: string, id: string) => g + '|' + id
const scope = (store: Store, id: string, b: string, o: string) =>
  'spendfolio/v1|' + store + '|' + id + '|' + b + '|' + o
const changes = 'spendfolio-changes-v1'
const encoder = new TextEncoder()
const chainNext = async (prev: string, bytes: ArrayBuffer) => {
  const pre = encoder.encode(prev),
    data = new Uint8Array(pre.length + bytes.byteLength)
  data.set(pre)
  data.set(new Uint8Array(bytes), pre.length)
  return digest(data)
}
const countStores = () => Object.fromEntries(stores.map((store) => [store, 0])) as Record<Store, number>
const stageMarker = (g: string) => 'stage:' + g
interface Stage {
  generation: string
  updated: number
}
export interface RestoreOptions {
  signal?: AbortSignal
  onPhase?: (phase: 'checking' | 'rebuilding' | 'activating') => void | Promise<void>
}
const abortCheck = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new RuleError('Restore cancelled. The original vault remains intact.')
}
const validHash = (s: unknown) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
export const database = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, DATABASE_VERSION)
    let blocked = false
    request.onupgradeneeded = (event) => {
      if (event.oldVersion >= 2) return
      const db = request.result,
        tx = request.transaction!
      if (event.oldVersion === 0) db.createObjectStore('meta')
      for (const name of stores) {
        const s = event.oldVersion === 0 ? db.createObjectStore(name, { keyPath: 'pk' }) : tx.objectStore(name)
        if (s.indexNames.contains('namespace')) s.deleteIndex('namespace')
        if (name === 'documents' || name === 'entries') {
          if (!s.indexNames.contains('bucket')) s.createIndex('bucket', ['g', 'b', 'o'])
          if (!s.indexNames.contains('lookup')) s.createIndex('lookup', 'x', { multiEntry: true })
        } else if (s.indexNames.contains('bucket')) s.deleteIndex('bucket')
      }
    }
    request.onsuccess = () => {
      const db = request.result
      if (blocked) {
        db.close()
        return
      }
      db.onversionchange = () => db.close()
      resolve(db)
    }
    request.onblocked = () => {
      blocked = true
      reject(new RuleError('Close other Spendfolio tabs and try again.'))
    }
    request.onerror = () => reject(request.error)
  })
export const request = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
export const transaction = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new DOMException('The transaction was aborted.', 'AbortError'))
  })
function writeTx(db: IDBDatabase, tables: string[]) {
  // Older browsers may not support the durability hint; transaction atomicity is still required.
  try {
    return db.transaction(tables, 'readwrite', { durability: 'strict' })
  } catch (e) {
    if (!(e instanceof TypeError)) throw e
    return db.transaction(tables, 'readwrite')
  }
}
const getState = (db: IDBDatabase): Promise<State | undefined> =>
  request(db.transaction('meta').objectStore('meta').get(active))
export async function vaultExists() {
  const db = await database()
  try {
    return Boolean(await getState(db))
  } finally {
    db.close()
  }
}
const sameHeader = (a: Header, b: Header) => a.version === b.version && a.salt === b.salt && a.check === b.check
const deviceAbort = (signal?: AbortSignal) =>
  must(!signal?.aborted, 'Device unlock was cancelled. Use your passphrase or try again.')
async function encryptedWrites(
  generation: string,
  keys: Keys,
  writes: Write[],
  lookup = (text: string) => blind(keys, text),
) {
  return Promise.all(
    writes.map(async (w) => {
      const [id, b] = await Promise.all([
        blind(keys, w.store + '/id/' + w.id),
        w.bucket ? lookup(w.store + '/bucket/' + w.bucket) : '',
      ])
      const o = w.store === 'documents' ? id : (w.order ?? '')
      const ad = scope(w.store, id, b, o),
        terms = w.bucket && !w.remove ? referenceTerms(w.store, w.value) : []
      const x = await Promise.all(
        terms.map((ref) =>
          lookup(w.store + '/ref/' + w.bucket + '/' + ref).then((k) => generation + '|' + k + '|' + o),
        ),
      )
      const data = w.remove
        ? new ArrayBuffer(0)
        : w.store === 'receipts'
          ? await encrypt(keys.data, w.value as Uint8Array<ArrayBuffer>, ad)
          : await seal(keys.data, w.value, ad)
      return { store: w.store, remove: w.remove, row: { pk: rowKey(generation, id), g: generation, id, b, o, data, x } }
    }),
  )
}
/** Status uses local metadata only: it neither prompts the OS nor reveals money.
 * Malformed/unavailable enrollment remains removable from an unlocked vault. */
export async function quickUnlockStatus(): Promise<{ enrolled: boolean; available: boolean }> {
  const db = await database()
  try {
    const current = await getState(db),
      enrolled = Boolean(current?.quick)
    const available = Boolean(
      current?.indexed === 2 &&
      (!enrolled || quickEnvelopeMatches(current.quick, current)) &&
      (await quickUnlockSupported()),
    )
    return { enrolled, available }
  } finally {
    db.close()
  }
}

export class VaultAdapter implements Adapter {
  identity() {
    return this.generation
  }
  #key: Keys | undefined
  #blindCache = new Map<string, Promise<string>>()
  #bus: BroadcastChannel | undefined
  #quickEnrollment: AbortController | undefined
  #listeners = new Set<(locked: boolean) => void>()
  constructor(
    readonly db: IDBDatabase,
    readonly generation: string,
    keys: Keys,
    listen = true,
  ) {
    this.#key = keys
    this.db.onversionchange = () => this.lock(false)
    if (listen && typeof BroadcastChannel !== 'undefined') {
      this.#bus = new BroadcastChannel(changes)
      this.#bus.onmessage = ({ data }) => {
        if (data?.action === 'replace' || (data?.generation === generation && data.action === 'lock')) this.lock(false)
        if ((data?.action === 'update' || data?.action === 'quick') && data.generation === generation)
          this.#notify(false)
      }
    }
  }
  #notify(lock: boolean) {
    for (const callback of this.#listeners) {
      try {
        callback(lock)
      } catch {
        /* A UI notification cannot undo a committed transaction. */
      }
    }
  }
  subscribe(listener: (locked: boolean) => void) {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }
  access(): WorkerAccess {
    return { generation: this.generation, keys: this.#keys() }
  }
  #keys() {
    must(this.#key, 'Unlock the vault to continue.')
    return this.#key
  }
  lock(broadcast = true) {
    if (!this.#key) return
    if (broadcast) this.#bus?.postMessage({ action: 'lock', generation: this.generation })
    this.#quickEnrollment?.abort()
    this.#quickEnrollment = undefined
    this.#key = undefined
    this.#blindCache.clear()
    this.db.close()
    this.#bus?.close()
    this.#notify(true)
    this.#listeners.clear()
  }
  async revision() {
    this.#keys()
    const s = await getState(this.db)
    this.#keys()
    must(s?.generation === this.generation, 'The vault was replaced in another tab. Unlock it again.')
    return s.revision
  }
  #lookup(text: string) {
    const k = this.#keys()
    const existing = this.#blindCache.get(text)
    if (existing) return existing
    if (this.#blindCache.size >= 4096) this.#blindCache.clear()
    const value = blind(k, text)
    this.#blindCache.set(text, value)
    return value
  }
  async #decode<T>(store: Store, row: Row, keys: Keys): Promise<T> {
    const ad = scope(store, row.id, row.b, row.o)
    const value =
      store === 'receipts' ? await decrypt(keys.data, row.data, ad) : await unseal<T>(keys.data, row.data, ad)
    this.#keys()
    return value as T
  }
  async get<T>(store: Store, id: string) {
    const keys = this.#keys()
    const hash = await blind(keys, store + '/id/' + id)
    this.#keys()
    const row: Row | undefined = await request(
      this.db.transaction(store).objectStore(store).get(rowKey(this.generation, hash)),
    )
    this.#keys()
    return row ? this.#decode<T>(store, row, keys) : undefined
  }
  async #range(store: Store, bucket: string, after?: string, reference?: string, direction: 'next' | 'prev' = 'prev') {
    const token = await this.#lookup(store + '/' + (reference ? 'ref/' + bucket + '/' + reference : 'bucket/' + bucket))
    this.#keys()
    if (reference) {
      const prefix = this.generation + '|' + token + '|'
      return {
        index: 'lookup',
        range: IDBKeyRange.bound(
          prefix + (direction === 'next' ? (after ?? '') : ''),
          prefix + (direction === 'prev' ? (after ?? '\uffff') : '\uffff'),
          direction === 'next' && Boolean(after),
          direction === 'prev' && Boolean(after),
        ),
      }
    }
    return {
      index: 'bucket',
      range: IDBKeyRange.bound(
        [this.generation, token, direction === 'next' ? (after ?? '') : ''],
        [this.generation, token, direction === 'prev' ? (after ?? '\uffff') : '\uffff'],
        direction === 'next' && Boolean(after),
        direction === 'prev' && Boolean(after),
      ),
    }
  }
  async page<T>(
    store: Store,
    bucket: string,
    limit: number,
    after?: string,
    reference?: string,
    direction: 'next' | 'prev' = 'prev',
  ): Promise<Page<T>> {
    const keys = this.#keys(),
      { index, range } = await this.#range(store, bucket, after, reference, direction)
    const rows = await new Promise<Row[]>((resolve, reject) => {
      const req = this.db.transaction(store).objectStore(store).index(index).openCursor(range, direction)
      const output: Row[] = []
      req.onsuccess = () => {
        const cursor = req.result
        if (!cursor || output.length === limit + 1) resolve(output)
        else {
          output.push(cursor.value as Row)
          cursor.continue()
        }
      }
      req.onerror = () => reject(req.error)
    })
    const batch = rows.slice(0, limit)
    return {
      items: await Promise.all(batch.map((r) => this.#decode<T>(store, r, keys))),
      next: rows.length > limit ? batch.at(-1)?.o : undefined,
    }
  }
  async count(store: Store, bucket: string, reference?: string) {
    const { index, range } = await this.#range(store, bucket, undefined, reference)
    const value = await request(this.db.transaction(store).objectStore(store).index(index).count(range))
    this.#keys()
    return value
  }
  async compareAndWrite(revision: number, writes: Write[]): Promise<boolean> {
    const keys = this.#keys()
    const rows = await encryptedWrites(this.generation, keys, writes, (text) => this.#lookup(text))
    this.#keys()
    const tx = writeTx(this.db, ['meta', ...new Set(writes.map((w) => w.store))])
    const done = transaction(tx)
    let changed = false,
      failure: unknown
    const meta = tx.objectStore('meta')
    const get = meta.get(active)
    get.onsuccess = () => {
      try {
        this.#keys()
        const now = get.result as State | undefined
        must(now?.generation === this.generation, 'This vault was replaced. Unlock it again.')
        if (now.revision !== revision) return
        for (const { store, row, remove } of rows) {
          if (remove) tx.objectStore(store).delete(row.pk)
          else tx.objectStore(store).put(row)
        }
        meta.put({ ...now, revision: revision + 1 }, active)
        changed = true
      } catch (e) {
        failure = e
        tx.abort()
      }
    }
    try {
      await done
    } catch (e) {
      throw failure ?? e
    }
    if (changed && this.#key) {
      try {
        this.#bus?.postMessage({ action: 'update', generation: this.generation })
      } catch {}
      this.#notify(false)
    }
    return changed
  }
  /** Re-verify the passphrase before adding an optional local wrapped root seed.
   * The active vault and financial revision must remain intact on failures. */
  async enableQuickUnlock(passphrase: string, signal?: AbortSignal): Promise<void> {
    this.#keys()
    deviceAbort(signal)
    must(!this.#quickEnrollment, 'A device unlock enrollment is already running.')
    const controller = new AbortController(),
      relay = () => controller.abort()
    signal?.addEventListener('abort', relay, { once: true })
    this.#quickEnrollment = controller
    let seed: Uint8Array<ArrayBuffer> | undefined
    const check = () => {
      this.#keys()
      deviceAbort(controller.signal)
    }
    try {
      const before = await getState(this.db)
      check()
      must(
        before?.generation === this.generation && before.indexed === 2,
        'Unlock the current vault to enable device unlock.',
      )
      must(!before.quick, 'Disable the previous device unlock enrollment first.')
      validateHeader(before.header)
      const salt = un64(before.header.salt)
      seed = await deriveVaultSeed(passphrase, salt)
      passphrase = ''
      check()
      const verificationKeys = await keysFromVaultSeed(seed, salt)
      await verifyKeys(verificationKeys, before.header, 'That passphrase is incorrect, or this vault is damaged.')
      check()
      const proof = 'spendfolio/device-enrollment-check/' + newId()
      const [a, b] = await Promise.all([blind(this.#keys(), proof), blind(verificationKeys, proof)])
      check()
      must(a === b, 'The passphrase does not match the currently unlocked vault. Lock and unlock again.')
      const wrapper = await enrollQuickUnlock(seed, before, controller.signal)
      check()
      must(quickEnvelopeMatches(wrapper, before), 'The device unlock enrollment could not be verified.')
      // No secret or WebCrypto key is written. Only this authenticated envelope
      // is metadata; updates preserve the current financial revision.
      await this.#setQuick(before, wrapper, controller.signal)
    } finally {
      seed?.fill(0)
      signal?.removeEventListener('abort', relay)
      if (this.#quickEnrollment === controller) this.#quickEnrollment = undefined
    }
  }
  async disableQuickUnlock(): Promise<void> {
    this.#keys()
    this.#quickEnrollment?.abort()
    const before = await getState(this.db)
    this.#keys()
    must(before?.generation === this.generation, 'Unlock the current vault before disabling device unlock.')
    await this.#setQuick(before, undefined)
  }
  async #setQuick(before: State, wrapper: QuickEnvelope | undefined, signal?: AbortSignal) {
    this.#keys()
    deviceAbort(signal)
    const tx = writeTx(this.db, ['meta']),
      done = transaction(tx),
      meta = tx.objectStore('meta'),
      get = meta.get(active)
    let failure: unknown,
      written = false
    const cancel = () => {
      try {
        tx.abort()
      } catch {
        /* Already committed. */
      }
    }
    signal?.addEventListener('abort', cancel, { once: true })
    get.onsuccess = () => {
      try {
        this.#keys()
        deviceAbort(signal)
        const current = get.result as State | undefined
        must(
          current?.generation === this.generation && sameHeader(current.header, before.header),
          'The vault was replaced. Unlock it again.',
        )
        // Never overwrite a concurrent enrollment. Revocation removes whichever
        // enrollment is current, including one committed just before this write.
        if (wrapper)
          must(
            !current.quick && current.quickEpoch === before.quickEpoch,
            'Device unlock changed in another tab. Start enrollment again.',
          )
        const next = { ...current, quickEpoch: newId() }
        if (wrapper) next.quick = wrapper
        else delete next.quick
        meta.put(next, active)
        written = true
      } catch (e) {
        failure = e
        tx.abort()
      }
    }
    try {
      await done
      must(written, 'Device unlock was not changed.')
    } catch (e) {
      throw failure ?? e
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
    if (this.#key) {
      try {
        this.#bus?.postMessage({ action: 'quick', generation: this.generation })
      } catch {}
      this.#notify(false)
    }
  }
  async lastBackup() {
    const k = this.#keys(),
      current = await getState(this.db)
    this.#keys()
    return current?.generation === this.generation && current.lastBackup
      ? (await unseal<{ prepared: string }>(k.data, current.lastBackup, 'backup-date')).prepared
      : undefined
  }
  async backup(onProgress?: (count: number) => void, onPhase?: (phase: 'sealing' | 'checking') => void): Promise<Blob> {
    const keys = this.#keys()
    const s = await getState(this.db)
    must(s?.generation === this.generation, 'Unlock the current vault to export.')
    const header = JSON.stringify({
      format: 'Spendfolio sealed backup',
      ...s.header,
      archive: 2,
      legacyRecords: Boolean(s.legacy),
    })
    const parts: BlobPart[] = [header + '\n']
    let index = 0,
      count = 0,
      chain = ''
    const counts = countStores()
    onPhase?.('sealing')
    for (const store of stores) {
      let last = '',
        packed: PackedRow[] = [],
        bytes = 0
      const overhead = JSON.stringify({ store, rows: [] }).length
      const flush = async () => {
        if (!packed.length) return
        this.#keys()
        const sealed = await seal(keys.data, { store, rows: packed }, header + '|' + index)
        chain = await chainNext(chain, sealed)
        const line = b64(sealed)
        must(line.length <= LINE_LIMIT, 'One record is too large to back up.')
        parts.push(new Blob([line + '\n']))
        index++
        count += packed.length
        counts[store] += packed.length
        onProgress?.(count)
        packed = []
        bytes = 0
      }
      for (;;) {
        const rows = await rawPage(this.db, store, this.generation, last, store === 'receipts' ? 1 : FRAME_ROWS)
        if (!rows.length) break
        for (const { id, b, o, data } of rows) {
          const row: PackedRow = { id, b, o, data: b64(data) },
            size = encoder.encode(JSON.stringify(row)).length + 1
          if (packed.length === FRAME_ROWS || (packed.length && overhead + bytes + size > FRAME_BYTES)) await flush()
          packed.push(row)
          bytes += size
        }
        last = rows.at(-1)!.id
      }
      await flush()
    }
    must((await this.revision()) === s.revision, 'The vault changed during export. Retry for a consistent backup.')
    const prepared = new Date().toISOString()
    parts.push(
      b64(
        await seal(
          keys.data,
          { end: true, count, manifest: { chain, counts, frames: index, revision: s.revision, prepared } },
          header + '|' + index,
        ),
      ) + '\n',
    )
    const file = new Blob(parts, { type: 'application/x-spendfolio' })
    onPhase?.('checking')
    try {
      await this.#checkBackup(file, s, keys)
    } catch (error) {
      this.#keys()
      must((await this.revision()) === s.revision, 'The vault changed during export. Retry for a consistent backup.')
      throw new BackupCheckError(
        error instanceof RuleError ? error.message : 'The finished file could not be read back.',
        file,
      )
    }
    must((await this.revision()) === s.revision, 'The vault changed during export. Retry for a consistent backup.')
    const stamp = await seal(keys.data, { prepared }, 'backup-date')
    this.#keys()
    const tx = writeTx(this.db, ['meta'])
    const written = transaction(tx)
    const meta = tx.objectStore('meta'),
      get = meta.get(active)
    get.onsuccess = () => {
      const current = get.result as State | undefined
      if (current?.generation === this.generation && current.revision === s.revision)
        meta.put({ ...current, lastBackup: stamp }, active)
    }
    await written
    this.#keys()
    return file
  }
  /** Read the finished file the way a restore does, then put the same records
   * through the checks that a restore applies before it replaces anything. */
  async #checkBackup(file: Blob, s: State, keys: Keys) {
    const check = () => {
      this.#keys()
    }
    const stream = lines(file)
    try {
      const head = readHead(await stream.next())
      const archive = readArchive(stream, head, keys, check)
      for (;;) {
        const next = await archive.next()
        if (next.done) {
          must(next.value.revision === s.revision, 'Backup manifest revision differs from the vault.')
          break
        }
      }
    } finally {
      await stream.return(undefined).catch(() => {})
    }
    const { source } = recordSource(this.db, this.generation, keys, Boolean(s.legacy), check, false)
    const { maxRevision } = await validateIntegrity(source, Boolean(s.legacy), check)
    must(
      s.legacy ? maxRevision <= s.revision : maxRevision === s.revision,
      'Backup manifest revision differs from the canonical operation history.',
    )
  }
}

export async function createVault(passphrase: string): Promise<VaultAdapter> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const keys = await makeKeys(passphrase, salt)
  const header: Header = {
    version: FORMAT,
    salt: b64(salt),
    check: b64(await seal(keys.data, { verify: 'spendfolio/v1' }, 'vault-check')),
  }
  const generation = newId()
  const db = await database()
  try {
    await maintenance((exclusive) => cleanupStages(db, exclusive))
    const tx = writeTx(db, ['meta'])
    const done = transaction(tx)
    const store = tx.objectStore('meta')
    let already = false
    const rq = store.get(active)
    rq.onsuccess = () => {
      if (rq.result) already = true
      else
        store.put(
          {
            generation,
            revision: 0,
            header,
            indexed: 2,
            repaymentProjection: REPAYMENT_PROJECTION_VERSION,
          } satisfies State,
          active,
        )
    }
    await done
    must(!already, 'A vault already exists. Unlock it instead.')
    return new VaultAdapter(db, generation, keys)
  } catch (error) {
    db.close()
    throw error
  }
}
function validateHeader(h: Header) {
  must(
    h.version === FORMAT &&
      typeof h.salt === 'string' &&
      typeof h.check === 'string' &&
      h.salt.length === 24 &&
      h.check.length < 200,
    'This is not a supported Spendfolio vault.',
  )
}
async function verifyKeys(keys: Keys, h: Header, message: string) {
  try {
    const v = await unseal<{ verify: string }>(keys.data, un64(h.check).buffer, 'vault-check')
    must(v.verify === 'spendfolio/v1', 'Invalid vault verifier.')
  } catch {
    throw new RuleError(message)
  }
}
async function verify(passphrase: string, h: Header) {
  validateHeader(h)
  const keys = await makeKeys(passphrase, un64(h.salt))
  await verifyKeys(keys, h, 'That passphrase is incorrect, or this vault is damaged.')
  return keys
}
export async function unlockVault(passphrase: string): Promise<VaultAdapter> {
  return maintenance(async (exclusive) => {
    const db = await database()
    try {
      await cleanupStages(db, exclusive)
      let current = await getState(db)
      must(current, 'There is no vault on this browser yet.')
      const keys = await verify(passphrase, current.header)
      const latest = await getState(db)
      must(
        latest?.generation === current.generation && sameHeader(latest.header, current.header),
        'The vault was replaced. Try unlocking it again.',
      )
      current = latest.indexed === 2 ? latest : await migrateStage(db, latest, keys)
      const ready = await ensureRepaymentProjection(db, current, keys)
      return new VaultAdapter(db, ready.generation, keys)
    } catch (e) {
      db.close()
      throw e
    }
  })
}
/** Device unlock cryptographically recovers the existing vault root; an OS
 * prompt alone is not authentication. Hold no maintenance lock while prompting. */
export async function unlockVaultQuick(signal?: AbortSignal): Promise<VaultAdapter> {
  deviceAbort(signal)
  const db = await database()
  let seed: Uint8Array<ArrayBuffer> | undefined
  try {
    const before = await getState(db)
    deviceAbort(signal)
    must(
      before?.indexed === 2 && quickEnvelopeMatches(before.quick, before),
      'Device unlock is not enrolled for this vault. Use your passphrase.',
    )
    validateHeader(before.header)
    seed = await unwrapQuickUnlock(before.quick, before, signal)
    deviceAbort(signal)
    const keys = await keysFromVaultSeed(seed, un64(before.header.salt))
    seed.fill(0)
    seed = undefined
    await verifyKeys(keys, before.header, 'Device unlock could not decrypt this vault. Use your passphrase.')
    return await maintenance(async (exclusive) => {
      deviceAbort(signal)
      await cleanupStages(db, exclusive)
      deviceAbort(signal)
      const verifyEnrollment = (latest: State | undefined) => {
        deviceAbort(signal)
        must(
          latest?.generation === before.generation &&
            sameHeader(latest.header, before.header) &&
            latest.quickEpoch === before.quickEpoch &&
            quickEnvelopeMatches(latest.quick, latest) &&
            JSON.stringify(latest.quick) === JSON.stringify(before.quick),
          'Device unlock was disabled or the vault was replaced. Use your passphrase.',
        )
        return latest
      }
      const latest = verifyEnrollment(await getState(db))
      const ready = await ensureRepaymentProjection(db, latest, keys, signal)
      verifyEnrollment(await getState(db))
      return new VaultAdapter(db, ready.generation, keys)
    })
  } catch (e) {
    db.close()
    throw e
  } finally {
    seed?.fill(0)
  }
}
/** Publish version and encrypted projection rows atomically. The generation
 * and canonical operation revision don't change: this is not a new posting.
 * The revision check also covers browsers without the Web Locks API. */
async function ensureRepaymentProjection(
  db: IDBDatabase,
  unlocked: State,
  keys: Keys,
  signal?: AbortSignal,
): Promise<State> {
  const check = () => deviceAbort(signal)
  const sameVault = (s: State | undefined): s is State =>
    Boolean(s?.generation === unlocked.generation && sameHeader(s.header, unlocked.header))
  for (let attempt = 0; attempt < 5; attempt++) {
    check()
    const before = await getState(db)
    must(sameVault(before), 'The vault was replaced. Try unlocking it again.')
    if (before.repaymentProjection === REPAYMENT_PROJECTION_VERSION) return before
    const book = new Ledger(new VaultAdapter(db, before.generation, keys, false))
    let rows: Awaited<ReturnType<typeof encryptedWrites>>
    try {
      rows = await encryptedWrites(
        before.generation,
        keys,
        await rebuildRepaymentProjections(book, Boolean(before.legacy), check),
      )
    } catch (error) {
      check()
      const current = await getState(db)
      must(sameVault(current), 'The vault was replaced. Try unlocking it again.')
      if (current.revision !== before.revision || current.repaymentProjection !== before.repaymentProjection) continue
      throw error
    }
    check()
    const tx = writeTx(db, ['meta', ...new Set(rows.map((w) => w.store))]),
      done = transaction(tx)
    const meta = tx.objectStore('meta'),
      read = meta.get(active)
    let saved: State | undefined, failure: unknown
    const cancel = () => {
      try {
        tx.abort()
      } catch {
        /* Already committed. */
      }
    }
    signal?.addEventListener('abort', cancel, { once: true })
    read.onsuccess = () => {
      try {
        check()
        const actual = read.result as State | undefined
        must(sameVault(actual), 'The vault was replaced. Try unlocking it again.')
        if (actual.repaymentProjection === REPAYMENT_PROJECTION_VERSION) {
          saved = actual
          return
        }
        if (actual.revision !== before.revision) return
        for (const w of rows) tx.objectStore(w.store).put(w.row)
        saved = { ...actual, repaymentProjection: REPAYMENT_PROJECTION_VERSION }
        meta.put(saved, active)
      } catch (error) {
        failure = error
        tx.abort()
      }
    }
    try {
      await done
      check()
      if (saved) return saved
    } catch (error) {
      throw failure ?? error
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
  }
  throw new RuleError('The vault kept changing while updating its local bill totals. Try unlocking again.')
}
const rawPage = (db: IDBDatabase, store: Store, generation: string, after = '', limit = 256): Promise<Row[]> => {
  const range = IDBKeyRange.bound(rowKey(generation, after), rowKey(generation, '\uffff'), true)
  return request(db.transaction(store).objectStore(store).getAll(range, limit))
}
async function stageTouch(db: IDBDatabase, g: string, begin = false) {
  const tx = writeTx(db, ['meta'])
  const done = transaction(tx)
  const meta = tx.objectStore('meta')
  if (begin) meta.put({ generation: g, updated: Date.now() } satisfies Stage, stageMarker(g))
  else {
    const read = meta.get(stageMarker(g))
    read.onsuccess = () => {
      if (read.result) meta.put({ generation: g, updated: Date.now() } satisfies Stage, stageMarker(g))
      else tx.abort()
    }
  }
  await done
}
async function removeGeneration(db: IDBDatabase, generation: string) {
  // Never delete the active generation. Removing the staging lease first also
  // prevents a stale, resumed restore from ever activating deleted data.
  const tx = writeTx(db, ['meta', ...stores])
  const done = transaction(tx)
  const meta = tx.objectStore('meta'),
    read = meta.get(active)
  read.onsuccess = () => {
    const s = read.result as State | undefined
    if (s?.generation === generation) return
    meta.delete(stageMarker(generation))
    for (const store of stores)
      tx.objectStore(store).delete(IDBKeyRange.bound(rowKey(generation, ''), rowKey(generation, '\uffff')))
  }
  await done
}
async function cleanupStages(db: IDBDatabase, exclusive: boolean) {
  const tx = db.transaction('meta'),
    meta = tx.objectStore('meta')
  const keys = await request(meta.getAllKeys()),
    current = await getState(db)
  for (const k of keys) {
    if (typeof k !== 'string' || !k.startsWith('stage:')) continue
    const stage = (await request(db.transaction('meta').objectStore('meta').get(k))) as Stage | undefined
    if (
      stage &&
      stage.generation !== current?.generation &&
      (exclusive || Date.now() - stage.updated > 24 * 60 * 60 * 1000)
    )
      await removeGeneration(db, stage.generation)
  }
}
async function maintenance<T>(fn: (exclusive: boolean) => Promise<T>) {
  if (typeof navigator !== 'undefined' && navigator.locks)
    return navigator.locks.request('spendfolio-vault-maintenance', { mode: 'exclusive' }, () => fn(true))
  return fn(false)
}
async function activateState(db: IDBDatabase, before: State | undefined, next: State, signal?: AbortSignal) {
  abortCheck(signal)
  const tx = writeTx(db, ['meta']),
    done = transaction(tx),
    meta = tx.objectStore('meta')
  let activated = false
  const activeRead = meta.get(active),
    stageRead = meta.get(stageMarker(next.generation))
  const commit = () => {
    if (activeRead.readyState !== 'done' || stageRead.readyState !== 'done') return
    const actual = activeRead.result as State | undefined
    if (
      signal?.aborted ||
      !stageRead.result ||
      actual?.generation !== before?.generation ||
      actual?.revision !== before?.revision
    )
      return
    meta.put(next, active)
    meta.delete(stageMarker(next.generation))
    if (before)
      meta.put({ generation: before.generation, updated: Date.now() } satisfies Stage, stageMarker(before.generation))
    activated = true
  }
  activeRead.onsuccess = commit
  stageRead.onsuccess = commit
  await done
  must(activated, 'The current vault changed, or recovery was cancelled; nothing was replaced.')
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const bus = new BroadcastChannel(changes)
      bus.postMessage({ action: 'replace' })
      bus.close()
    } catch {}
  }
}
/** Decrypt a generation's records and check every identity and blind index. With
 * `stage` it also writes the rebuilt lookup terms back to that staged copy. */
function recordSource(db: IDBDatabase, g: string, keys: Keys, legacy: boolean, check: () => void, stage: boolean) {
  const cache = new Map<string, Promise<string>>()
  const lookup = (s: string) => {
    const prior = cache.get(s)
    if (prior) return prior
    if (cache.size >= 4096) cache.clear()
    const next = blind(keys, s)
    cache.set(s, next)
    return next
  }
  const indexRow = async (store: Store, row: Row, value: unknown) => {
    const v = value as { id: string; type?: string; day?: string; month?: string }
    let id: string | undefined,
      bucket = '',
      order = ''
    if (store === 'receipts') id = receiptRecord(value as Uint8Array<ArrayBuffer>).id
    else if (store === 'operations') id = (value as Operation).id
    else if (store === 'months') id = v.month
    else {
      id = v.id
      bucket = store === 'documents' ? v.type! : v.day!.slice(0, 7)
      order = store === 'documents' ? id : v.day!.slice(-2) + ':' + id
    }
    must(id || (store === 'operations' && legacy), 'Archive record is missing its canonical identity.')
    const [expected, b] = await Promise.all([
      id ? blind(keys, store + '/id/' + id) : row.id,
      bucket ? lookup(store + '/bucket/' + bucket) : '',
    ])
    if (store === 'documents') {
      const legacyOrder = order
      order = expected
      must(
        expected === row.id && b === row.b && (row.o === order || (legacy && row.o === legacyOrder)),
        'Archive document identity or opaque index differs from its authenticated contents.',
      )
      if (row.o !== order) {
        row.o = order
        row.data = await seal(keys.data, value, scope(store, row.id, row.b, row.o))
      }
    } else
      must(
        expected === row.id && b === row.b && order === row.o,
        'Archive record identity or index differs from its authenticated contents.',
      )
    if (bucket) {
      row.x = await Promise.all(
        referenceTerms(store, value).map((t) =>
          lookup(store + '/ref/' + bucket + '/' + t).then((h) => g + '|' + h + '|' + order),
        ),
      )
    }
    return row
  }
  let lastTouch = Date.now()
  const source: RecordSource = {
    async *scan<T>(store: Store) {
      let after = ''
      for (;;) {
        check()
        const rows = await rawPage(db, store, g, after, store === 'receipts' ? 1 : 512)
        if (!rows.length) break
        const checked = await Promise.all(
          rows.map(async (row) => {
            const ad = scope(store, row.id, row.b, row.o)
            const value =
              store === 'receipts' ? await decrypt(keys.data, row.data, ad) : await unseal<T>(keys.data, row.data, ad)
            await indexRow(store, row, value)
            return { hash: row.id, value: value as T }
          }),
        )
        if (stage && (store === 'documents' || store === 'entries')) {
          const tx = writeTx(db, [store]),
            done = transaction(tx)
          for (const row of rows) tx.objectStore(store).put(row)
          await done
        }
        if (stage && Date.now() - lastTouch > 20_000) {
          await stageTouch(db, g)
          lastTouch = Date.now()
        }
        for (const row of checked) yield row
        after = rows.at(-1)!.id
      }
    },
    async entry(id: IdAlias) {
      const hash = await blind(keys, 'entries/id/' + id)
      const row = (await request(db.transaction('entries').objectStore('entries').get(rowKey(g, hash)))) as
        Row | undefined
      return row ? unseal<Entry>(keys.data, row.data, scope('entries', row.id, row.b, row.o)) : undefined
    },
    operationHash: (id) => blind(keys, 'operations/id/' + id),
  }
  return { source, lookup, indexRow }
}
async function validateStage(
  db: IDBDatabase,
  g: string,
  keys: Keys,
  legacy: boolean,
  revision: number,
  check: () => void,
) {
  const { source, lookup, indexRow } = recordSource(db, g, keys, legacy, check, true)
  const rebuilt = await validateIntegrity(source, legacy, check)
  must(
    legacy ? rebuilt.maxRevision <= revision : rebuilt.maxRevision === revision,
    'Backup manifest revision differs from the canonical operation history.',
  )
  const writes = [
    ...rebuilt.documents.map((d) => ({ store: 'documents' as const, id: d.id, bucket: d.type, order: d.id, value: d })),
    ...rebuilt.entries.map((e) => ({
      store: 'entries' as const,
      id: e.id,
      bucket: e.day.slice(0, 7),
      order: e.day.slice(-2) + ':' + e.id,
      value: e,
    })),
    ...rebuilt.months.map((r) => ({ store: 'months' as const, id: r.month, bucket: '', order: '', value: r })),
  ]
  for (let offset = 0; offset < writes.length; offset += 256) {
    check()
    const chunk = await Promise.all(
      writes.slice(offset, offset + 256).map(async (w) => {
        const id = await blind(keys, w.store + '/id/' + w.id),
          b = w.bucket ? await lookup(w.store + '/bucket/' + w.bucket) : ''
        const order = w.store === 'documents' ? id : w.order
        const data = await seal(keys.data, w.value, scope(w.store, id, b, order))
        const row: Row = { pk: rowKey(g, id), g, id, b, o: order, data }
        await indexRow(w.store, row, w.value)
        return { store: w.store, row }
      }),
    )
    const tx = writeTx(db, [...new Set(chunk.map((w) => w.store))]),
      done = transaction(tx)
    for (const w of chunk) tx.objectStore(w.store).put(w.row)
    await done
  }
}
type IdAlias = string
async function migrateStage(db: IDBDatabase, before: State, keys: Keys) {
  const g = newId()
  let installed = false
  try {
    await stageTouch(db, g, true)
    for (const store of stores) {
      let after = ''
      for (;;) {
        const rows = await rawPage(db, store, before.generation, after, store === 'receipts' ? 1 : 1024)
        if (!rows.length) break
        const tx = writeTx(db, [store]),
          done = transaction(tx)
        for (const row of rows) tx.objectStore(store).add({ ...row, g, pk: rowKey(g, row.id), x: undefined })
        await done
        await stageTouch(db, g)
        after = rows.at(-1)!.id
      }
    }
    await validateStage(db, g, keys, true, before.revision, () => {})
    const next: State = {
      ...before,
      generation: g,
      indexed: 2,
      repaymentProjection: REPAYMENT_PROJECTION_VERSION,
      legacy: true,
    }
    delete next.quick
    delete next.quickEpoch
    await activateState(db, before, next)
    installed = true
    await removeGeneration(db, before.generation).catch(() => {})
    return next
  } catch (error) {
    if (!installed) await removeGeneration(db, g).catch(() => {})
    throw error
  }
}
async function* lines(file: Blob) {
  const reader = file
    .stream()
    .pipeThrough(new TextDecoderStream('utf-8', { fatal: true }))
    .getReader()
  let held: string[] = [],
    size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      let from = 0
      for (let n = value.indexOf('\n'); n >= 0; n = value.indexOf('\n', from)) {
        held.push(value.slice(from, n))
        size += n - from
        must(size <= LINE_LIMIT, 'A backup chunk is too large.')
        yield held.join('')
        held = []
        size = 0
        from = n + 1
      }
      if (from < value.length) {
        held.push(value.slice(from))
        size += value.length - from
      }
      must(size <= LINE_LIMIT, 'A backup chunk is too large.')
    }
    must(!size, 'The backup is truncated.')
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
interface ArchiveHead {
  line: string
  header: Header
  archive?: number
  legacy: boolean
}
function readHead(head: IteratorResult<string, void>): ArchiveHead {
  must(typeof head.value === 'string' && head.value.length < 1024, 'This file is not a Spendfolio backup.')
  const h: Header & { format: string; archive?: number; legacyRecords?: boolean } = JSON.parse(head.value)
  must(
    h.format === 'Spendfolio sealed backup' && (h.archive === undefined || h.archive === 2),
    'Choose an encrypted Spendfolio backup from this implementation.',
  )
  const { salt, version, check } = h
  return {
    line: head.value,
    header: { salt, version, check },
    archive: h.archive,
    legacy: h.archive === undefined || h.legacyRecords === true,
  }
}
/** Open every sealed frame in order and check it against the closing manifest.
 * Restoring a file and checking a new one both read it here. */
async function* readArchive(
  stream: AsyncGenerator<string>,
  head: ArchiveHead,
  keys: Keys,
  check: () => void,
): AsyncGenerator<{ store: Store; rows: Omit<Row, 'pk' | 'g'>[] }, { prepared?: string; revision: number }, void> {
  let index = 0,
    count = 0,
    final = false,
    chain = '',
    prepared: string | undefined,
    revision = 0
  const counts = countStores()
  for await (const line of stream) {
    check()
    must(!final && line, 'Unexpected data after the backup seal.')
    const sealed = un64(line).buffer
    const frame: ArchiveFrame = await unseal<ArchiveFrame>(keys.data, sealed, head.line + '|' + index)
    if (frame.end) {
      must(frame.count === count, 'Backup record count does not match.')
      if (head.archive === 2) {
        const m = frame.manifest
        must(
          m &&
            m.chain === chain &&
            m.frames === index &&
            stores.every((s) => m.counts[s] === counts[s]) &&
            Number.isSafeInteger(m.revision) &&
            m.revision >= 0 &&
            typeof m.prepared === 'string' &&
            Number.isFinite(Date.parse(m.prepared)),
          'Backup manifest counts or authentication differ.',
        )
        prepared = m.prepared
        revision = m.revision
      }
      final = true
      continue
    }
    if (head.archive === 2) chain = await chainNext(chain, sealed)
    index++
    const store = frame.store
    must(
      store &&
        stores.includes(store) &&
        Array.isArray(frame.rows) &&
        frame.rows.length > 0 &&
        frame.rows.length <= FRAME_ROWS,
      'This backup includes an unsupported collection.',
    )
    // The outer AES-GCM frame authenticates every archived row's identity,
    // order, blind index and exact ciphertext. Inner records are authenticated
    // and checked independently before the staged generation is activated.
    const rows = frame.rows.map((row) => {
      must(
        validHash(row.id) &&
          (row.b === '' || validHash(row.b)) &&
          typeof row.o === 'string' &&
          row.o.length <= 340 &&
          typeof row.data === 'string',
        'A backup record is malformed.',
      )
      const data = un64(row.data).buffer
      must(data.byteLength >= 28, 'A backed-up encrypted record is incomplete.')
      return { id: row.id, b: row.b, o: row.o, data }
    })
    count += rows.length
    counts[store] += rows.length
    yield { store, rows }
  }
  must(final, 'The backup is missing its final seal.')
  return { prepared, revision }
}
export async function restoreVault(
  file: Blob,
  passphrase: string,
  replace: boolean,
  onProgress?: (n: number) => void,
  options: RestoreOptions = {},
): Promise<VaultAdapter> {
  return maintenance((exclusive) => restoreStaged(file, passphrase, replace, onProgress, options, exclusive))
}
async function restoreStaged(
  file: Blob,
  passphrase: string,
  replace: boolean,
  onProgress: ((n: number) => void) | undefined,
  options: RestoreOptions,
  exclusive: boolean,
): Promise<VaultAdapter> {
  must(file.size > 0 && file.size <= 2 * 1024 * 1024 * 1024, 'Choose a Spendfolio backup under 2 GiB.')
  const stream = lines(file)
  const g = newId()
  const db = await database()
  let installed = false
  try {
    await cleanupStages(db, exclusive)
    abortCheck(options.signal)
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const capacity = await navigator.storage.estimate()
      if (capacity.quota && capacity.usage !== undefined)
        must(
          capacity.quota - capacity.usage >= file.size * 0.65,
          'Not enough estimated browser space for staged recovery. Keep the original vault and free local storage first.',
        )
    }
    const before = await getState(db)
    must(!before || replace, 'An existing vault must be explicitly replaced.')
    const head = readHead(await stream.next()),
      { header, legacy } = head
    const keys = await verify(passphrase, header)
    await stageTouch(db, g, true)
    await options.onPhase?.('checking')
    let count = 0
    let stagedBytes = 0,
      stagedRows = 0
    const staging = new Map<Store, Row[]>()
    const flush = async () => {
      if (!stagedRows) return
      const tx = writeTx(db, [...staging.keys()])
      const written = transaction(tx)
      try {
        for (const [store, rows] of staging) for (const row of rows) tx.objectStore(store).add(row)
      } catch (error) {
        tx.abort()
        await written.catch(() => {})
        throw error
      }
      await written
      staging.clear()
      stagedBytes = 0
      stagedRows = 0
      await stageTouch(db, g)
    }
    const archive = readArchive(stream, head, keys, () => abortCheck(options.signal))
    let end: { prepared?: string; revision: number }
    for (;;) {
      const next = await archive.next()
      if (next.done) {
        end = next.value
        break
      }
      const { store, rows } = next.value
      let queue = staging.get(store)
      if (!queue) {
        queue = []
        staging.set(store, queue)
      }
      for (const row of rows) {
        queue.push({ pk: rowKey(g, row.id), g, ...row })
        stagedBytes += row.data.byteLength
        stagedRows++
        count++
      }
      if (stagedRows >= 4096 || stagedBytes >= 10 * 1024 * 1024) {
        await flush()
        onProgress?.(count)
      }
    }
    const { prepared, revision: sourceRevision } = end
    await flush()
    onProgress?.(count)
    await options.onPhase?.('rebuilding')
    await validateStage(db, g, keys, legacy, sourceRevision, () => abortCheck(options.signal))
    abortCheck(options.signal)
    await options.onPhase?.('activating')
    const next: State = {
      generation: g,
      revision: sourceRevision,
      header,
      indexed: 2,
      repaymentProjection: REPAYMENT_PROJECTION_VERSION,
      legacy,
    }
    if (prepared) next.lastBackup = await seal(keys.data, { prepared }, 'backup-date')
    await activateState(db, before, next, options.signal)
    installed = true
    if (before) await removeGeneration(db, before.generation).catch(() => {})
    return new VaultAdapter(db, g, keys)
  } catch (error) {
    if (!installed)
      try {
        await removeGeneration(db, g)
      } catch {
        /* Nothing in staging is reachable from the active vault. */
      }
    db.close()
    if (error instanceof DOMException && error.name === 'OperationError')
      throw new RuleError('Backup authentication failed. Nothing was replaced.')
    if (error instanceof SyntaxError) throw new RuleError('This file is malformed. Nothing was replaced.')
    throw error
  } finally {
    await stream.return(undefined).catch(() => {})
  }
}
