import type {
  Account,
  Attachment,
  Catalog,
  Command,
  Document,
  Entry,
  Reader,
  ReceiptLink,
  Rollup,
} from '../../domain/core/model'
import { defaultCatalog } from '../../domain/core/model'
import { expandedCommands, planOperation } from '../../domain/ledger/journal-operations'
import { referenceTerms, term } from './references'
import { canonical, must, RuleError, validMonth } from '../../domain/core/math'
import { readReviewCandidates, readStatementReview } from '../../domain/statements/statement-reconciliation-work'
import { latestStatementPlacement } from '../../domain/statements/statement-import'
import { planStatementSession, statementUndoPreview } from '../../domain/statements/statement-session'
import type { SessionStep } from '../../domain/statements/statement-session'
import { today, newId } from '../../domain/core/math'
import type { ReviewKind, ReviewRowRef, StatementReviewCommand } from '../../domain/statements/statement-reconciliation'

export type Store = 'documents' | 'entries' | 'months' | 'receipts' | 'operations'
export const stores: Store[] = ['documents', 'entries', 'months', 'receipts', 'operations']
export interface Write {
  store: Store
  id: string
  value: unknown
  bucket?: string
  order?: string
  remove?: boolean
}
export interface Operation {
  id?: string
  fingerprint: string
  command?: Command
  attachmentHash?: string
  /** Kept when the receipt itself is removed, so a restore can still check its record. */
  attachment?: Pick<Required<ReceiptLink>, 'name' | 'mime' | 'size'>
  parent?: string
  revision?: number
}
export interface Page<T> {
  items: T[]
  next?: string
}
export interface Adapter {
  get<T>(store: Store, id: string): Promise<T | undefined>
  page<T>(
    store: Store,
    bucket: string,
    limit: number,
    after?: string,
    reference?: string,
    direction?: 'next' | 'prev',
  ): Promise<Page<T>>
  count(store: Store, bucket: string, reference?: string): Promise<number>
  identity(): string
  revision(): Promise<number>
  compareAndWrite(revision: number, writes: Write[]): Promise<boolean>
}
export const staleReview = 'The ledger changed after this review opened. Refresh this review and confirm again.'
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
export function bytesHex(b: ArrayBuffer) {
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
}
export async function digest(bytes: Uint8Array<ArrayBuffer>) {
  return bytesHex(await crypto.subtle.digest('SHA-256', bytes))
}

