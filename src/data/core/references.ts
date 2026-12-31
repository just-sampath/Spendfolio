import type { Store } from './repository'
import type { Document, Entry } from '../../domain/core/model'
export const normal = (s: string) => s.trim().normalize('NFKC').toLocaleLowerCase('en-IN')
export const term = (field: string, value: string) =>
  JSON.stringify([field, field === 'merchant' || field === 'tag' ? normal(value) : value])
/** Equality keys only. Vault storage HMACs these before writing an index;
 * no names, category, amount, or date-month appear in plaintext index keys. */
export function referenceTerms(store: Store, value: unknown): string[] {
  const refs = new Set<string>()
  const add = (field: string, id: unknown) => {
    if (typeof id === 'string' && id.length) refs.add(term(field, id))
  }
  if (store === 'entries') {
    const e = value as Entry
    for (const l of e.legs ?? []) if (!l.account.startsWith('@')) add('account', l.account)
    add('kind', e.kind)
    add('category', e.category)
    add('project', e.project)
    for (const a of e.projectSettlements ?? []) add('project', a.project)
    add('linked', e.linked)
    add('person', e.person)
    add('merchant', e.merchant)
    for (const t of e.tags ?? []) add('tag', t)
  } else if (store === 'documents') {
    const d = value as Document
    const obj = d as unknown as Record<string, unknown>
    if (d.type === 'obligation' && d.remaining !== 0) add('openPerson', d.person)
    for (const field of [
      'account',
      'card',
      'debt',
      'emiAccount',
      'person',
      'project',
      'purchase',
      'source',
      'entry',
      'plan',
      'original',
      'replacement',
      'reversal',
    ])
      add(field, obj[field])
  }
  return [...refs].sort()
}
