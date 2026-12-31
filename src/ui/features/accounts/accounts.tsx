import { ChevronRight } from 'lucide-react'
import { balances } from '../../../data/queries'
import type { Account, Reconciliation } from '../../../domain/model'
import { holdingKinds, liquidKinds } from '../../../domain/model'
import { dateName, fmt } from '../../../domain/math'
import { Add, AccountIcon, Badge, Empty, Field, Money, Panel, Section } from '../../shared/components/panels'
import { Button } from '../../shared/components/button'
import { accountLabels } from '../../shared/labels'
import { ReadNotice, useRead } from '../../shared/components/reading'
import { CheckRecord } from '../entries/check-record'
import type { ScreenProps } from '../../shared/types'
import { ownAccounts } from '../../shared/arrange'
import { useScreenState } from '../../shared/screen-history'
import { Select } from '../../shared/components/inputs'

function AccountRows({
  navigate,
  open,
  accounts,
  reconcilable,
  actions = true,
}: {
  navigate: ScreenProps['navigate']
  open: ScreenProps['open']
  accounts: Account[]
  reconcilable: Set<string>
  actions?: boolean
}) {
  return (
    <ul className="record-list">
      {accounts.map((a) => (
        <li key={a.id}>
          <span className="squared">
            <AccountIcon account={a.kind} />
          </span>
          <div>
            <strong>{a.name}</strong>
            <small>
              {a.institution ?? accountLabels[a.kind]}
              {a.lastFour ? ' · •• ' + a.lastFour : ''}
            </small>
          </div>
          <Money value={a.balance} className={a.balance < 0 ? 'negative' : ''} />
          {actions && (
            <div className="account-actions">
              <Button tone="text" onClick={() => navigate('activity', { account: a.id })}>
                History
              </Button>
              {!a.archived && reconcilable.has(a.id) && (
                <Button tone="secondary" size="compact" onClick={() => open({ kind: 'reconcile', account: a.id })}>
                  Reconcile
                </Button>
              )}
              <Button
                tone="secondary"
                size="compact"
                onClick={() => open({ kind: 'account', id: a.id })}
                aria-label={'Edit ' + a.name}
              >
                Edit
              </Button>
            </div>
          )}
        </li>
      ))}
    </ul>
  )
}
export function Accounts(p: ScreenProps) {
  const active = p.data.accounts.filter((a) => !a.archived)
  const [auditAccount, setAuditAccount] = useScreenState('audit-account', '')
  const auditRead = useRead(auditAccount || undefined, p.rev, async () => {
    const records = await p.ledger.related<Reconciliation>('reconciliation', 'account', auditAccount)
    return records.toSorted((first, second) => second.day.localeCompare(first.day))
  })
  const b = balances(active)
  // An undone conversion leaves its empty balance account behind, with no plan that names it.
  const reconcilable = new Set(ownAccounts(p.data).flatMap((a) => (a.id.startsWith('emi:') ? [] : a.id)))
  const groups = [
    { title: 'Money you can use', items: active.filter((a) => liquidKinds.includes(a.kind)) },
    { title: 'Credit cards', items: active.filter((a) => a.kind === 'card'), route: 'cards' as const },
    { title: 'Loans', items: active.filter((a) => a.kind === 'loan'), route: 'plans' as const },
    {
      title: 'Savings and property',
      items: active.filter((a) => holdingKinds.includes(a.kind)),
      route: 'holdings' as const,
    },
  ]
  const archivedAccounts = p.data.accounts.filter((account) => account.archived && account.kind !== 'person')
  if (archivedAccounts.length) groups.push({ title: 'Archived accounts', items: archivedAccounts })
  return (
    <>
      <Section
        eyebrow="YOUR BALANCE SHEET"
        title="Accounts."
        description="Bank accounts, wallets, cash and everything else you keep a balance in."
        action={<Add label="New account" click={() => p.open({ kind: 'account' })} />}
      />
      <div className="number-band">
        <div>
          <small>Liquid</small>
          <Money value={b.cash} />
        </div>
        <div>
          <small>Holdings</small>
          <Money value={b.holdings} />
        </div>
        <div>
          <small>Debt balances</small>
          <Money value={b.cards + b.loans} />
        </div>
        <div>
          <small>People, net</small>
          <Money value={b.receivable - b.payable} />
        </div>
      </div>
      <div className="collection">
        {groups.map((g) => (
          <Panel
            key={g.title}
            title={g.title}
            action={
              g.route ? (
                <Button tone="text" onClick={() => p.navigate(g.route)}>
                  Open {g.title.toLowerCase()} <ChevronRight size={14} />
                </Button>
              ) : g.items.length ? (
                <Badge>{g.items.length} accounts</Badge>
              ) : undefined
            }
          >
            {g.items.length ? (
              <AccountRows navigate={p.navigate} open={p.open} accounts={g.items} reconcilable={reconcilable} />
            ) : (
              <Empty
                title={'No ' + g.title.toLowerCase() + ' yet'}
                description="Add the accounts you want to include in your money book."
              />
            )}
          </Panel>
        ))}
      </div>
      <Panel
        className="separate"
        title="Reconciliation history"
        action={
          <Field label="Account">
            <Select value={auditAccount} onChange={(e) => setAuditAccount(e.target.value)}>
              <option value="">Choose account…</option>
              {p.data.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </Field>
        }
      >
        <ReadNotice
          read={auditRead}
          loading="Reading reconciliation history…"
          updating="Updating reconciliation history…"
        />
        {!auditAccount && (
          <p className="muted">Select an account to see recorded checks, including checks with no difference.</p>
        )}
        {auditRead.value &&
          (auditRead.value.length ? (
            <ul className="simple-list" aria-busy={auditRead.updating || undefined}>
              {auditRead.value.map((record) => (
                <CheckRecord
                  key={record.id}
                  ledger={p.ledger}
                  rev={p.rev}
                  inspect={p.inspect}
                  record={record}
                  title={dateName(record.day, true) + ' · Confirmed ' + fmt(record.reported)}
                  detail={record.note}
                  open="Adjustment"
                />
              ))}
            </ul>
          ) : (
            !auditRead.updating && <p className="muted">No recorded checks for this account.</p>
          ))}
      </Panel>
    </>
  )
}
