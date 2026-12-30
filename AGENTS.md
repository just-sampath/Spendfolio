# Working on Spendfolio

Spendfolio is a local-only money book. Read [Financial invariants](docs/financial-invariants.md) and the relevant row in [Verification by change](docs/contributor-verification.md#code-and-test-map) before editing. Follow the approved scope; a matching total does not prove correct accounting.

## Before changing code

- Identify the exact base, the narrowest affected ledger rules, and the user entry points that rely on them. Trace a money change through command planning, commit, projections, and restore rather than fixing only the screen. Keep `src/domain` free of React, browser storage, and style dependencies; route UI writes through [Ledger](src/data/repository.ts).
- Keep independent work on separate branches or worktrees. Use `feat/<topic>` or `fix/<topic>`. Do not add attribution trailers or refer to development assistants in commits or PR descriptions.
- **Checkpoint before review and after each repair milestone.** Commit the work and verify a remote feature ref or a durable private backup contains the exact revision. A local commit on a temporary machine is not a checkpoint. Include pending regression cases, not private inputs. Never push to `main`, merge, or deploy on the owner’s behalf.
- Keep real statements, credentials, receipts, and vault contents on-device. Only invented data belongs in test fixtures, logs, screenshots, or a PR.

## Writing code

1. **A figure on screen is read, still being read, or failed.** Never show a missing figure as zero. Offer Try again after a failure.
2. **An answer belongs to one selection.** Never show it under another account, month, card or plan.
3. **No silent failure.** Handle every failed read, or write down why it is safe to ignore.
4. **Saved and refreshed are two results.** If the save worked and the refresh failed, say both.
5. **Money rules live in `src/domain`,** in a named function with a test. Screens only show the result.
6. **Ask for today's date when the user acts,** not when the screen was drawn. The sample book keeps its own date.
7. **Read shared data once per action.** No storage read inside a loop when one read serves every step.
8. **One screen or form per file,** and no component defined inside another. Give a new family of commands its own file.
9. **Use full names in code you add or change:** `account`, not `a`. Don't rename code you aren't changing.
10. **A commit moves code or changes what it does,** never both.

## Where files go

- `src/ui/shell`: the frame around the screens, unlocking, and locking when idle.
- `src/ui/features/<screen>`: one folder per area of the app, with its own styles. `entries` holds the entry form, details and lists. `statements` holds statement import and review.
- `src/ui/shared`: only what two or more areas use. `src/ui/styles`: the app-wide styles, loaded in the order in `src/main.tsx`.
- A feature may use `shared`, `entries` and `statements`, and no other feature. `shared` uses no feature. `npm run lint` checks this.
- Add a `components`, `hooks` or `types` file when there is something to put in it, not in advance.
- Keep unit tests directly in `tests/`. `npm test` does not look in subfolders, and it passes when it finds none.

## Review and verify

1. **Start with known defects.** Give a reviewer the exact revision, approved scope, relevant invariants, and the previous findings and reproductions. Map each finding to evidence that it passes or reproduce it and fix it. Run targeted regressions during repair.
2. **Then review independently.** Use a fresh reviewer to exercise different valid histories and the actual user path. Group confirmed failures by shared rule and fix that rule for every affected caller. Require a reproducible consequence, not a conjecture, and preserve previously correct cases.
3. **Verify the final candidate.** For code changes, run the full unit suite and production build on the exact revision; run affected production-browser workflows and a representative smoke test (such as [app.spec.ts](tests/browser/app.spec.ts)) against that build. Do not rerun unrelated full suites for every interim edit. If the reviewed code changes, rerun the checks whose evidence the change invalidates. The ten-year scale benchmark is manual, not a release gate.
4. **Show the evidence.** State the revision, tests, and any unverified limits in the PR. For UI changes, add synthetic production screenshots and check generic phones, tablet portrait/landscape, laptop, and full-HD desktop layouts as applicable. Check keyboard, touch, and pen on the changed controls; do not name personal devices or imply emulation is a physical-device test. Documentation-only PRs verify links and rendered Markdown and note that there is no product UI screenshot to take.
