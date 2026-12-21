# Test support

Node's test runner and Fastify injection exercise a dedicated localhost PostgreSQL database. `simulator.ts` prepares isolated fictional personas and explicit review approvals for scenario tests. `crash-simulator.ts` is a test-only subprocess that dies after applying an event inside an uncommitted transaction; it is never launched by the application.

Integration test files run sequentially because worker tests consume a shared database queue. Tests explicitly create concurrent starts, reservations and independent worker processes where needed. Test doubles retain simulation provenance and cannot pass real T3/AI acceptance.

`assistant-model.ts` implements an injected, explicitly labeled model double for bounded tool/report tests. It never counts as live AI evidence. SDK transport tests use mocked HTTP separately; neither test path can change runtime provider selection through an HTTP flag.
