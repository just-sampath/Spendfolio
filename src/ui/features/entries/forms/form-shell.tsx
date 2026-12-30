import { checkEditorSubmission } from '../field-contract'
import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Check, ShieldCheck } from 'lucide-react'
import type { Attachment, Command } from '../../../../domain/model'
import { newId } from '../../../../domain/math'
import { Modal } from '../../../shared/components/dialog'
import type { BeginEditorSave, FormRequest, ScreenProps } from '../../../shared/types'
import { useSave } from '../../../shared/save'

export interface FormProps<Request extends FormRequest = FormRequest> {
  p: Pick<ScreenProps, 'data' | 'ledger' | 'day' | 'month' | 'demo' | 'rev' | 'open' | 'todayForAction'>
  req: Request
  close: () => void
  after: (name: string) => void
  beginSave: BeginEditorSave
  saving: boolean
}
export function useFormBase(p: FormProps['p'], label: string, record?: string) {
  const [operation] = useState(newId),
    [recordId] = useState(() => record ?? newId())
  const [day] = useState(p.demo || p.month >= p.day.slice(0, 7) ? p.day : p.month + '-01')
  return { operation, record: recordId, day, label }
}
type Prepared = Command | { command: Command; attachment?: Attachment }
export function FormShell({
  form,
  title,
  ready,
  action,
  saved,
  command,
  children,
  footer,
}: {
  form: FormProps
  title: string
  ready: boolean
  action: string
  saved: string
  command: (f: FormData) => Prepared | Promise<Prepared>
  children: ReactNode
  footer?: string
}) {
  const { p, req, close, after, beginSave, saving } = form
  const { save, busy, problem } = useSave(beginSave)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!ready) return
    const f = new FormData(event.currentTarget)
    await save(
      async () => {
        checkEditorSubmission(f, req.kind)
        const result = await command(f)
        if ('command' in result) await p.ledger.command(result.command, result.attachment)
        else await p.ledger.command(result)
      },
      () => after(saved),
    )
  }
  return (
    <Modal title={title} close={close} saving={saving}>
      <form
        autoComplete="off"
        className={footer ? 'entry-form' : 'entry-form '}
        onSubmit={submit}
        onInvalidCapture={(e) => {
          let parent = (e.target as HTMLElement).parentElement
          while (parent) {
            if (parent instanceof HTMLDetailsElement) parent.open = true
            parent = parent.parentElement
          }
        }}
      >
        {footer ? (
          <fieldset className="form-grid editor-fields" disabled={saving}>
            {children}
          </fieldset>
        ) : (
          <div className="">
            <fieldset className="form-grid editor-fields" disabled={saving}>
              {children}
            </fieldset>
          </div>
        )}
        <div className="modal-foot form-feedback">
          {problem && (
            <div className="notice error" role="alert">
              {problem}
            </div>
          )}
          <div className="save-actions">
            <p>
              {footer ?? (
                <>
                  <ShieldCheck size={15} /> Stays on this device
                </>
              )}
            </p>
            <button type="button" className="button secondary" disabled={saving || busy} onClick={close}>
              Cancel
            </button>
            <button type="submit" className="button primary" disabled={saving || busy || !ready}>
              {busy ? (
                'Saving…'
              ) : footer ? (
                action
              ) : (
                <>
                  <Check size={17} /> {action}
                </>
              )}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  )
}
