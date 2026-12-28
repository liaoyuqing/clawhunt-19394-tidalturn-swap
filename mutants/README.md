# Defect variants

Each patch applies on top of the reference solution and introduces one realistic incomplete or evasive behaviour. They exist to demonstrate that the verifier rejects wrong implementations instead of only checking happy paths. Apply `reference/solution.patch` first, then one mutant patch, both relative to `starter/`:

```sh
git apply --directory=starter reference/solution.patch
git apply --directory=starter mutants/m1-no-transaction.patch
```

Or use the automated runner:

```sh
node scripts/verify.mjs --variant mutant:m2-missing-rest-gap --scope all --expect-fail
```

| id | Defect | Captured by |
| --- | --- | --- |
| `m1-no-transaction` | Approval and idempotency writes no longer run in a transaction; concurrent approvals can leave ownership inconsistent or let both commit and exceed 20 hours | API-24 same-swap race, API-25 same-applicant fairness |
| `m2-missing-rest-gap` | Eligibility checks overlap and total hours but skips the 10-hour rest gap before and after a shift | API-08/API-09 rest boundary cases |
| `m3-skip-approval-hours` | 20-hour total is checked when applying but skipped when coordinating approval, so a later approval can exceed the cap | API-11 sequential re-check, API-25 concurrent fairness |
| `m4-ignore-qualification-expiry` | Qualification existence is checked but `validUntil` vs shift end is ignored | API-07 expiry boundary |
| `m5-missing-idempotency` | Idempotency storage/replay is disabled and a repeated approval appends another audit | API-12, API-16, API-17, API-18 and UI-07 conflict flow |
| `m6-dashboard-ignores-role` | Coordinator dashboard endpoint accepts any authenticated member instead of only coordinators | API-22 role isolation |

Real run logs and the exact captured assertions are indexed in [docs/evidence/README.md](../docs/evidence/README.md).