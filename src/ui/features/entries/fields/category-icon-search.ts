import catalog from '../../../shared/components/category-icon-catalog.json'

type SourceGroup = [title: string, icons: [id: string, source: string, label: string, keywords: string][]]
const normal = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}₹]+/gu, ' ')
    .trim()
export const iconGroups = (catalog as SourceGroup[]).map(([label, rows]) => ({
  label,
  icons: rows.map(([id, source, name, keywords]) => ({
    id,
    name,
    terms: normal([name, source, id, keywords, label].join(' ')),
  })),
}))
const all = iconGroups.flatMap((g) => g.icons)
export const categoryIconCount = all.length
export const iconName = (id: string) => all.find((x) => x.id === id)?.name ?? 'General'
export function searchIcons(query: string, group: string) {
  const words = normal(query).split(' ').filter(Boolean)
  const groups = group ? iconGroups.filter((g) => g.label === group) : iconGroups
  if (!words.length) return groups
  return groups
    .map((g) => ({ ...g, icons: g.icons.filter((icon) => words.every((term) => icon.terms.includes(term))) }))
    .filter((g) => g.icons.length)
}
