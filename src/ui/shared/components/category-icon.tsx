import { createElement } from 'react'
import { categoryIconShapes } from './category-icon-shapes'

export function CategoryIcon({ name, size = 18 }: { name?: string; size?: number }) {
  // Preserve known IDs from existing books; unknown historical IDs keep their
  // stored value and get a neutral glyph until the user explicitly changes them.
  const id = name && Object.hasOwn(categoryIconShapes, name) ? name : 'dot'
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      data-category-glyph={id}
    >
      {categoryIconShapes[id].map(([tag, attrs], i) => createElement(tag, { ...attrs, key: i }))}
    </svg>
  )
}