export class Ledger implements Reader {
  #cached = new Map<string, unknown>()
  #cacheRev = -1
  constructor(readonly adapter: Adapter) {}
  document<T extends Document>(id: string) {
    return this.adapter.get<T>('documents', id)
  }
  entry(id: string) {
    return this.adapter.get<Entry>('entries', id)
  }
  month(month: string) {
    return this.adapter.get<Rollup>('months', validMonth(month))
  }
  async book() {
    return (await this.document<Catalog>('catalog')) ?? defaultCatalog()
  }
  async list<T extends Document>(kind: T['type']): Promise<T[]> {
    const items: T[] = []
    let marker: string | undefined
    do {
      const p: Page<T> = await this.adapter.page('documents', kind, 128, marker)
      items.push(...p.items)
      marker = p.next
    } while (marker)
    return items
  }
  relatedPage<T extends Document>(kind: T['type'], field: string, value: string, limit = 50, after?: string) {
    return this.adapter.page<T>('documents', kind, Math.min(128, Math.max(1, limit)), after, term(field, value))
  }
  async related<T extends Document>(kind: T['type'], field: string, value: string): Promise<T[]> {
    const items: T[] = []
    let marker: string | undefined
    do {
      const p: Page<T> = await this.adapter.page('documents', kind, 128, marker, term(field, value))
      items.push(...p.items)
      marker = p.next
    } while (marker)
    return items
  }
  movements(account: string, from: string, through: string): Promise<Entry[]> {
    return this.#referencedEntries(term('account', account), from, through)
  }
  linkedEntries(linked: string, from: string, through: string): Promise<Entry[]> {
    return this.#referencedEntries(term('linked', linked), from, through)
  }
  async #referencedEntries(reference: string, from: string, through: string): Promise<Entry[]> {
    const items: Entry[] = []
    for (const month of (await this.book()).months.filter((m) => m >= from.slice(0, 7) && m <= through.slice(0, 7))) {
      let marker: string | undefined
      do {
        const page: Page<Entry> = await this.page(month, 128, marker, reference)
        items.push(...page.items.filter((entry) => entry.day >= from && entry.day <= through))
        marker = page.next
      } while (marker)
    }
    return items
  }
  async operationRevision(id: string) {
    return (await this.adapter.get<Operation>('operations', id))?.revision
  }
  async recorded(id: string) {
    return (await this.adapter.get<Operation>('operations', id))?.command
  }
  async accounts() {
    return this.list<Account>('account')
  }
  page(month: string, limit = 50, after?: string, reference?: string, direction: 'next' | 'prev' = 'prev') {
    return this.adapter.page<Entry>(
      'entries',
      validMonth(month),
      Math.max(1, Math.min(128, limit)),
      after,
      reference,
      direction,
    )
  }
  count(month: string, reference?: string) {
    return this.adapter.count('entries', validMonth(month), reference)
  }
  async snapshot<T>(name: string, build: () => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const before = await this.adapter.revision()
      if (before !== this.#cacheRev) {
        this.#cached.clear()
        this.#cacheRev = before
      }
      if (this.#cached.has(name)) {
        const result = structuredClone(this.#cached.get(name)) as T
        if (before === (await this.adapter.revision())) return result
        continue
      }
      const result = await build()
      if (before !== (await this.adapter.revision())) continue
      // Cache only complete, revision-pinned projections, not journal/receipt bodies.
      if (this.#cached.size >= 8) this.#cached.clear()
      this.#cached.set(name, structuredClone(result))
      return result
    }
    throw new RuleError('The vault changed repeatedly during this read. Retry the view.')
  }
  clearProjections() {
    this.#cached.clear()
    this.#cacheRev = -1
  }
  /** Read-only, revision-pinned V3/V4 interface; never derives spending from a PDF. */
  statementReview(importId: string) {
    return this.snapshot('statement-review:' + importId, async () =>
      readStatementReview(this, importId, await this.adapter.revision()),
    )
  }
  statementUndo(importId: string) {
    return this.snapshot('statement-undo:' + importId, async () => {
      const v = await this.statementReview(importId),
        preview = await statementUndoPreview(this, v)
      if (preview.hasChanges && !preview.blocked.length)
        try {
          await planStatementSession(this, {
            type: 'statement-session',
            id: newId(),
            day: today(),
            label: 'Check undo of statement import',
            importId,
            expectedRevision: v.revision,
            action: { type: 'undo' },
          })
        } catch (e) {
          preview.blocked.push(e instanceof Error ? e.message : String(e))
        }
      return preview
    })
  }
  statementPlacement(sourceHash: string) {
    return this.snapshot('statement-placement:' + sourceHash, () => latestStatementPlacement(this, sourceHash))
  }
  async statementCandidates(importId: string, revision: number, rows: ReviewRowRef[], as?: ReviewKind) {
    must(revision === (await this.adapter.revision()), staleReview)
    const view = await this.statementReview(importId)
    must(view.revision === revision, staleReview)
    const result = await readReviewCandidates(this, view, rows, as)
    must(revision === (await this.adapter.revision()), staleReview)
    return result
  }
  confirmStatement(cmd: StatementReviewCommand) {
    return this.command(cmd)
  }

  async command(cmd: Command, attachment?: Attachment): Promise<string> {
    must(!cmd.issuerImport, 'Issuer import provenance is assigned only by the reviewed source.')
    must(
      (!attachment && !cmd.receipt) || (attachment && attachment.id === cmd.receipt),
      'Pair the attachment with its posting.',
    )
    const body = attachment ? attachmentBytes(attachment) : undefined
    const attachmentHash = body ? await digest(body) : undefined
    const details = attachment && { name: attachment.name, mime: attachment.mime, size: attachment.bytes.length }
    const fingerprint = await digest(encoder.encode(canonical({ cmd, attachment: attachmentHash, details })))
    for (let attempt = 0; attempt < 12; attempt++) {
      const revision = await this.adapter.revision()
      const prev = await this.adapter.get<Operation>('operations', cmd.id)
      if (prev) {
        if (revision !== (await this.adapter.revision())) continue
        must(
          prev.fingerprint === fingerprint,
          'This retry identifier belongs to a different operation. Refresh the entry form.',
        )
        return cmd.id
      }
      if (
        cmd.type === 'statement-review' ||
        cmd.type === 'statement-session' ||
        (cmd.type === 'batch' && cmd.expectedRevision !== undefined)
      )
        must(cmd.expectedRevision === revision, staleReview)
      let patch,
        expanded: Command[] = [],
        sessionSteps: SessionStep[] = []
      try {
        if (cmd.type === 'statement-session') {
          const planned = await planStatementSession(this, cmd)
          patch = planned.patch
          sessionSteps = planned.steps
        } else {
          must(
            cmd.type !== 'statement-payment-allocation' &&
              cmd.type !== 'emi-adopt' &&
              cmd.type !== 'emi-tax' &&
              !(cmd.type === 'reversal' && cmd.statementUndo),
            'Use the owning statement review for issuer actions.',
          )
          expanded = await expandedCommands(this, cmd)
          patch = await planOperation(this, cmd, expanded)
        }
        for (const step of [...expanded, ...sessionSteps.map((s) => s.command)])
          must(
            !(await this.adapter.get<Operation>('operations', step.id)),
            'A nested posting already exists. Do not replay it inside another batch or correction.',
          )
      } catch (error) {
        if (revision !== (await this.adapter.revision())) continue
        throw error
      }
      const writes: Write[] = patch.docs.map((d) => ({
        store: 'documents',
        id: d.id,
        value: d,
        bucket: d.type,
        order: d.id,
      }))
      for (const event of patch.entries ?? (patch.entry ? [patch.entry] : [])) {
        writes.push({
          store: 'entries',
          id: event.id,
          value: event,
          bucket: event.day.slice(0, 7),
          order: event.day.slice(-2) + ':' + event.id,
        })
      }
      for (const roll of patch.rollups ?? (patch.rollup ? [patch.rollup] : []))
        writes.push({ store: 'months', id: roll.month, value: roll })
      if (body && attachment) {
        const posting = (patch.entries ?? (patch.entry ? [patch.entry] : [])).find(
          (e) => e.receipt === attachment.id || e.receipts?.includes(attachment.id),
        )
        must(posting, 'Receipt attachment requires an actual posting owner.')
        const linkId = 'receipt-link:' + attachment.id
        const link = {
          type: 'receipt-link',
          id: linkId,
          entry: posting.id,
          receipt: attachment.id,
          added: cmd.day,
          ...details,
        }
        const previous = writes.findIndex((w) => w.store === 'documents' && w.id === linkId)
        if (previous !== -1) writes.splice(previous, 1)
        writes.push({ store: 'documents', id: linkId, value: link, bucket: 'receipt-link', order: linkId })
        must(!(await this.adapter.get('receipts', attachment.id)), 'That attachment identity is already in use.')
        writes.push({ store: 'receipts', id: attachment.id, value: body })
      }
      for (const id of patch.removeDocs ?? []) writes.push({ store: 'documents', id, value: null, remove: true })
      for (const id of patch.removeReceipts ?? []) writes.push({ store: 'receipts', id, value: null, remove: true })
      for (const step of [...expanded.map((command) => ({ command, parent: cmd.id })), ...sessionSteps])
        writes.push({
          store: 'operations',
          id: step.command.id,
          value: {
            id: step.command.id,
            parent: step.parent,
            revision: revision + 1,
            command: step.command,
            fingerprint: await digest(encoder.encode(canonical({ cmd: step.command }))),
          } satisfies Operation,
        })
      writes.push({
        store: 'operations',
        id: cmd.id,
        value: {
          id: cmd.id,
          command: cmd,
          revision: revision + 1,
          attachmentHash,
          attachment: details,
          fingerprint,
        } satisfies Operation,
      })
      if (await this.adapter.compareAndWrite(revision, writes)) {
        this.clearProjections()
        return cmd.id
      }
      await new Promise<void>((resolve) => setTimeout(resolve, attempt * 4))
    }
    throw new RuleError('Another tab is busy writing. Retry this same save in a moment.')
  }
  async receipt(id: string): Promise<Attachment | undefined> {
    const bytes = await this.adapter.get<Uint8Array<ArrayBuffer>>('receipts', id)
    if (!bytes) return
    const split = bytes.indexOf(10)
    must(split > 0 && split < 2048, 'The receipt metadata cannot be read.')
    const identity = JSON.parse(decoder.decode(bytes.subarray(0, split))) as Omit<Attachment, 'bytes'>
    const att = { ...identity, bytes: bytes.slice(split + 1) }
    must(id === att.id, 'This receipt does not match the posting.')
    attachmentBytes(att)
    return att
  }
}

