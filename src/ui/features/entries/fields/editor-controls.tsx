import type { EntryMode } from '../../../shared/core/types'
import type { EntryField } from '../field-contract'
import { useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { CalendarDays, ChevronDown, Clock3, Layers3, Palette, Search } from 'lucide-react'
import { localTime } from '../../../../domain/core/math'
import { CategoryIcon } from '../../../shared/components/category-icon'
import { categoryIconCount, iconGroups, iconName, searchIcons } from './category-icon-search'
import { Button } from '../../../shared/components/button'
import { useConstraintFeedback } from '../../../shared/components/inline-validation'
import { DateInput, Select, TextInput, TimeInput } from '../../../shared/components/inputs'

const colors = [
  ['Honey', '#ffc94a'],
  ['Sage', '#79af97'],
  ['Glacier', '#a9d3ff'],
  ['Lilac', '#dbc9e8'],
  ['Terracotta', '#e6a293'],
  ['Slate', '#91a9bc'],
] as const

/** A short in-app palette for common choices, with the browser color input left
 * available for anyone who wants an exact color. Only that input is submitted. */
export function TintPicker({
  label,
  name,
  initial,
  compact = false,
}: {
  label: string
  name: EntryField
  initial: string
  compact?: boolean
}) {
  const [tint, setTint] = useState(initial.toLowerCase())
  const display = colors.find(([, value]) => value === tint)?.[0] ?? tint.toUpperCase()
  return (
    <details className={'editor-disclosure tint-picker ' + (compact ? 'compact' : '')}>
      <summary aria-label={label}>
        <span className="tint-preview" style={{ background: tint }} aria-hidden="true" />
        <span>
          {compact ? 'Colour' : label}
          <small>{display}</small>
        </span>
        <ChevronDown size={15} aria-hidden="true" />
      </summary>
      <div className="editor-options">
        <div className="swatches" role="group" aria-label={label + ' presets'}>
          {colors.map(([description, value]) => (
            <Button
              key={value}
              tone="bare"
              className="swatch"
              aria-label={description}
              title={description}
              aria-pressed={tint === value}
              onClick={() => setTint(value)}
            >
              <span style={{ background: value }} aria-hidden="true" />
            </Button>
          ))}
        </div>
        <label className="custom-tint">
          <Palette size={16} aria-hidden="true" /> Custom colour
          <input name={name} type="color" value={tint} onChange={(e) => setTint(e.target.value)} />
        </label>
      </div>
    </details>
  )
}

export function IconPicker({ name, initial, label }: { name: EntryField; initial: string; label: string }) {
  const [icon, setIcon] = useState(initial),
    [open, setOpen] = useState(false)
  const [query, setQuery] = useState(''),
    [group, setGroup] = useState(''),
    [active, setActive] = useState(initial)
  const menu = useRef<HTMLDetailsElement>(null),
    summary = useRef<HTMLElement>(null),
    icons = useRef<HTMLDivElement>(null)
  const id = useId()
  const results = open ? searchIcons(query, group) : [],
    visible = results.flatMap((g) => g.icons)
  const tabbable = visible.find((x) => x.id === active)?.id ?? visible.find((x) => x.id === icon)?.id ?? visible[0]?.id
  function moveIcon(e: KeyboardEvent<HTMLDivElement>) {
    const current = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-icon-choice]')
    if (
      !current ||
      !icons.current ||
      !['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)
    )
      return
    e.preventDefault()
    const buttons = [...icons.current.querySelectorAll<HTMLButtonElement>('button[data-icon-choice]')]
    const at = buttons.indexOf(current)
    let next: HTMLButtonElement | undefined
    if (e.key === 'Home') next = buttons[0]
    else if (e.key === 'End') next = buttons.at(-1)
    else if (e.key === 'ArrowRight') next = buttons[at + 1]
    else if (e.key === 'ArrowLeft') next = buttons[at - 1]
    else {
      // Responsive grids have different column counts. Pick the nearest row
      // in this direction, then the nearest column, including across groups.
      const here = current.getBoundingClientRect(),
        down = e.key === 'ArrowDown'
      const row = buttons
        .map((button) => ({ button, rect: button.getBoundingClientRect() }))
        .filter(({ rect }) => (down ? rect.top > here.top + 1 : rect.top < here.top - 1))
        .sort(
          (a, b) =>
            Math.abs(a.rect.top - here.top) - Math.abs(b.rect.top - here.top) ||
            Math.abs(a.rect.left - here.left) - Math.abs(b.rect.left - here.left),
        )
      next = row[0]?.button
    }
    if (next) {
      next.focus({ preventScroll: true })
      next.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }
  return (
    <details
      className="editor-disclosure icon-picker"
      name="category-icon-picker"
      ref={menu}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && menu.current?.open) {
          e.preventDefault()
          e.stopPropagation()
          menu.current.open = false
          summary.current?.focus()
        }
      }}
    >
      <summary aria-label={label} aria-describedby={id + '-selected'} ref={summary}>
        <span className="entry-icon">
          <CategoryIcon name={icon} />
        </span>
        <span>
          Icon<small id={id + '-selected'}>{iconName(icon)}</small>
        </span>
        <ChevronDown size={15} aria-hidden="true" />
      </summary>
      <input type="hidden" name={name} value={icon} />
      {open && (
        <div className="editor-options icon-library" data-draft-ui>
          <div className="icon-library-tools">
            <label className="icon-search" htmlFor={id + '-search'}>
              <span>Search category icons</span>
              <span className="icon-search-control">
                <Search size={17} aria-hidden="true" />
                <TextInput
                  id={id + '-search'}
                  type="search"
                  value={query}
                  maxLength={80}
                  placeholder="Try UPI, chai or travel"
                  autoComplete="off"
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.preventDefault()
                  }}
                />
              </span>
            </label>
            <label className="icon-group" htmlFor={id + '-group'}>
              <span>Icon group</span>
              <Select id={id + '-group'} value={group} onChange={(e) => setGroup(e.target.value)}>
                <option value="">All groups</option>
                {iconGroups.map((g) => (
                  <option key={g.label}>{g.label}</option>
                ))}
              </Select>
            </label>
          </div>
          <div className="icon-library-meta">
            <p role="status">
              {visible.length === categoryIconCount
                ? categoryIconCount + ' icons'
                : visible.length + ' of ' + categoryIconCount + ' icons'}
            </p>
            {(query || group) && (
              <Button
                tone="text"
                onClick={() => {
                  setQuery('')
                  setGroup('')
                  document.getElementById(id + '-search')?.focus()
                }}
              >
                Reset filters
              </Button>
            )}
          </div>
          <div
            className="icon-library-results"
            ref={icons}
            role="group"
            aria-label={label + ' choices'}
            onKeyDown={moveIcon}
          >
            {results.length ? (
              results.map((g) => (
                <div key={g.label} className="icon-library-group" role="group" aria-label={g.label}>
                  <p className="inline-caption">{g.label}</p>
                  <div className="category-icons">
                    {g.icons.map(({ id, name }) => (
                      <Button
                        tone="bare"
                        key={id}
                        data-icon-choice={id}
                        tabIndex={tabbable === id ? 0 : -1}
                        aria-pressed={icon === id}
                        onFocus={() => setActive(id)}
                        onClick={() => setIcon(id)}
                      >
                        <CategoryIcon name={id} />
                        {name}
                      </Button>
                    ))}
                  </div>
                </div>
              ))
            ) : (
              <p className="icon-library-empty">No icons match. Try a different search or choose another group.</p>
            )}
          </div>
        </div>
      )}
    </details>
  )
}

