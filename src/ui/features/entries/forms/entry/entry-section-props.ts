import type { useEntryController } from './use-entry-controller'

/** All entry layouts use the same draft/command controller; none own a second financial write path.
 * Each section names the parts of it that it reads. */
export type EntryState = ReturnType<typeof useEntryController>
