# Verification by change

Use this map with [Financial invariants](financial-invariants.md) and the [repo workflow](../AGENTS.md). Pick the smallest scenario that proves the behavior and keep it as a regression. All inputs and examples must be synthetic.

## Code and test map

| Change | Current implementation | Start with these regressions |
| --- | --- | --- |
| Journal write, correction, or deletion | [Ledger planner](../src/domain/ledger.ts), [journal operations](../src/domain/journal-operations.ts), [repository commit](../src/data/repository.ts) | [Ledger](../tests/ledger.test.ts), [undo and dependencies](../tests/undo.test.ts), [mixed action sequences](../tests/sequences.test.ts) |
| PDF evidence, matching, or review | [Local parser worker](../src/data/statement-pdf/parse.worker.ts), [source contract](../src/domain/statement-import.ts), [review rules](../src/domain/statement-reconciliation.ts), [matching and projections](../src/domain/statement-reconciliation-work.ts) | [Import](../tests/statement-import.test.ts), [review and duplicate safety](../tests/statement-reconciliation.test.ts), [source quality](../tests/round3-statement-quality.test.ts), [production import](../tests/browser/statement-import.spec.ts), [production review](../tests/browser/statement-reconciliation.spec.ts) |
| Billing ownership, payment, or period views | [Statements](../src/domain/statements.ts), [issuer placement](../src/domain/statement-attribution.ts), [card Activity](../src/data/card-activity.ts), [analytics projection](../src/data/card-analytics.ts) | [Statements](../tests/statements.test.ts), [closing-day repayments](../tests/round1-ledger.test.ts), [bill withdrawal](../tests/round2-withdrawal.test.ts), [Activity](../tests/card-activity.test.ts), [analytics](../tests/card-analytics.test.ts) |
| EMI, splits, shares, refund, or rewards | [Issuer EMI rules](../src/domain/card-emi.ts), [obligations](../src/domain/obligations.ts), [reward rules](../src/domain/rewards.ts), [ledger planner](../src/domain/ledger.ts) | [Regular and No Cost EMI](../tests/card-emi.test.ts), [friend repayments](../tests/round2-friend-payments.test.ts), [rewards](../tests/rewards.test.ts), [authenticated rewards integrity](../tests/rewards-integrity.test.ts) |
| Vault, replay, or restore | [Encrypted vault](../src/data/vault.ts), [integrity validation](../src/data/integrity.ts), [statement review replay](../src/data/statement-review-integrity.ts) | [Backup](../tests/backup.test.ts), [archive and races](../tests/archive-review.test.ts), [restore](../tests/restore.test.ts), [statement audit](../tests/round2-statement-review.test.ts) |
| Offline, layout, or input | [Design and browser limits](design.md), [verification and limits](verification.md) | [Offline update](../tests/browser/update.spec.ts), [responsive layout](../tests/browser/final-layout.spec.ts), affected production workflow spec |

## Efficient release checks

1. **Record the proof before editing.** For each known finding, keep the revision, invariant, minimal reproduction, expected result, and regression path. Run the reproduction against the candidate. Record an already fixed case as a passing control and repair a reproduced failure at its common validation or accounting boundary.
2. **During a repair, run only what changed.** For example, after `npm ci`, run an individual suite or select a named test:
   ```sh
   node --import tsx --test tests/statement-reconciliation.test.ts
   node --import tsx --test --test-name-pattern='revision CAS' tests/statement-reconciliation.test.ts
   ```
   Include a positive control so a safety guard does not fix a false acceptance by blocking the legitimate action too. For a confirmed issue, assert the journal movement count or the exact changed balance, not just a toast message.
3. **Review plausible alternative histories before the full local gate.** For statement money changes, test the actual write path and the read-only preview; run the affected undo, archive restoration, and view projections on the same synthetic story. Vary order, old versus new bill ownership, precise dates and signs, missing versus real evidence, and retries only where they can change the result. If the proposed state is unsafe, assert rejection is atomic.
4. **Finish on the exact candidate.** Run `npm test` and `npm run build` for source changes. Use `npm run test:browser -- tests/browser/statement-reconciliation.spec.ts` (substitute the affected spec), and carry forward evidence for unchanged workflows only when still applicable. Prefer the real offline PWA, local vault, and file input for statement workflows. Verify failure/retry and undo or restore where affected. Existing [PR CI](../.github/workflows/ci.yml) still applies; these local instructions do not skip or change it. [The scale workflow](../.github/workflows/scale.yml) is manual and is not a gate.
5. **Report scope accurately.** Say what passed on which revision and what was not tested. Separate physical hardware and browser coverage from viewport, pen, and keyboard emulation. Attach representative synthetic UI screenshots to UI PRs. For docs only, check relative links and GitHub’s rendered Markdown, and avoid a redundant local app test run.

Use [README](../README.md) for setup and [verification and limits](verification.md) for the existing test surface. Keep a feature-specific regression matrix in the repository when a change spans several financial workflows.
