import type { ComponentPropsWithRef } from 'react'

type Tone = 'primary' | 'secondary' | 'danger' | 'text' | 'icon' | 'plain'
type Size = 'regular' | 'compact'
export function Button({
  tone = 'secondary',
  size = 'regular',
  className,
  type = 'button',
  ...props
}: ComponentPropsWithRef<'button'> & { tone?: Tone; size?: Size }) {
  const appearance = tone === 'icon' ? 'icon-button' : tone === 'text' ? 'text-button' : 'button ' + tone
  return (
    <button
      {...props}
      type={type}
      className={[appearance, size === 'compact' ? 'small' : '', className].filter(Boolean).join(' ')}
    />
  )
}