export const receiptTypes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
export const MAX_RECEIPT = 5 * 1024 * 1024
export function checkReceiptDetails({ name, mime, size }: NonNullable<Operation['attachment']>) {
  must(
    receiptTypes.includes(mime) && size > 0 && size <= MAX_RECEIPT,
    'Choose a JPEG, PNG, WebP or PDF receipt under 5 MiB.',
  )
  must(
    typeof name === 'string' && name.length > 0 && name.length <= 150 && !/[\x00-\x1f]/.test(name),
    'Choose a receipt with a shorter file name.',
  )
}
export function attachmentBytes(att: Attachment) {
  checkReceiptDetails({ name: att.name, mime: att.mime, size: att.bytes.length })
  const metadata = encoder.encode(JSON.stringify({ id: att.id, name: att.name, mime: att.mime }) + '\n')
  const out = new Uint8Array(metadata.length + att.bytes.length)
  out.set(metadata)
  out.set(att.bytes, metadata.length)
  return out
}

export class MemoryAdapter implements Adapter {
  #rev = 0
  #id = crypto.randomUUID()
  identity() {
    return this.#id
  }
  #data = new Map<Store, Map<string, Write>>(stores.map((store) => [store, new Map()]))
  async get<T>(store: Store, id: string) {
    return structuredClone(this.#data.get(store)?.get(id)?.value) as T | undefined
  }
  async page<T>(
    store: Store,
    bucket: string,
    limit: number,
    after?: string,
    reference?: string,
    direction: 'next' | 'prev' = 'prev',
  ): Promise<Page<T>> {
    const hits = [...this.#data.get(store)!.values()]
      .filter(
        (r) =>
          r.bucket === bucket &&
          (!reference || referenceTerms(store, r.value).includes(reference)) &&
          (!after || (direction === 'next' ? r.order! > after : r.order! < after)),
      )
      .sort((a, b) => (a.order === b.order ? 0 : a.order! < b.order! ? -1 : 1) * (direction === 'next' ? 1 : -1))
      .slice(0, limit + 1)
    const batch = hits.slice(0, limit)
    return {
      items: batch.map((x) => structuredClone(x.value) as T),
      next: hits.length > limit ? batch.at(-1)?.order : undefined,
    }
  }
  async count(store: Store, bucket: string, reference?: string) {
    return [...this.#data.get(store)!.values()].filter(
      (r) => r.bucket === bucket && (!reference || referenceTerms(store, r.value).includes(reference)),
    ).length
  }
  async revision() {
    return this.#rev
  }
  async compareAndWrite(rev: number, writes: Write[]) {
    if (rev !== this.#rev) return false
    const ready = writes.map((v) => structuredClone(v))
    for (const w of ready) {
      if (w.remove) this.#data.get(w.store)!.delete(w.id)
      else this.#data.get(w.store)!.set(w.id, w)
    }
    this.#rev++
    return true
  }
}
