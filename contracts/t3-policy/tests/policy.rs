use atlaspay_t3_policy::logic::*;

fn record() -> StoredRecord {
    StoredRecord {
        record: SyntheticRecord {
            synthetic: true,
            adult: true,
            kyc_verified: true,
            residency_country: "MY".into(),
            document_expires_at: 200_000,
            expires_at: 180_000,
        },
        query_day: 1,
        queries: 0,
        last_query_at: None,
    }
}

#[test]
fn owner_and_exact_delegated_checks_have_separate_authority() {
    assert!(authorize(Some(b"owner"), Some(b"owner"), false, &[], true).is_ok());
    assert_eq!(
        authorize(
            Some(b"owner"),
            Some(b"agent"),
            true,
            &["check".into()],
            true
        )
        .unwrap_err(),
        "OWNER_ONLY"
    );
    assert_eq!(
        authorize(Some(b"owner"), Some(b"stranger"), false, &[], true).unwrap_err(),
        "OWNER_ONLY"
    );
    assert!(authorize(
        Some(b"owner"),
        Some(b"agent"),
        true,
        &["check".into()],
        false
    )
    .is_ok());
    for functions in [
        vec![],
        vec!["store".into()],
        vec!["*".into()],
        vec!["check".into(), "*".into()],
    ] {
        assert_eq!(
            authorize(Some(b"owner"), Some(b"agent"), true, &functions, false).unwrap_err(),
            "CHECK_NOT_DELEGATED"
        );
    }
    assert!(authorize(None, Some(b"agent"), true, &["check".into()], false).is_err());
    assert!(authorize(Some(b""), Some(b"agent"), true, &["check".into()], false).is_err());
    assert!(authorize(Some(b"owner"), None, false, &[], false).is_err());
    assert_ne!(
        subject_key(Some(b"owner")).unwrap(),
        subject_key(Some(b"other")).unwrap()
    );
}

#[test]
fn arbitrary_thresholds_scope_and_private_fields_are_rejected_without_echo() {
    assert!(
        parse_check(br#"{"purpose":"travel-readiness","policy_version":"atlaspay-policy-1"}"#)
            .is_ok()
    );
    for input in [
        br#"{"purpose":"travel-readiness","policy_version":"atlaspay-policy-1","min_balance":123}"#
            .as_slice(),
        br#"{"purpose":"other","policy_version":"atlaspay-policy-1"}"#,
        br#"{"purpose":"travel-readiness","policy_version":"unknown"}"#,
    ] {
        assert_eq!(parse_check(input).unwrap_err(), "INVALID_CHECK");
    }
    let mut json = serde_json::to_value(record().record).unwrap();
    json["passport"] = "private-secret-value".into();
    let error = parse_record(&serde_json::to_vec(&json).unwrap(), 100_000).unwrap_err();
    assert_eq!(error, "INVALID_RECORD");
    assert!(!error.contains("private-secret"));
    assert_eq!(
        parse_check(&vec![b'x'; 257]).unwrap_err(),
        "INPUT_TOO_LARGE"
    );
}

#[test]
fn synthetic_record_validation_and_host_time_fail_closed() {
    let initial = record().record;
    assert!(parse_record(&serde_json::to_vec(&initial).unwrap(), 100_000).is_ok());
    for mut r in [initial.clone()] {
        r.synthetic = false;
        assert!(parse_record(&serde_json::to_vec(&r).unwrap(), 100_000).is_err());
    }
    assert!(parse_record(&serde_json::to_vec(&initial).unwrap(), 0).is_err());
    assert!(parse_record(&serde_json::to_vec(&initial).unwrap(), 180_000).is_err());
    assert!(parse_record(&serde_json::to_vec(&initial).unwrap(), 1).is_err());
}

#[test]
fn fixed_predicates_return_only_booleans_and_synthetic_provenance() {
    let (_, allowed) = checked(&record(), 100_000).unwrap();
    assert!(allowed.eligible);
    let json = serde_json::to_value(&allowed).unwrap();
    assert_eq!(json["provenance"], "SYNTHETIC_SELF_ATTESTED");
    assert_eq!(json["predicates"].as_object().unwrap().len(), 4);
    assert!(json["predicates"]
        .as_object()
        .unwrap()
        .values()
        .all(|v| v.is_boolean()));
    let wire = json.to_string();
    for private in [
        "residency_country",
        "document_expires_at",
        "MY",
        "record",
        "did:",
    ] {
        assert!(!wire.contains(private));
    }
    for index in 0..4 {
        let mut r = record();
        match index {
            0 => r.record.adult = false,
            1 => r.record.kyc_verified = false,
            2 => r.record.document_expires_at = 99_999,
            _ => r.record.residency_country = "OTHER".into(),
        }
        let (_, denied) = checked(&r, 100_000).unwrap();
        assert!(!denied.eligible);
        assert!(denied.expires_at > denied.checked_at);
    }
    assert_eq!(checked(&record(), 180_000).unwrap_err(), "EVIDENCE_EXPIRED");
}

#[test]
fn query_interval_daily_cap_and_day_rollover_are_enforced() {
    let (first, _) = checked(&record(), 100_000).unwrap();
    assert_eq!(checked(&first, 100_059).unwrap_err(), "QUERY_INTERVAL");
    assert_eq!(checked(&first, 99_999).unwrap_err(), "QUERY_INTERVAL");
    let (second, _) = checked(&first, 100_060).unwrap();
    assert_eq!(second.queries, 2);
    let mut limit = record();
    limit.queries = DAILY_QUERY_LIMIT;
    assert_eq!(checked(&limit, 100_000).unwrap_err(), "QUERY_DAILY_LIMIT");
    let (rolled, _) = checked(&limit, 172_800).unwrap();
    assert_eq!(rolled.queries, 1);
}
