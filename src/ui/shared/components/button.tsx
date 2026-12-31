import type { ComponentPropsWithRef } from 'react'

/** A `bare` button is drawn by its own class, such as a row or a tile that opens something. */
type Tone = 'primary' | 'secondary' | 'danger' | 'text' | 'icon' | 'plain' | 'bare'
type Size = 'regular' | 'compact'
export function Button({
  tone = 'secondary',
  size = 'regular',
  className,
  type = 'button',
  ...props
}: ComponentPropsWithRef<'button'> & { tone?: Tone; size?: Size }) {
  const looks: Partial<Record<Tone, string>> = { icon: 'icon-button', text: 'text-button', bare: '' }
  const appearance = looks[tone] ?? 'button ' + tone
  return (
    <button
      {...props}
      type={type}
      className={[appearance, size === 'compact' ? 'small' : '', className].filter(Boolean).join(' ') || undefined}
    />
  )
}
