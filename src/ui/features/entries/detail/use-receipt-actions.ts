import { useRef, useState } from 'react'
import { must, newId } from '../../../../domain/core/math'
import { download } from '../../../shared/device/download'
import { errorText } from '../../../shared/core/errors'
import type { useSave } from '../../../shared/forms/save'
import type { ScreenProps } from '../../../shared/core/types'
import { receiptRemoveCommand } from '../commands/journal'
import { useReceiptPreview } from './use-receipt-preview'

/** Reads a receipt to view or save it, and removes one. */
export function useReceiptActions({
  ledger,
  day,
  entry,
  save,
  setProblem,
  removed,
}: Pick<ScreenProps, 'ledger' | 'day'> &
  Pick<ReturnType<typeof useSave>, 'save' | 'setProblem'> & {
    entry: string
    removed: (attachment: string) => void
  }) {
  const { preview, clearPreview, beginPreview, showPreview } = useReceiptPreview()
  const [remove, setRemove] = useState<string>()
  const removalOperation = useRef<{ id: string; attachment: string; day: string } | undefined>(undefined)
  const receipt = async (id: string, wantPreview: boolean) => {
    setProblem('')
    const request = wantPreview ? beginPreview() : undefined
    try {
      const attachment = await ledger.receipt(id)
      if (request?.signal.aborted) return
      must(attachment, 'No attached receipt could be found.')
      const blob = new Blob([attachment.bytes], { type: attachment.mime })
      if (request && attachment.mime.startsWith('image/')) await showPreview(id, blob, request)
      else download(blob, attachment.name)
    } catch (error) {
      if (!request?.signal.aborted) setProblem(errorText(error))
    }
  }
  async function removeAttachment() {
    if (!remove) return
    const attachment = remove
    await save(
      async () => {
        if (removalOperation.current?.attachment !== attachment)
          removalOperation.current = { id: newId(), attachment, day }
        const operation = removalOperation.current
        await ledger.command(receiptRemoveCommand(operation.id, entry, attachment, operation.day))
      },
      () => {
        removalOperation.current = undefined
        removed(attachment)
        clearPreview()
        setRemove(undefined)
      },
    )
  }
  return { preview, clearPreview, remove, setRemove, receipt, removeAttachment }
}
