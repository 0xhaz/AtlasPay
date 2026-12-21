# Canonical contracts

`core.ts` defines canonical simulation scope, fiat/token quantities, evidence, trip/funding/balances, assessment, intent/quote/approval/attempt, recovery and agent-report envelopes. Canonical token quantities use six atomic decimals; MYR and THB use two minor-unit decimals. Quantities are bounded unsigned integer strings, not JavaScript numbers.

`index.ts` retains the Phase 0 **presentation** dashboard contract. Its display-money values (including USDC formatted to two decimals when exact) are derived from canonical quantities and carry no spending authority. Never submit those display fields as financial amounts.

`specification.ts` generates OpenAPI 3.1 from the Zod source; `openapi.json` lists implemented read endpoints and the owned QR assessment/review-confirmation mutations. Confirmation records simulation-only approval. Separate owned simulator endpoints consume it using fixed scenario plans; ordinary execution remains unavailable. Other components document future write/report shapes. `examples.json` contains synthetic contract examples, including future lifecycle examples; they are not successful runs or real provider observations.

```sh
pnpm contracts:generate
pnpm check:contracts
```

Runtime semantic checks supplement JSON Schema: evidence provenance, same-asset arithmetic, balanced journals, bound quote digest, expiry, fee totals, ownership and active reset generation. A conforming report or approval is not independently an authorized operation.

`workspace.ts` composes these contracts for the frontend's single coherent `GET /v1/workspace` read. It includes the current scoped session and read time, normalized funding sources, categorized balances, optional trip, preview activity and dependency status. Cross-owner/generation/fixture combinations, duplicate references and mismatched source assets fail validation.

`simulation.ts` defines scoped run/detail/list, separate legs, immutable timeline evidence and simulated receipt contracts. OpenAPI 0.5.0 includes the scenario start and owned status reads. Runtime semantic checks bind amounts, approvals, attempts, recovery and receipt provenance beyond JSON Schema.

`assistant.ts` defines the bounded workflow, scoped state/run, grounded facts, guidance preference and owner-apply contracts. OpenAPI 0.6.0 exposes passive assistant reads and explicit run/apply mutations. Model selections cannot replace service amounts/statuses, and application evidence is distinct from simulator and live-provider evidence.
