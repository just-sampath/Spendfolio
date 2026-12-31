import { ChevronDown, CreditCard, PiggyBank, Users, Wallet } from 'lucide-react'
import { balances } from '../../../data/core/queries'
import { sum } from '../../../domain/core/math'
import { LedgerSum, Money } from '../../shared/components/panels'
import type { ScreenProps } from '../../shared/core/types'

export function BalanceHero({
  accounts,
  reserves,
}: {
  accounts: ScreenProps['data']['accounts']
  reserves: ScreenProps['data']['reserves']
}) {
  const b = balances(accounts)
  const held = sum(reserves.map((r) => r.amount))
  return (
    <section className="today-balance feature-balance" aria-label="Live balance summary">
      <div className="balance-highlight">
        <div>
          <p className="hero-label">Available after reserves</p>
          <Money value={b.cash - held} className="net" large />
        </div>
        <span className="balance-stamp">
          <Wallet size={15} /> Liquid
        </span>
      </div>
      <p className="balance-qualification">Before upcoming bills and payments.</p>
      <details className="balance-details">
        <summary>
          Balance breakdown{' '}
          <span className="balance-chevron">
            <ChevronDown size={17} />
          </span>
        </summary>
        <LedgerSum
          label="Available to use"
          lines={[
            { label: 'Bank, cash and wallets', value: b.cash },
            { label: 'Set aside', value: held, operator: '−' },
            { label: 'Available', value: b.cash - held, operator: '=' },
          ]}
        />
        <dl className="hero-foot">
          <div>
            <dt>
              <CreditCard size={14} /> Card payable
            </dt>
            <dd>
              <Money value={sum(accounts.filter((a) => a.kind === 'card').map((a) => Math.max(0, -a.balance)))} />
            </dd>
          </div>
          <div>
            <dt>
              <CreditCard size={14} /> Loan principal
            </dt>
            <dd>
              <Money value={sum(accounts.filter((a) => a.kind === 'loan').map((a) => Math.max(0, -a.balance)))} />
            </dd>
          </div>
          <div>
            <dt>
              <Users size={14} /> Friends owe you
            </dt>
            <dd>
              <Money value={b.receivable} />
            </dd>
          </div>
          <div>
            <dt>
              <Users size={14} /> You owe friends
            </dt>
            <dd>
              <Money value={b.payable} />
            </dd>
          </div>
          <div>
            <dt>
              <PiggyBank size={14} /> Holdings
            </dt>
            <dd>
              <Money value={b.holdings} />
            </dd>
          </div>
          <div>
            <dt>
              <Wallet size={14} /> Net worth
            </dt>
            <dd>
              <Money value={b.net} />
            </dd>
          </div>
        </dl>
      </details>
    </section>
  )
}
