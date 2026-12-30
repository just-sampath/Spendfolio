import assert from 'node:assert/strict'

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
type Control = { name: string; value: FieldValue; choices?: string[] }

/**
 * The SSR form contract check uses the names, defaults and choices emitted by
 * the production components, not a hand-built FormData fixture. It covers
 * named inputs, textareas, and single-select controls. Browser tests cover
 * events, native focus, DOM constraint validation, and asynchronously loaded
 * choices. Null represents an unchecked/omitted control.
 */
export function renderedForm(html: string, filled: FilledFields = {}) {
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
        if (
          !name ||
          disabledFieldsets ||
          element.hasAttribute('disabled') ||
          /^(submit|button|reset|image)$/.test(type)
        )
          return
        const checkable = type === 'checkbox' || type === 'radio'
        const value = decoded(element.getAttribute('value') ?? (checkable ? 'on' : ''))
        controls.push({
          name,
          value: type === 'file' || (checkable && !element.hasAttribute('checked')) ? null : value,
        })
      },
    })
    .on('form textarea[name]', {
      element(element) {
        const name = decoded(element.getAttribute('name') ?? '')
        if (!name || disabledFieldsets || element.hasAttribute('disabled')) return
        textarea = { name, value: '' }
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
        if (!name || disabledFieldsets || element.hasAttribute('disabled')) return
        assert.equal(element.hasAttribute('multiple'), false, 'Extend the fixture for a multiple select.')
        select = { name, value: null, choices: [] }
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
  const data = new FormData()
  for (const control of controls) {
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
    if (value !== null) data.append(control.name, value as string | Blob)
  }
  for (const [name, override] of Object.entries(filled)) {
    assert.equal(counts.get(name), Array.isArray(override) ? override.length : 1, 'Rendered control count for ' + name)
  }
  return data
}
