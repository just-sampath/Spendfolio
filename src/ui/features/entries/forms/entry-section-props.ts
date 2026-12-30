import type { EntryRequest, ScreenProps } from '../../../shared/types'
import type { useEntryController } from './use-entry-controller'

/** All entry layouts use the same draft/command controller; none own a second financial write path. */
export type EntrySectionProps = {
  data: ScreenProps['data']
  req: EntryRequest
  state: ReturnType<typeof useEntryController>
}
