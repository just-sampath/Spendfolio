import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'

const cwd = fileURLToPath(new URL('../..', import.meta.url))
const sourceLint = new ESLint({ cwd })
// These snippets exercise source layout and syntax, not TypeScript inference.
// The actual source lint command still runs the type-aware rules.
const eslint = new ESLint({
  cwd,
  overrideConfig: {
    languageOptions: { parserOptions: { projectService: false, project: false } },
    rules: {
      '@typescript-eslint/no-floating-promises': 'off',
      '@typescript-eslint/no-misused-promises': 'off',
    },
  },
})

async function lint(filePath: string, code: string) {
  const [result] = await eslint.lintText(code, { filePath })
  assert.ok(result)
  assert.equal(result.fatalErrorCount, 0, JSON.stringify(result.messages))
  return result.messages.map((message) => message.ruleId)
}

function count(rules: (string | null)[], rule: string) {
  return rules.filter((ruleId) => ruleId === rule).length
}

test('code checks reject wrong-layer dependencies and empty catches', async () => {
  const rules = await lint(
    'src/domain/core/math.ts',
    `
    import '../../data/core/repository'
    export * from '../../ui/common'
    type WrongLayer = import('../../data/core/vault').VaultAdapter
    void import('../../ui/overview').catch(() => {})
    try { throw new Error('synthetic') } catch {}
  `,
  )
  assert.equal(count(rules, 'spendfolio/layer-imports'), 4)
  assert.equal(count(rules, 'spendfolio/no-empty-catch'), 2)
  const dataRules = await lint('src/data/core/repository.ts', `export * from '../../ui/common'`)
  assert.equal(count(dataRules, 'spendfolio/layer-imports'), 1)
  const config = await sourceLint.calculateConfigForFile('src/data/core/repository.ts')
  const parserOptions = config?.languageOptions.parserOptions
  assert.ok(parserOptions && typeof parserOptions === 'object' && 'projectService' in parserOptions)
  assert.equal(parserOptions.projectService, true)
  assert.deepEqual(config?.rules?.['@typescript-eslint/no-floating-promises'], [2, { ignoreVoid: false }])
  assert.equal(config?.rules?.['@typescript-eslint/no-misused-promises']?.[0], 2)
})

test('code checks accept documented fallbacks and allowed dependency directions', async () => {
  const rules = await lint(
    'src/data/core/repository.ts',
    `
    import '../../domain/core/math'
    function useShort() {}
    if (true) useShort()
    try { throw new Error('synthetic') } catch {
      // This optional probe has no effect on the ledger.
    }
    async function read() {}
    void read().catch(() => {
      // A separate refresh performs the authoritative read.
    })
  `,
  )
  assert.deepEqual(rules, [])
})

test('hook rules report violations in UI files', async () => {
  const rules = await lint(
    'src/ui/shared/components/panels.tsx',
    `
    import { useEffect, useState } from 'react'
    export function Example({ enabled }: { enabled: boolean }) {
      if (enabled) useState(0)
      return null
    }
    export function Parent() {
      const Child = () => {
        const [value] = useState(0)
        return <span>{value}</span>
      }
      return <Child />
    }
    export function ReadEffect({ expected }: { expected: string }) {
      useEffect(() => { String(expected) }, [])
      return null
    }
  `,
  )
  for (const rule of ['rules-of-hooks', 'static-components', 'exhaustive-deps']) {
    assert.ok(rules.includes('react-hooks/' + rule), JSON.stringify(rules))
  }
})

