import { Button } from '../../../shared/components/button'
import { checkEditorSubmission } from '../field-contract'
import type { FormEvent, ReactNode } from 'react'
import { Check } from 'lucide-react'
import type { Attachment, Command } from '../../../../domain/core/model'
import { Modal } from '../../../shared/components/dialog'
import type { BeginEditorSave, FormRequest, ScreenProps } from '../../../shared/core/types'
import { formWords } from './form-words'
import { useSave } from '../../../shared/forms/save'
import { submittedForm } from '../../../shared/forms/form-data'
import type { SubmittedForm } from '../../../shared/forms/form-data'

export interface FormProps<Request extends FormRequest = FormRequest> {
  p: Pick<ScreenProps, 'data' | 'ledger' | 'day' | 'month' | 'demo' | 'rev' | 'open' | 'todayForAction'>
  req: Request
  close: () => void
  after: (name: string) => void
  beginSave: BeginEditorSave
  saving: boolean
}
export { useFormBase } from './use-form-base'
type Prepared = Command | { command: Command; attachment?: Attachment }
export function FormShell({
  form,
  ready,
  command,
  children,
}: {
  form: FormProps<Exclude<FormRequest, { kind: 'entry' }>>
  ready: boolean
  command: (f: SubmittedForm) => Prepared | Promise<Prepared>
  children: ReactNode
}) {
  const { p, req, close, after, beginSave, saving } = form
  const { save, busy, problem } = useSave(beginSave)
  const words = formWords(req, p.data.accounts)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!ready) return
    const f = submittedForm(event.currentTarget)
    await save(
      async () => {
        checkEditorSubmission(f, req.kind)
        const result = await command(f)
        if ('command' in result) await p.ledger.command(result.command, result.attachment)
        else await p.ledger.command(result)
      },
      () => after(words.saved),
    )
  }
  return (
    <Modal title={words.title} close={close} saving={saving}>
      <form
        autoComplete="off"
        className="entry-form"
        onSubmit={submit}
        onInvalidCapture={(e) => {
          let parent = (e.target as HTMLElement).parentElement
          while (parent) {
            if (parent instanceof HTMLDetailsElement) parent.open = true
            parent = parent.parentElement
          }
        }}
      >
        <fieldset className="form-grid editor-fields" disabled={saving}>
          {children}
        </fieldset>
        <div className="modal-foot form-feedback">
          {problem && (
            <div className="notice error" role="alert">
              {problem}
            </div>
          )}
          <div className="save-actions">
            <Button tone="secondary" disabled={saving || busy} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" tone="primary" disabled={saving || busy || !ready}>
              {busy ? (
                'Saving…'
              ) : (
                <>
                  <Check size={17} /> {words.action}
                </>
              )}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  )
}
