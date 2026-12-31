import { ArrowLeft, LockKeyhole, Menu } from 'lucide-react'
import { Button } from '../../shared/components/button'
import { Mark } from '../../shared/components/panels'
import type { Route, ScreenProps } from '../../shared/core/types'
import { primaryNav } from './screens'

export function Sidebar({
  active,
  demo,
  navigate,
  openMenu,
  lock,
}: {
  active: Route
  demo: boolean
  navigate: ScreenProps['navigate']
  openMenu: () => void
  lock: () => void
}) {
  return (
    <aside className="sidebar">
      <Button tone="bare" className="app-brand" onClick={() => navigate('overview')} aria-label="Spendfolio, Today">
        <Mark />
        <span>
          Spendfolio<small>MONEY BOOK</small>
        </span>
      </Button>
      <nav aria-label="Main navigation" className="desk-nav">
        {primaryNav.map(({ id, name, Icon }) => (
          <Button tone="bare" key={id} onClick={() => navigate(id)} aria-current={active === id ? 'page' : undefined}>
            <Icon size={18} />
            <span>{name}</span>
          </Button>
        ))}
        <Button tone="bare" onClick={openMenu} aria-label="More sections">
          <Menu size={18} />
          <span>All tools</span>
        </Button>
      </nav>
      <div className="side-end">
        <span className="secure-pip" />
        <div>
          <strong>{demo ? 'Sample book' : 'Private vault'}</strong>
          <small>{demo ? 'Synthetic data · not saved' : 'Encrypted on this device'}</small>
        </div>
        <Button tone="icon" aria-label={demo ? 'Exit sample workspace' : 'Lock vault'} onClick={lock}>
          {demo ? <ArrowLeft size={16} /> : <LockKeyhole size={16} />}
        </Button>
      </div>
    </aside>
  )
}
