//! Fixed synthetic readiness predicates. No arbitrary thresholds, HTTP or money authority.
use serde::{Deserialize, Serialize};

pub const POLICY_VERSION: &str = "atlaspay-policy-1";
pub const PURPOSE: &str = "travel-readiness";
pub const MAX_VALIDITY_SECS: u64 = 86_400;
pub const QUERY_INTERVAL_SECS: u64 = 60;
pub const DAILY_QUERY_LIMIT: u16 = 20;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct SyntheticRecord {
    pub synthetic: bool,
    pub adult: bool,
    pub kyc_verified: bool,
    pub residency_country: String,
    pub document_expires_at: u64,
    pub expires_at: u64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct StoredRecord {
    pub record: SyntheticRecord,
    pub query_day: u64,
    pub queries: u16,
    pub last_query_at: Option<u64>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CheckInput {
    pub purpose: String,
    pub policy_version: String,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Predicates {
    pub adult: bool,
    pub kyc_current: bool,
    pub document_current: bool,
    pub residency_supported: bool,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Verdict {
    pub policy_version: String,
    pub provenance: String,
    pub purpose: String,
    pub eligible: bool,
    pub predicates: Predicates,
    pub checked_at: u64,
    pub expires_at: u64,
}

pub fn subject_key(subject: Option<&[u8]>) -> Result<Vec<u8>, &'static str> {
    let subject = subject.filter(|s| !s.is_empty()).ok_or("CALLER_REQUIRED")?;
    Ok(hex::encode(subject).into_bytes())
}

pub fn authorize(
    subject: Option<&[u8]>,
    authenticated: Option<&[u8]>,
    delegated: bool,
    functions: &[String],
    mutation: bool,
) -> Result<Vec<u8>, &'static str> {
    let key = subject_key(subject)?;
    let actor = authenticated
        .filter(|s| !s.is_empty())
        .ok_or("CALLER_REQUIRED")?;
    // All identity/permission inputs come from host imports, never request JSON.
    if mutation {
        if delegated || Some(actor) != subject {
            return Err("OWNER_ONLY");
        }
    } else if delegated {
        // Deliberately reject wildcard grants: this policy needs an exact check grant.
        if Some(actor) == subject
            || functions.iter().any(|f| f == "*")
            || !functions.iter().any(|f| f == "check")
        {
            return Err("CHECK_NOT_DELEGATED");
        }
    } else if Some(actor) != subject {
        return Err("CALLER_MISMATCH");
    }
    Ok(key)
}

pub fn parse_record(bytes: &[u8], now: u64) -> Result<SyntheticRecord, &'static str> {
    if bytes.len() > 2048 {
        return Err("INPUT_TOO_LARGE");
    }
    let record: SyntheticRecord = serde_json::from_slice(bytes).map_err(|_| "INVALID_RECORD")?;
    if now == 0
        || !record.synthetic
        || record.expires_at <= now
        || record.expires_at > now.saturating_add(MAX_VALIDITY_SECS)
        || !matches!(
            record.residency_country.as_str(),
            "MY" | "TH" | "SG" | "OTHER"
        )
    {
        return Err("INVALID_RECORD");
    }
    Ok(record)
}

pub fn parse_check(bytes: &[u8]) -> Result<CheckInput, &'static str> {
    if bytes.len() > 256 {
        return Err("INPUT_TOO_LARGE");
    }
    let input: CheckInput = serde_json::from_slice(bytes).map_err(|_| "INVALID_CHECK")?;
    if input.purpose != PURPOSE || input.policy_version != POLICY_VERSION {
        return Err("INVALID_CHECK");
    }
    Ok(input)
}

pub fn checked(record: &StoredRecord, now: u64) -> Result<(StoredRecord, Verdict), &'static str> {
    if now == 0 || record.record.expires_at <= now {
        return Err("EVIDENCE_EXPIRED");
    }
    if let Some(last) = record.last_query_at {
        if now < last || now - last < QUERY_INTERVAL_SECS {
            return Err("QUERY_INTERVAL");
        }
    }
    let day = now / 86_400;
    let count = if record.query_day == day {
        record.queries
    } else {
        0
    };
    if count >= DAILY_QUERY_LIMIT {
        return Err("QUERY_DAILY_LIMIT");
    }
    let mut updated = record.clone();
    updated.query_day = day;
    updated.queries = count + 1;
    updated.last_query_at = Some(now);
    let facts = Predicates {
        adult: record.record.adult,
        kyc_current: record.record.kyc_verified,
        document_current: record.record.document_expires_at > now,
        residency_supported: matches!(record.record.residency_country.as_str(), "MY" | "TH" | "SG"),
    };
    let verdict = Verdict {
        policy_version: POLICY_VERSION.into(),
        provenance: "SYNTHETIC_SELF_ATTESTED".into(),
        purpose: PURPOSE.into(),
        eligible: facts.adult
            && facts.kyc_current
            && facts.document_current
            && facts.residency_supported,
        predicates: facts,
        checked_at: now,
        expires_at: record.record.expires_at.min(now.saturating_add(60)).min(
            if record.record.document_expires_at > now {
                record.record.document_expires_at
            } else {
                u64::MAX
            },
        ),
    };
    Ok((updated, verdict))
}
