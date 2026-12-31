import { Database, LockKeyhole, ShieldCheck } from 'lucide-react'
import { Mark } from '../../shared/components/panels'

export function GateArt() {
  return (
    <section className="gate-art" aria-label="Local money book">
      <div className="gate-brand">
        <Mark />
        <span>Spendfolio</span>
      </div>
      <div className="gate-statement">
        <p className="gate-slogan">A place for every rupee.</p>
        <p>Record spending, card bills and shared costs on this device.</p>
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
