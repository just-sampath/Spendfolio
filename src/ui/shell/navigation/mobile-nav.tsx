import { Plus } from 'lucide-react'
import { Button } from '../../shared/components/button'
import type { Route, ScreenProps } from '../../shared/core/types'
import { primaryNav } from './screens'

export function MobileNav({
  active,
  navigate,
  open,
}: {
  active: Route
  navigate: ScreenProps['navigate']
  open: ScreenProps['open']
}) {
  return (
    <nav className="mobile-nav" aria-label="Quick navigation">
      {primaryNav.slice(0, 4).map(({ id, name, Icon }) => (
        <Button tone="bare" key={id} aria-current={active === id ? 'page' : undefined} onClick={() => navigate(id)}>
          <Icon size={19} />
          {name}
        </Button>
      ))}
      <Button tone="primary" className="mobile-add" aria-label="New entry" onClick={() => open({ kind: 'entry' })}>
        <Plus size={19} />
        <span>Add</span>
      </Button>
    </nav>
  )
}
