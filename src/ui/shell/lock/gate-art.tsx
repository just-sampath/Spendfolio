import { Database, LockKeyhole, ShieldCheck } from 'lucide-react'
import { Mark } from '../../shared/components/panels'

export function GateArt() {
  return (
    <section className="gate-art" aria-label="Local money book">
      <div className="gate-brand">
        <Mark />
        <span>
          Spendfolio<small>THE PRIVATE MONEY BOOK</small>
        </span>
      </div>
      <div className="gate-statement">
        <p className="eyebrow">
          <span className="paper-index">01</span> YOUR LEDGER, IN YOUR HANDS
        </p>
        <h2>
          A place for
          <br />
          every rupee.
        </h2>
        <p>Spending, card bills and money shared with friends. Your books stay with you.</p>
      </div>
      <ul className="gate-promises">
        <li>
          <LockKeyhole size={17} /> Encrypted on this device
        </li>
        <li>
          <Database size={17} /> Backups you control
        </li>
        <li>
          <ShieldCheck size={17} /> No account or sync
        </li>
      </ul>
    </section>
  )
}
