import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)
const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
const requiredVersion = manifest.packageManager.replace(/^bun@/, '')
if (globalThis.Bun?.version !== requiredVersion) {
  console.error(
    'Spendfolio checks require Bun ' + requiredVersion + ' (found ' + (globalThis.Bun?.version ?? 'no Bun runtime') +
      '). Use the pinned version before running these checks.',
  )
  process.exit(1)
}

const commands = {
  format: ['fmt', 'src'],
  'format:check': ['fmt', '--check', 'src'],
  check: ['check'],
  lint: ['lint', 'src', '--max-warnings=0'],
}
const moneyTests = [
  'tests/ledger/ledger.test.ts',
  'tests/ledger/sequences.test.ts',
  'tests/ledger/undo.test.ts',
  'tests/statements/statements.test.ts',
  'tests/cards/card-emi.test.ts',
  'tests/ledger/round2-friend-payments.test.ts',
  'tests/cards/rewards.test.ts',
  'tests/ledger/financial-chronology.test.ts',
  'tests/cards/issuer-offset-chronology.test.ts',
  'tests/forms/form-saves.test.tsx',
  'tests/forms/form-controls.test.tsx',
  'tests/forms/form-draft.test.tsx',
  'tests/forms/balance-draft.test.tsx',
  'tests/forms/purchase-link.test.tsx',
  'tests/forms/description-draft.test.tsx',
  'tests/statements/statement-settlement-proof.test.ts',
  'tests/statements/statement-charge-proof.test.ts',
  'tests/statements/statement-cashback-expectation.test.ts',
  'tests/app/offline.test.ts',
  'tests/forms/statement-posting.test.ts',
  'tests/app/code-checks.test.ts',
]
const [mode, ...args] = process.argv.slice(2)
const extra = args[0] === '--' ? args.slice(1) : args
if (mode !== 'quick' && !Object.hasOwn(commands, mode)) {
  console.error('Choose a Spendfolio check: format, format:check, check, lint or quick.')
  process.exit(1)
}

function run(command) {
  const result = Bun.spawnSync([process.execPath, ...command], {
    cwd: fileURLToPath(root),
    stdin: 'inherit',
    stdout: 'inherit',
    stderr: 'inherit',
  })
  if (!result.success) process.exit(result.exitCode || 1)
}

if (mode === 'quick') {
  run(commands['format:check'])
  run(commands.check)
  run(commands.lint)
  run(['test', '--parallel', '--timeout', '30000', ...(extra.length ? extra : moneyTests)])
} else {
  run([...commands[mode], ...extra])
}
