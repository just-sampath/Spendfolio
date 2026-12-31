import { LockKeyhole } from 'lucide-react'
import { Button } from '../../shared/components/button'
import { Modal } from '../../shared/components/dialog'
import type { ScreenProps } from '../../shared/core/types'
import { menuGroups } from './screens'

export function MoreMenu({
  demo,
  close,
  navigate,
  lock,
}: {
  demo: boolean
  close: () => void
  navigate: ScreenProps['navigate']
  lock: () => void
}) {
  return (
    <Modal close={close} title="All tools" className="more-modal">
      <div className="more-list">
        {menuGroups.map(({ name, items }) => (
          <section key={name}>
            <h3>{name}</h3>
            {items.map(({ id, name, Icon }) => (
              <Button key={id} onClick={() => navigate(id)}>
                <Icon size={17} />
                {name}
              </Button>
            ))}
          </section>
        ))}
        <Button onClick={lock}>
          <LockKeyhole size={17} />
          {demo ? 'Exit sample' : 'Lock vault'}
        </Button>
      </div>
    </Modal>
  )
}