test('screens stay apart: only entries and statements are shared between features', async () => {
  const count = async (file: string, name: string) =>
    (await lint(file, `export * from '${name}'`)).filter((rule) => rule === 'spendfolio/layer-imports').length
  const accounts = 'src/ui/features/accounts/accounts.tsx',
    cards = 'src/ui/features/cards/cards.tsx'
  assert.equal(await count(accounts, '../reports/reports'), 1)
  assert.equal(await count(accounts, '../../shell/app'), 1)
  assert.equal(await count('src/ui/features/entries/list/entry-list.tsx', '../../statements/import/statement-settings'), 1)
  assert.equal(await count('src/ui/shared/components/chart.ts', '../../features/overview/overview'), 1)
  assert.equal(await count(accounts, '../entries/list/check-record'), 0)
  assert.equal(await count(cards, '../statements/import/statement-import'), 0)
  assert.equal(await count(cards, '../../shared/components/chart'), 0)
  assert.equal(await count('src/ui/shell/app.tsx', '../features/accounts/accounts'), 0)
})

test('drawing belongs outside components and a component has at most 150 lines', async () => {
  const rules = await lint(
    'src/ui/shared/components/panels.tsx',
    `
    export function Example() {
      const Item = () => <span />
      return <>{[1].map(() => <span />)}<Item /></>
    }
    export function Long() {
      ${Array(148).fill('String(1)').join('\n')}
      return <span />
    }
  `,
  )
  assert.equal(count(rules, 'spendfolio/no-inner-drawing'), 1)
  assert.equal(count(rules, 'max-lines-per-function'), 1)
})

test('editor fields cannot bypass the shared names with raw strings', async () => {
  const rules = await lint(
    'src/ui/features/entries/forms/entry/entry-form.tsx',
    `
    import { entryField, refundShareField } from '../../field-contract'
    export function Example() {
      const person = 'person'
      return <><input name="wrong-person" /><textarea name={'wrong-note'} />
        <input name={'refund-' + person} /><input name={entryField.sharePerson} />
        <input name={refundShareField(person)} /></>
    }
  `,
  )
  assert.equal(count(rules, 'spendfolio/form-field-names'), 3)
})

test('a screen draws the shared controls, not the native ones', async () => {
  const code = `
    import { field } from './field-contract'
    export const Good = () => <><Button>Save</Button><Select name={field.card} /><input type="hidden" name={field.id} /></>
    export const Bad = () => <>
      <button>Save</button>
      <input name={field.amount} />
      <input type="checkbox" />
      <select name={field.card} />
      <textarea name={field.note} />
    </>
    export const Named = () => <><Select name="card" /><DecimalInput name={'amount'} /><Tick name="paid" /></>
  `
  const rules = await lint('src/ui/features/cards/cards.tsx', code)
  assert.equal(count(rules, 'spendfolio/shared-controls'), 5)
  assert.equal(count(rules, 'spendfolio/form-field-names'), 3)
  assert.equal(count(await lint('src/ui/shared/components/inputs.tsx', code), 'spendfolio/shared-controls'), 0)
})

test('only a screen takes the whole screen, and it hands on named values', async () => {
  const rules = await lint(
    'src/ui/features/cards/cards.tsx',
    `
    import type { ScreenProps } from '../../shared/core/types'
    export function Cards(p: ScreenProps) {
      const { ledger } = p
      return <Good ledger={ledger} rev={p.rev} day={p.day} />
    }
    function Good({ ledger, rev, day }: Pick<ScreenProps, 'ledger' | 'rev'> & { day: ScreenProps['day'] }) {
      return <span>{String(ledger) + rev + day}</span>
    }
    export function Overview(p: ScreenProps) {
      const { ledger, ...rest } = p
      const all = { ...p }
      return <><Good p={p} /><Good {...p} /><Good {...rest} {...all} ledger={ledger} /></>
    }
    export function Reports({ ledger, ...rest }: ScreenProps) {
      return <Good ledger={ledger} {...rest} />
    }
    function Inner({ p }: { p: ScreenProps }) {
      return <span>{p.day}</span>
    }
    export function Extra(p: ScreenProps & { card: string }) {
      return <Inner p={p} />
    }
    type Most = Omit<ScreenProps, 'demo'>
    export function CardSummary(p: ScreenProps) {
      return <span>{p.day}</span>
    }
    type Everything = Pick<ScreenProps, keyof ScreenProps>
  `,
  )
  assert.equal(count(rules, 'spendfolio/named-props'), 10)
})
