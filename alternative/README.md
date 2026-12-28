# Alternative correct implementation

`solution.patch` applies to the untouched `starter/` tree and implements the same public contract with a deliberately different storage and concurrency design.

```sh
git apply --directory=starter alternative/solution.patch
```

Differences from the reference implementation:

- Swap cycles, applications, approval audit entries and idempotency outcomes are embedded in the corresponding shift document (`shift.swapCycles[]` and `shift.idempotency`). No separate swap collections and no multi-document transaction are used.
- Every swap mutation is a single-document atomic `findOneAndUpdate` with array filters and conditional guards on cycle id/status/revision, application status and `scheduleVersion`. The response and any `Idempotency-Key` record are written in the same conditional update.
- Concurrent approvals for the same applicant are serialized by an atomic lease document in `approvalLocks` (with a short expiry), so cross-swap 20-hour checks see the latest committed ownership. Same-shift races are resolved by the conditional update on the shift document.
- List and audit reads query the embedded documents in one pass and enrich roles/members in memory, avoiding per-row queries.
- The browser pages are shared with the reference patch because they are a separate presentation layer; the backend design is independent.

Verify with `node scripts/verify.mjs --variant alternative --scope all` from the repository root. Both this implementation and the reference must pass the same black-box verifier.