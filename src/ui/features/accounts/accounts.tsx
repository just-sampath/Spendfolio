import { ChevronRight } from 'lucide-react'
import { balances } from '../../../data/core/queries'
import type { Account, Reconciliation } from '../../../domain/core/model'
import { holdingKinds, liquidKinds } from '../../../domain/core/model'
import { dateName, fmt } from '../../../domain/core/math'
import { Add, AccountIcon, Badge, Empty, Field, Money, Panel, Section } from '../../shared/components/panels'
import { Button } from '../../shared/components/button'
import { accountLabels } from '../../shared/core/labels'
import { ReadNotice, useRead } from '../../shared/components/reading'
import { CheckRecord } from '../entries/list/check-record'
import type { ScreenProps } from '../../shared/core/types'
import { ownAccounts } from '../../shared/core/arrange'
import { useScreenState } from '../../shared/core/screen-history'
import { Select } from '../../shared/components/inputs'

function AccountRows({
  navigate,
  open,
  accounts,
  reconcilable,
}: {
  navigate: ScreenProps['navigate']
  open: ScreenProps['open']
  accounts: Account[]
  reconcilable: Set<string>
}) {
  return (
    <ul className="record-list aligned-list">
      {accounts.map((account) => (
        <li key={account.id}>
          <Button
            tone="bare"
            className="aligned-name account-name"
            aria-label={'View entries for ' + account.name}
            onClick={() => navigate('activity', { account: account.id })}
          >
            <span className="squared" aria-hidden="true">
              <AccountIcon account={account.kind} />
            </span>
            <span>
              <strong>{account.name}</strong>
              <small>
                {account.institution ?? accountLabels[account.kind]}
                {account.lastFour ? ' (ending in ' + account.lastFour + ')' : ''}
              </small>
            </span>
          </Button>
          <Money
            value={account.balance}
            className={account.balance < 0 ? 'aligned-amount negative' : 'aligned-amount'}
          />
          <div className="aligned-actions">
            {!account.archived && reconcilable.has(account.id) && (
              <Button
                tone="text"
                onClick={() => open({ kind: 'reconcile', account: account.id })}
                aria-label={'Reconcile ' + account.name}
              >
                Reconcile
              </Button>
            )}
            <Button
              tone="text"
              onClick={() => open({ kind: 'account', id: account.id })}
              aria-label={'Edit ' + account.name}
            >
              Edit
            </Button>
          </div>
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
  const reconcilable = new Set(ownAccounts(p.data).map((account) => account.id))
  const groups = [
    { title: 'Bank, cash and wallets', items: active.filter((a) => liquidKinds.includes(a.kind)) },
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
        title="Accounts."
        action={<Add label="New account" click={() => p.open({ kind: 'account' })} />}
      />
      <div className="number-band">
        <div>
          <small>Bank, cash and wallets</small>
          <Money value={b.cash} />
        </div>
        <div>
          <small>Holdings</small>
          <Money value={b.holdings} />
        </div>
        <div>
          <small>Cards and loans</small>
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
            className="aligned-panel"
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
                  title={'Confirmed ' + fmt(record.reported) + ' on ' + dateName(record.day, true)}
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
