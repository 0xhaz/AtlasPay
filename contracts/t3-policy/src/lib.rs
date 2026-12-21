//! Local policy component. Caller, function grants and time are host-provided.
pub mod logic;

#[cfg(target_arch = "wasm32")]
mod component {
    use super::logic::{self, StoredRecord};
    wit_bindgen::generate!({world: "atlaspay-policy", path: "wit", generate_all});
    use exports::z::atlaspay_policy::contracts::{GenericInput, Guest};
    use host::{interfaces::kv_store, tenant::tenant_context as context};
    struct Policy;
    fn map() -> String {
        format!("z:{}:atlaspay-policy", hex::encode(context::tenant_did()))
    }
    fn key(mutation: bool) -> Result<Vec<u8>, String> {
        logic::authorize(
            context::calling_user_did().as_deref(),
            context::authenticated_did().as_deref(),
            context::is_delegated(),
            &context::delegated_functions(),
            mutation,
        )
        .map_err(str::to_owned)
    }
    fn input(req: &GenericInput) -> Result<&[u8], String> {
        req.input.as_deref().ok_or_else(|| "INPUT_REQUIRED".into())
    }
    fn output(value: impl serde::Serialize) -> Result<Vec<u8>, String> {
        serde_json::to_vec(&value).map_err(|_| "OUTPUT_ERROR".into())
    }
    impl Guest for Policy {
        fn store(req: GenericInput) -> Result<Vec<u8>, String> {
            let key = key(true)?;
            let now = context::cluster_timestamp_secs();
            let record = logic::parse_record(input(&req)?, now).map_err(str::to_owned)?;
            // An owner update preserves the query budget; store cannot reset it.
            let previous = kv_store::get(&map(), &key)?
                .map(|bytes| {
                    serde_json::from_slice::<StoredRecord>(&bytes)
                        .map_err(|_| "CORRUPT_RECORD".to_owned())
                })
                .transpose()?;
            let updated = StoredRecord {
                record,
                query_day: previous.as_ref().map_or(now / 86_400, |r| r.query_day),
                queries: previous.as_ref().map_or(0, |r| r.queries),
                last_query_at: previous.and_then(|r| r.last_query_at),
            };
            kv_store::put(&map(), &key, &output(updated)?)?;
            output(serde_json::json!({"stored":true}))
        }
        fn check(req: GenericInput) -> Result<Vec<u8>, String> {
            let key = key(false)?;
            logic::parse_check(input(&req)?).map_err(str::to_owned)?;
            let bytes = kv_store::get(&map(), &key)?.ok_or_else(|| "NO_RECORD".to_owned())?;
            let stored: StoredRecord =
                serde_json::from_slice(&bytes).map_err(|_| "CORRUPT_RECORD".to_owned())?;
            let (updated, verdict) = logic::checked(&stored, context::cluster_timestamp_secs())
                .map_err(str::to_owned)?;
            kv_store::put(&map(), &key, &output(updated)?)?;
            output(verdict)
        }
        fn forget(_req: GenericInput) -> Result<Vec<u8>, String> {
            let key = key(true)?;
            let deleted = kv_store::delete(&map(), &key)?;
            output(serde_json::json!({"deleted":deleted}))
        }
    }
    export!(Policy);
}
