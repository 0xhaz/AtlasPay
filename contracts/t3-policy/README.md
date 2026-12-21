# AtlasPay private readiness policy

A locally built Rust/WASI component using the official Terminal 3 host ABI (`host:tenant@2.0.0`, `host:interfaces@2.4.0`). Version **0.1.0 is registered on T3 testnet**, with its registry digest verified against the compiled artifact. Private-check execution and delegation acceptance remain pending, so the application continues to report private checks as unavailable.

The owner may `store` or `forget` their own synthetic record. An owner or an agent with an exact `check` grant can request only `travel-readiness` / `atlaspay-policy-1`. The component returns four fixed booleans and explicit `SYNTHETIC_SELF_ATTESTED` provenance, with a short evidence window. This is demonstration data, not issuer-verified identity, provider eligibility or payment authority. No private field values are returned.

Caller identities, delegated functions and time come from host imports. JSON cannot supply them. Delegated mutations, wildcard grants, arbitrary thresholds and extra input fields are rejected. The component allows 20 checks per subject per UTC day with a 60-second interval. Owner updates preserve the existing query counter. Node-side delegation and host KV transaction behavior still need real integration verification.

The component imports tenant context, KV storage and standard WASI support; it has no HTTP capability. The SDK-based backend reader is operator-only preparation: it requires authenticated identity, exact registered version and artifact hash, closed output schema and fresh evidence. No web route enables it before real integration acceptance.

## Build locally

Use Rust 1.93.0 and the WASI Preview 2 target:

```sh
rustup target add wasm32-wasip2
pnpm test:policy
pnpm build:policy
```

The component is `target/wasm32-wasip2/release/atlaspay_t3_policy.wasm`. Build output is ignored; `Cargo.lock` is committed. Optional inspection with `wasm-tools`:

```sh
wasm-tools validate target/wasm32-wasip2/release/atlaspay_t3_policy.wasm
wasm-tools component wit target/wasm32-wasip2/release/atlaspay_t3_policy.wasm
```

## T3 preflight

Set backend-only `T3N_API_KEY` and `T3_ENV=testnet` in the ignored root `.env`. From the repository root, `pnpm t3:preflight` performs attested SDK authentication and saves actual returned identity metadata to ignored `.local/`; it does not register contracts or change grants. It can use T3 credits. Errors print fixed codes without credentials or raw provider data.

Registration uses `pnpm t3:register --confirm` after the local build. Install `wasm-tools` first (the command also finds the ignored local tools installation). The operator command validates the actual component, authenticates the owner, checks the existing registry, registers the fixed `0.1.0` version if absent, and verifies the returned name/version/hash. It saves the canonical name and version to ignored root `.env`, preserving unrelated credentials. The returned numeric ACL ID and receipt are retained in ignored `.local/`. A matching existing artifact is reused; a conflicting/newer version fails without automatic replacement or version bump. `pnpm t3:register --verify` performs read-only registry verification and never registers a missing contract.

The reader also rejects older-version selection when a newer registry version is first, because the platform documents latest-version routing. Recheck deployment behavior before any future upgrade.

After separate map/grant setup, the verified `T3_CONTRACT_ID` and `T3_CONTRACT_VERSION` are used by the preflight. `pnpm t3:preflight --check` additionally checks the registered artifact against the local SHA-256 and invokes the fixed readiness check. Only the real successful call is integration evidence. Deny, revocation, cross-principal and delegated mutation acceptance remain required before enabling the application adapter.

The vendored WIT and generic envelope derive from [Terminal-3/agent-vault-starter](https://github.com/Terminal-3/agent-vault-starter), commit `1c133f9035ed92db793daef0ce464beb87608014`, under Apache 2.0. LICENSE and NOTICE are retained. See the [official quickstart](https://docs.terminal3.io/developers/adk/get-started/quickstart) and [contract walkthrough](https://docs.terminal3.io/developers/adk/get-started/walkthrough/write-contract).
