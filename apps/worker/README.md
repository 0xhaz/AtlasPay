# Durable local simulator worker

`pnpm dev` starts this worker alongside the web/API. Use `pnpm dev:worker` independently, or `pnpm demo:worker:once` to process currently due events in bounded batches. Run migrations and seed first. The worker shares the guarded loopback-only PostgreSQL configuration; it has no financial provider adapter, URL, key or dispatch path.

It selects only `SIM_*` events for active sessions/current generations and destination `atlaspay_simulator`. Each event executes under the session transaction lock and validates its persisted run, attempt, fixture plan, step, type, due time and version. Inbox deduplication, journal movement, leg/attempt/intent/run changes, timeline and outbox acknowledgement commit together. Future-version events wait; stale or forged events cannot create financial effects.

Events become due at their 5/10-second wall-time offsets or earlier when the operator advances the session's logical clock. Completed steps advance logical time to at least their fixture event time. Stopping/restarting the worker preserves pending work. SIGTERM/SIGINT finish an active transaction and close the pool; a hard process death before commit rolls everything back.

S01 ends paid; S05 retains a source reservation with an unknown outcome; S06 retains converted THB under recovery after merchant rejection. S02/S03/S04 finish at the API boundary without funding. All policy decisions are labeled local doubles, and all observations remain `test_fixture` evidence. No receipt is a real merchant/provider confirmation.

Integration tests kill a worker subprocess with SIGKILL after journal/state writes but before commit, inspect rollback, then resume using two separate worker processes. Database test files run sequentially to isolate this shared queue; concurrency is exercised explicitly inside the relevant tests.