export function EntryTypeMenu({
  types,
  selected,
  pick,
}: {
  types: Record<EntryMode, string>
  selected: EntryMode
  pick: (id: EntryMode) => void
}) {
  const menu = useRef<HTMLDetailsElement>(null)
  const summary = useRef<HTMLElement>(null)
  const groups = [
    ['Cards & credits', ['card-payment', 'refund', 'cashback']],
    ['Shared money', ['lend', 'borrow', 'settle-in', 'settle-out']],
    ['Balances & assets', ['adjustment', 'loan-draw', 'valuation']],
  ] as const
  const dismiss = () => {
    if (menu.current) menu.current.open = false
    summary.current?.focus()
  }
  const other = groups.some(([, ids]) => ids.some((id) => id === selected))
  return (
    <details
      className="editor-disclosure entry-type-menu"
      ref={menu}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && menu.current?.open) {
          e.preventDefault()
          e.stopPropagation()
          dismiss()
        }
      }}
    >
      <summary ref={summary}>
        <Layers3 size={17} aria-hidden="true" />
        <span>More entry types{other && <small>{types[selected]}</small>}</span>
        <ChevronDown size={15} aria-hidden="true" />
      </summary>
      <div className="editor-options entry-type-options">
        {groups.map(([label, ids]) => (
          <fieldset key={label}>
            <legend>{label}</legend>
            {ids.map((id) => (
              <Button
                tone="bare"
                key={id}
                aria-pressed={selected === id}
                onClick={() => {
                  pick(id)
                  dismiss()
                }}
              >
                {types[id]}
              </Button>
            ))}
          </fieldset>
        ))}
      </div>
    </details>
  )
}

/** In-app shortcuts for common values, with a native field for exact editing,
 * calendar navigation, validation and the user's usual keyboard and input. */
export function EntryWhen({
  label,
  name,
  type,
  initial,
  required,
  hint,
  max,
  onToday,
  onValue,
}: {
  label: string
  name: EntryField
  type: 'date' | 'time'
  initial: string
  required: boolean
  hint?: string
  max?: string
  onToday?: () => string
  onValue?: (s: string) => void
}) {
  const id = useId(),
    ref = useRef<HTMLInputElement>(null)
  const Icon = type === 'date' ? CalendarDays : Clock3
  const Control = type === 'date' ? DateInput : TimeInput
  const describedBy = hint ? id + '-hint' : undefined
  const { attrs, events, feedback } = useConstraintFeedback({ 'aria-describedby': describedBy, required })
  function choose(value: string, updateMax = false) {
    const input = ref.current
    if (!input) return
    // Keep native validation in sync even before the calendar state re-renders.
    if (updateMax) input.max = value
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  return (
    <div className="field temporal-field" {...events}>
      <div className="temporal-heading">
        <label htmlFor={id}>
          <Icon size={16} aria-hidden="true" />
          {label}
        </label>
        {type === 'time' ? (
          <Button tone="bare" className="temporal-shortcut" onClick={() => choose(localTime())}>
            Now
          </Button>
        ) : (
          onToday && (
            <Button tone="bare" className="temporal-shortcut" onClick={() => choose(onToday(), true)}>
              Today
            </Button>
          )
        )}
      </div>
      <Control
        ref={ref}
        id={id}
        name={name}
        defaultValue={initial}
        max={max}
        required={required}
        aria-describedby={describedBy}
        {...attrs}
        onInput={(e) => onValue?.(e.currentTarget.value)}
      />
      {feedback}
      {hint && <small id={id + '-hint'}>{hint}</small>}
    </div>
  )
}
