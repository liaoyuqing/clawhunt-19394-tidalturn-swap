# Reference solution

`solution.patch` applies to the untouched `starter/` tree and adds the complete TideTurn swap marketplace.

```sh
git apply --directory=starter reference/solution.patch
```

Architecture highlights:

- Separate MongoDB collections `swapPostings`, `swapApplications`, `swapAudit` and `idempotency`.
- `shift.scheduleVersion` is captured when a swap is published. Coordinator PATCH increments it; approval only changes `assignedMemberId` and `updatedAt`. Any stale apply/approve returns 409 STALE_SCHEDULE before writing.
- Approval runs in a multi-document snapshot transaction (single-node replica set): ownership update, swap filled, sibling applications closed, approving application updated, append-only audit inserted and idempotency record written together. An `scheduleRevision` increment on the applicant member document serializes two concurrent approvals for the same applicant, so the 20-hour rule is re-checked against the latest committed state.
- Partial unique indexes enforce one open posting per shift and one pending application per member per swap.
- `Idempotency-Key` records are keyed by actor + operation + key with a canonical request fingerprint; replays return the stored response and different content returns 409 IDEMPOTENCY_CONFLICT. Only successful outcomes are stored.
- List endpoints batch their related shifts, roles, members and applications so fixed-size pages use a bounded number of database reads.
- The frontend adds the volunteer and coordinator pages and all controls described in `TASK.md`, including role=alert conflict feedback that keeps typed notes.

Verify with `node scripts/verify.mjs --variant reference --scope all` from the repository root; logs are written to the chosen output directory. Independent verifier design and review records are in [docs/verifier-design.md](../docs/verifier-design.md).