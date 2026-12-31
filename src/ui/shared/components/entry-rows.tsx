import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, ChevronRight } from 'lucide-react'
import type { Account, Entry } from '../../../domain/core/model'
import { dateName } from '../../../domain/core/math'
import { iconStyle } from './tint'
import { CategoryIcon } from './category-icon'
import { Badge, Money } from './panels'
import { entryNames, voidedNames } from '../core/labels'
import { Button } from './button'
import './entry-rows.css'

export function EntryList({
  items,
  accounts,
  categories,
  inspect,
  dates = true,
}: {
  items: Entry[]
  accounts: Account[]
  categories: { id: string; name: string; icon: string; tint: string }[]
  inspect: (e: Entry) => void
  dates?: boolean
}) {
  return (
    <ul className="entry-list">
      {items.map((e) => {
        const category = categories.find((c) => c.id === e.category)
        const outgoing = e.split?.[0]?.account ?? e.legs.find((l) => !l.account.startsWith('@'))?.account
        const account = accounts.find((a) => a.id === outgoing)
        const direct =
          e.kind === 'purchase'
            ? -e.own
            : e.kind === 'income' ||
                e.kind === 'cashback' ||
                e.kind === 'reward-credit' ||
                e.kind === 'refund' ||
                e.kind === 'settle-in'
              ? e.amount
              : e.kind === 'emi-payment'
                ? -e.amount
                : 0
        const gone = e.voided?.how
        const displayedDay = e.issuerDay ?? e.day
        const entryType = entryNames[e.kind]
        const categoryName = category?.name
        const hasCategory = categoryName && categoryName.toLowerCase() !== entryType.toLowerCase()
        return (
          <li key={e.id}>
            <Button tone="bare" className={'entry-row ' + (gone ? 'voided' : '')} onClick={() => inspect(e)}>
              <span className="entry-icon" style={iconStyle(category?.tint)}>
                {e.kind === 'income' ? (
                  <ArrowDownLeft size={19} />
                ) : e.kind === 'transfer' ? (
                  <ArrowLeftRight size={17} />
                ) : e.kind === 'refund' || e.kind === 'cashback' || e.kind === 'reward-credit' ? (
                  <ArrowUpRight size={18} />
                ) : (
                  <CategoryIcon name={category?.icon} />
                )}
              </span>
              <span className="row-title">
                <strong>{e.label}</strong>
                <small className="row-meta">
                  {gone && <Badge>{voidedNames[gone]}</Badge>}
                  <span>{entryType}</span>
                  {hasCategory && <span>{categoryName}</span>}
                  {e.timeFilled && <span>Time filled in</span>}
                  {e.shares?.length ? <span>Shared</span> : null}
                  <span className="compact-account">{account?.name ?? 'Ledger'}</span>
                </small>
              </span>
              {dates && (
                <span className="row-date">
                  <time className="row-day" dateTime={displayedDay}>
                    {dateName(displayedDay)}
                  </time>
                  {e.time && (
                    <time className="row-time" dateTime={e.time}>
                      {e.time}
                    </time>
                  )}
                  {displayedDay !== e.day && (
                    <small className="entry-accounting-day">
                      <span>Counts on</span> <time dateTime={e.day}>{dateName(e.day)}</time>
                    </small>
                  )}
                </span>
              )}
              <span className="row-account">{account?.name ?? '—'}</span>
              <span className="row-amount">
                <Money
                  value={e.kind === 'purchase' ? direct : direct === 0 ? e.amount : direct}
                  className={direct > 0 && !gone ? 'positive' : ''}
                />
                {e.shares?.length && e.kind === 'purchase' ? <small>Your share</small> : null}
              </span>
              <ChevronRight className="row-chevron" size={14} />
            </Button>
          </li>
        )
      })}
    </ul>
  )
}
