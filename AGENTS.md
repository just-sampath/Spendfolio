# Spendfolio

A private money book for India that runs only in the browser: React 19, TypeScript, Vite, and encrypted records in IndexedDB. There is no server. It is still in development and has no users.

## Ground rules

- Make the smallest change that does the task. Mention other problems in the PR, don't fix them.
- As of December 2026 nobody has data in this app, so don't add migrations, fallbacks or support for older formats. Remove the old-format code in `src/data` only when that is the task.
- Keep everything on the device: no requests to other sites, analytics, error reporting or amounts in the console.
- Use made-up data in tests, logs, screenshots and PRs. Never real statements, receipts, passwords or vault files.
- Ask before you add a dependency.

## Commands

Bun 1.5.0 and Node 22.13 or newer. The pinned Bun version in `package.json` is checked before lint, types or formatting run. Bun 1.4.5 could report success without checking anything. Install packages with Bun, not npm.

```sh
bun install --frozen-lockfile
bun run dev                    # http://localhost:5173, then "Explore with sample data"
bun test tests/ledger/undo.test.ts    # one test file
bun run format                 # formats src, except CSS
bun run check                  # types
bun run lint
bun run verify:quick           # format, types, lint and selected money tests
bun run test                   # all fast tests
bun run build
```

- Don't run a bare `bun test` across the whole repo: tests that use the browser database shim need separate processes. `bun run verify:quick tests/ledger/undo.test.ts` checks a named test file instead of the default money selection. It does not replace the final full run.
- Vite builds the app, because Bun's own bundler leaves out the background workers.

## How much to check

1. **While you work:** only the test files for the code you touch.
2. **Before a commit:** format, check and lint. Together they take a few seconds.
3. **Once, when the work is finished:** `bun run test`, about ten seconds. Add `bun run build` if you changed dependencies, workers, `scripts/`, `public/` or `index.html`.

A change to documents only needs none of this.

GitHub runs these checks and the build on every PR. There are no browser tests, so look at a changed screen yourself. No benchmark, new screenshots or extra review rounds unless the task asks for them.

A new or changed money rule needs a test. Layout and wording don't. If the task changes behaviour on purpose, update its tests, but never loosen a money test to make it pass.

## Where code goes

- `src/domain`: money rules, without React, browser storage or styles. `core` has the arithmetic and the types that nearly every file uses. The rest go by subject: `ledger` (one file for each family of commands), `statements`, `cards` and `planning`.
- `src/data`: `core` has the vault and what reads and saves it. The rest go by subject: `integrity` (the checks on a restored book), `statements` (with the PDF reader), `cards`, `reports` and `demo`.
- Put a new file in the folder of its subject. It goes in `core` only when nearly everything uses it.
- `src/ui/features/<area>`: the screens, each area with its own styles. Forms go in `entries/forms`, under their subject. The function that turns a form into a command goes in the area's `commands` folder.
- `src/ui/shared`: only what two or more areas use. `core` has the types, labels and errors, `forms` reads and saves a form, `device` deals with the browser and the phone, and `components` has what is drawn.
- `src/ui/shell`: the frame. `navigation`, `lock` (unlocking and locking) and `workspace` (what the open book needs), put together by `app.tsx`.
- `tests`: one folder for each subject, like the code, with `forms` for what a form saves and `app` for everything around it. `support` and `fixtures` are shared.

A feature may use `shared`, `entries` and `statements`, and no other feature. Lint checks this for relative imports only, so don't add an alias such as `@/`.

To add a screen, form, command or kind of record, start with its type: `Route` or `FormRequest` in `src/ui/shared/core/types.ts`, `Command` or `Document` in `src/domain/core/model.ts`. `bun run check` then names the files that must handle it. Keep every list of kinds typed like this, and name the ids that a form needs.

## Money

- Amounts are whole paise. Use `parseMoney`, `sum` and `fmt` from `src/domain/core/math.ts`, and always show the paise.
- Every write from a screen goes through `Ledger.command` in `src/data/core/repository.ts`.
- An entry's amounts are never edited. Correcting or deleting it adds an entry that cancels it.
- A money rule is a named function in `src/domain`, and the screen only shows its result. Fix a wrong figure there, then follow it through saving, totals, delete and restore.

## React

- Use component state, native form fields read on submit, and plain CSS. There is no router, store, or query, form or style library.
- Read with `useRead` and `ReadNotice` (`src/ui/shared/components/reading.tsx`). Save with `useSave` (`src/ui/shared/forms/save.ts`) or `FormShell`. Don't write loading, busy or error flags by hand.
- A figure is read, still being read, or failed. Never show a missing one as zero, or one under another account, month, card or plan.
- Draw every control with `src/ui/shared/components/button.tsx` and `inputs.tsx`. Lint refuses a native one anywhere else.
- Use the feature's typed field contract for a form's controls, draft and command parser. Do not invent a literal `name` in JSX. Read the form with `submittedForm` and `asks` (`src/ui/shared/forms/form-data.ts`), which stop the save when a control that should be there is missing. If a control is drawn only sometimes, pass `asks` the same condition. Add or update a save test when changing a control; confirm the saved ledger record, not just the submitted field. Reject incomplete repeated rows, and preserve the difference between a blank field and zero.
- For repeated amounts, bind the submitted columns to the rendered row count or exact row IDs. Test a whole missing row, not just one missing cell. A blank amount can be an intentional zero; an absent required control cannot.
- Handle every failed read, or write down why it is safe to ignore. If a save worked and the refresh failed, say both.
- Ask for today's date when the user acts (`todayForAction`), not when the screen was drawn. The sample book keeps its own date.
- Read shared data once per action, never inside a loop.
- One screen, form or dialog per file. No component, or function that draws, inside another. Lint allows 150 lines for each.
- A component takes only the props it uses. Only the screen itself takes `ScreenProps`, by its name in `eslint.config.mjs`, and lint refuses passing them all on.
- Share a piece on its second use, and add a folder when something goes in it, not in advance.
- Use full names: `account`, not `a`. Don't rename code you aren't changing.
- Later style files override earlier ones, in the order of `src/main.tsx`. Search them all for a class before you change it.

`eslint-suppressions.json` lists only functions over 150 lines that do one job. Don't add to it. Split a function when it does several jobs, not to get under the limit.

## Git and pull requests

- One branch and one PR for each task. Name the branch `feat/<topic>` or `fix/<topic>`, without a tool name or a random ending.
- A commit moves code, changes what it does, or formats it. Never two of these at once.
- Push your branch after each finished step. Never push to `main`, merge or deploy: `main` goes live at once.
- No co-author or other attribution lines. Don't mention AI or coding assistants in commits, branches, PRs or the app.
- Keep the PR text short: what changed, why, what you checked and what you couldn't.
- Reproduce a problem from a review before you change code for it. Add newly discovered failure classes to the [regression ledger](docs/regression-ledger.md); the next review should check the same invariant across sibling paths, not repeat an unchanged review.

## Documents

Before you change a money rule, read [Financial invariants](docs/financial-invariants.md) and the page in `docs` named after the area. The [code and test map](docs/contributor-verification.md#code-and-test-map) shows which tests belong to which files. Start an adversarial review with the [regression ledger](docs/regression-ledger.md).

If a page there asks for more checks than this file, follow this file. If your change makes a line here wrong, correct it in the same PR.
