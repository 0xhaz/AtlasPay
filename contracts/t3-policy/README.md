# AtlasPay private readiness policy

A locally built Rust/WASI component using the official Terminal 3 host ABI (`host:tenant@2.0.0`, `host:interfaces@2.4.0`). It has **not been registered or verified on T3 testnet**. The application continues to report private checks as unavailable.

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

After separate registration and map/grant setup, supply `T3_CONTRACT_ID` and `T3_CONTRACT_VERSION`. `pnpm t3:preflight --check` additionally checks the registered artifact against the local SHA-256 and invokes the fixed readiness check. Only the real successful call is integration evidence. Deny, revocation, cross-principal and delegated mutation acceptance remain required before enabling the application adapter.

The vendored WIT and generic envelope derive from [Terminal-3/agent-vault-starter](https://github.com/Terminal-3/agent-vault-starter), commit `1c133f9035ed92db793daef0ce464beb87608014`, under Apache 2.0. LICENSE and NOTICE are retained. See the [official quickstart](https://docs.terminal3.io/developers/adk/get-started/quickstart) and [contract walkthrough](https://docs.terminal3.io/developers/adk/get-started/walkthrough/write-contract).
