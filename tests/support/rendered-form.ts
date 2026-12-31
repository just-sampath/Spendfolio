import assert from 'node:assert/strict'
import type { SubmittedForm } from '../../src/ui/shared/forms/form-data'

type HtmlElement = {
  getAttribute(name: string): string | null
  hasAttribute(name: string): boolean
  onEndTag(handler: () => void): void
}
type HtmlHandlers = { element?(element: HtmlElement): void; text?(chunk: { text: string }): void }
interface HtmlRewriter {
  on(selector: string, handlers: HtmlHandlers): HtmlRewriter
  transform(html: string): string
}

const entities: Record<string, string> = { amp: '&', quot: '"', lt: '<', gt: '>', '#x27': "'" }
const decoded = (text: string) => text.replace(/&(amp|quot|lt|gt|#x27);/g, (_, entity: string) => entities[entity])

type FieldValue = string | File | null
export type FilledFields = Record<string, FieldValue | readonly FieldValue[]>
type Control = { name: string; value: FieldValue; disabled: boolean; choices?: string[] }
/** One drawn control and what it sends. Null is a control that sends nothing. */
export type DrawnControl = readonly [name: string, value: FieldValue]

/** A submission of these controls, as `submittedForm` would read them. */
export const submittedControls = (controls: readonly DrawnControl[]): SubmittedForm => {
  const data = new FormData()
  for (const [name, value] of controls) if (value !== null) data.append(name, value as string | Blob)
  return { data, drawn: drawnNames(controls.map(([name]) => name)) }
}

/** How many controls there are under each name, on top of those a form already drew. */
export function drawnNames(names: Iterable<string>, before: Iterable<readonly [string, number]> = []) {
  const drawn = new Map(before)
  for (const name of names) drawn.set(name, (drawn.get(name) ?? 0) + 1)
  return drawn
}

/**
 * The SSR form contract check uses the names, defaults and choices emitted by
 * the production components, not a hand-built FormData fixture. It covers
 * named inputs, textareas, and single-select controls. It does not cover
 * events, native focus, DOM constraint validation, or asynchronously loaded
 * choices. Null represents an unchecked/omitted control, which is still drawn.
 */
export const renderedForm = (html: string, filled: FilledFields = {}) =>
  submittedControls(renderedControls(html, filled))

/** Every named control in the markup, in order. */
export function renderedControls(html: string, filled: FilledFields = {}): DrawnControl[] {
  const Rewriter = (globalThis as unknown as { HTMLRewriter: new () => HtmlRewriter }).HTMLRewriter
  const controls: Control[] = []
  let textarea: Control | undefined
  let select: Control | undefined
  let selected = false
  let disabledFieldsets = 0
  new Rewriter()
    .on('form fieldset[disabled]', {
      element(element) {
        disabledFieldsets++
        element.onEndTag(() => disabledFieldsets--)
      },
    })
    .on('form input[name]', {
      element(element) {
        const name = decoded(element.getAttribute('name') ?? '')
        const type = element.getAttribute('type') ?? 'text'
        if (!name || /^(submit|button|reset|image)$/.test(type)) return
        const checkable = type === 'checkbox' || type === 'radio'
        const value = decoded(element.getAttribute('value') ?? (checkable ? 'on' : ''))
        const disabled = disabledFieldsets > 0 || element.hasAttribute('disabled')
        controls.push({
          name,
          value: disabled || type === 'file' || (checkable && !element.hasAttribute('checked')) ? null : value,
          disabled,
        })
      },
    })
    .on('form textarea[name]', {
      element(element) {
        const name = decoded(element.getAttribute('name') ?? '')
        if (!name) return
        textarea = { name, value: '', disabled: disabledFieldsets > 0 || element.hasAttribute('disabled') }
        controls.push(textarea)
        element.onEndTag(() => {
          if (textarea) textarea.value = decoded(String(textarea.value))
          textarea = undefined
        })
      },
      text(chunk) {
        if (textarea) textarea.value = String(textarea.value) + chunk.text
      },
    })
    .on('form select[name]', {
      element(element) {
        const name = decoded(element.getAttribute('name') ?? '')
        if (!name) return
        assert.equal(element.hasAttribute('multiple'), false, 'Extend the fixture for a multiple select.')
        const disabled = disabledFieldsets > 0 || element.hasAttribute('disabled')
        select = { name, value: null, disabled, choices: [] }
        selected = false
        controls.push(select)
        element.onEndTag(() => {
          select = undefined
        })
      },
    })
    .on('form select[name] option', {
      element(element) {
        if (!select || element.hasAttribute('disabled')) return
        const raw = element.getAttribute('value')
        assert.notEqual(raw, null, 'Named select options must have explicit values in this harness.')
        const value = decoded(raw!)
        select.choices!.push(value)
        if (element.hasAttribute('selected')) {
          select.value = value
          selected = true
        } else if (!selected && select.value === null) select.value = value
      },
    })
    .transform(html)

  const counts = new Map<string, number>()
  const drawn: DrawnControl[] = []
  for (const control of controls) {
    // A form submission leaves these out, and `submittedForm` does too.
    if (control.disabled) continue
    const position = counts.get(control.name) ?? 0
    counts.set(control.name, position + 1)
    const override = Object.hasOwn(filled, control.name) ? filled[control.name] : undefined
    const value = Array.isArray(override)
      ? override[position]
      : override === undefined
        ? control.value
        : (override as FieldValue)
    assert.notEqual(value, undefined, 'No fixture value for ' + control.name + ' #' + (position + 1))
    if (typeof value === 'string' && control.choices) {
      assert.ok(control.choices.includes(value), 'Choice ' + value + ' not rendered for ' + control.name)
    }
    drawn.push([control.name, value as FieldValue])
  }
  for (const [name, override] of Object.entries(filled)) {
    assert.equal(counts.get(name), Array.isArray(override) ? override.length : 1, 'Rendered control count for ' + name)
  }
  return drawn
}
