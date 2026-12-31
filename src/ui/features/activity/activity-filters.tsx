import { Search } from 'lucide-react'
import type { Ref } from 'react'
import { Select, TextInput } from '../../shared/components/inputs'
import { Field } from '../../shared/components/panels'
import { entryNames } from '../../shared/core/labels'

type FilterOption = { id: string; name: string }

export function ActivityFilters({
  search,
  searchRef,
  setSearch,
  kind,
  setKind,
  account,
  setAccount,
  accounts,
  category,
  setCategory,
  categories,
}: {
  search: string
  searchRef?: Ref<HTMLInputElement>
  setSearch: (value: string) => void
  kind: string
  setKind: (value: string) => void
  account: string
  setAccount: (value: string) => void
  accounts: FilterOption[]
  category: string
  setCategory: (value: string) => void
  categories: FilterOption[]
}) {
  return (
    <div className="activity-filters">
      <label className="searchbox">
        <Search size={18} aria-hidden="true" />
        <TextInput
          ref={searchRef}
          autoComplete="off"
          aria-label="Search entries"
          placeholder="Search name, note or tag"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      <Field label="Type">
        <Select value={kind} onChange={(event) => setKind(event.target.value)}>
          <option value="">All types</option>
          {Object.entries(entryNames).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Account">
        <Select value={account} onChange={(event) => setAccount(event.target.value)}>
          <option value="">All accounts</option>
          {accounts.map((option) => (
            <option key={option.id} value={option.id}>
              {option.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Category">
        <Select value={category} onChange={(event) => setCategory(event.target.value)}>
          <option value="">All categories</option>
          {categories.map((option) => (
            <option key={option.id} value={option.id}>
              {option.name}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  )
}
