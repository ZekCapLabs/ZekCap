pragma circom 2.1.6;

include "./components/merkle.circom";
include "./components/credential.circom";
include "./v3/components.circom";

// CreditAuthorizationV3 (ADR 0005, spec section 6). Proves a schema 3 passport in the active root
// passes the hashed tier policy screen for one exact request. History, prices and live exposure
// are checked by credit-controller-v3 against the public bounds below.
template CreditAuthorizationV3(DEPTH) {
    // Public signals, in this exact order.
    signal input root;
    signal input credit_id;
    signal input owner;
    signal input allowance_usd;
    signal input policy_hash;
    signal input tier_id;
    signal input market_binding;
    signal input borrower_binding;
    signal input principal;
    signal input request_usd;
    signal input prior_risk_usd;
    signal input duration;
    signal input quote_expiry;
    signal input nonce;
    signal input nullifier;
    signal input epoch;
    signal input domain;
    signal input history_version;

    // Private passport.
    signal input subject_secret;
    signal input salt;
    signal input income;
    signal input monthly_debt;
    signal input liquid_assets;
    signal input total_assets;
    signal input liabilities;
    signal input relationship_start_epoch;
    signal input issuance_epoch;
    signal input expiry_epoch;
    signal input risk_flags;
    signal input schema_version;
    signal input merkle_siblings[DEPTH];
    signal input merkle_path_indices[DEPTH];
    signal input credit_domain;

    // Private tier policy, bound by policy_hash.
    signal input policy_version;
    signal input collateral_bps;
    signal input reserve_bps;
    signal input maintenance_bps;
    signal input apr_bps;
    signal input guarantee_apr_bps;
    signal input min_income;
    signal input max_dti_bps;
    signal input min_liquid;
    signal input min_net_assets;
    signal input min_relationship_days;
    signal input required_flags;
    signal input max_risk_ratio_bps;
    signal input haircut_bps;
    signal input max_loan_usd;
    signal input min_duration;
    signal input max_duration;
    signal input history_rule_version;
    signal input min_volume_usd;
    signal input min_count;

    component nz[6];
    nz[0] = NotZero(); nz[0].in <== subject_secret;
    nz[1] = NotZero(); nz[1].in <== market_binding;
    nz[2] = NotZero(); nz[2].in <== borrower_binding;
    nz[3] = NotZero(); nz[3].in <== nonce;
    nz[4] = NotZero(); nz[4].in <== principal;
    nz[5] = NotZero(); nz[5].in <== income;

    // Range checks. Money and timestamps 64 bits, epochs and durations 32, bps 16, flags 8.
    var N64 = 12;
    signal r64[N64];
    r64[0] <== allowance_usd; r64[1] <== principal; r64[2] <== request_usd;
    r64[3] <== prior_risk_usd; r64[4] <== quote_expiry; r64[5] <== income;
    r64[6] <== monthly_debt; r64[7] <== liquid_assets; r64[8] <== total_assets;
    r64[9] <== liabilities; r64[10] <== min_income; r64[11] <== min_liquid;
    component b64[N64];
    for (var i = 0; i < N64; i++) { b64[i] = Bits(64); b64[i].in <== r64[i]; }
    component b64b[2];
    b64b[0] = Bits(64); b64b[0].in <== min_net_assets;
    b64b[1] = Bits(64); b64b[1].in <== max_loan_usd;

    var N32 = 9;
    signal r32[N32];
    r32[0] <== duration; r32[1] <== epoch; r32[2] <== history_version;
    r32[3] <== relationship_start_epoch; r32[4] <== issuance_epoch; r32[5] <== expiry_epoch;
    r32[6] <== min_relationship_days; r32[7] <== min_duration; r32[8] <== max_duration;
    component b32[N32];
    for (var i = 0; i < N32; i++) { b32[i] = Bits(32); b32[i].in <== r32[i]; }

    component b16[3];
    b16[0] = Bits(16); b16[0].in <== max_dti_bps;
    b16[1] = Bits(16); b16[1].in <== max_risk_ratio_bps;
    b16[2] = Bits(16); b16[2].in <== haircut_bps;
    component bt = Bits(3);
    bt.in <== tier_id;
    component tierCap = Le(3);
    tierCap.a <== tier_id; tierCap.b <== 4;

    // 1. Passport membership.
    component com = SecretCommitmentV1();
    com.subject_secret <== subject_secret;
    component leaf = CredentialLeafV3();
    leaf.secret_commitment <== com.commitment;
    leaf.salt <== salt;
    leaf.income <== income;
    leaf.monthly_debt <== monthly_debt;
    leaf.liquid_assets <== liquid_assets;
    leaf.total_assets <== total_assets;
    leaf.liabilities <== liabilities;
    leaf.allowance <== allowance_usd;
    leaf.relationship_start_epoch <== relationship_start_epoch;
    leaf.issuance_epoch <== issuance_epoch;
    leaf.expiry_epoch <== expiry_epoch;
    leaf.risk_flags <== risk_flags;
    leaf.schema_version <== schema_version;
    leaf.owner <== owner;
    component merkle = MerkleInclusion(DEPTH);
    merkle.leaf <== leaf.leaf;
    for (var i = 0; i < DEPTH; i++) {
        merkle.path_siblings[i] <== merkle_siblings[i];
        merkle.path_indices[i] <== merkle_path_indices[i];
    }
    root === merkle.root;

    // 2. Tier policy.
    component ph = TierPolicyHashV3();
    ph.market_binding <== market_binding;
    ph.tier_id <== tier_id;
    ph.version <== policy_version;
    ph.collateral_bps <== collateral_bps;
    ph.reserve_bps <== reserve_bps;
    ph.maintenance_bps <== maintenance_bps;
    ph.apr_bps <== apr_bps;
    ph.guarantee_apr_bps <== guarantee_apr_bps;
    ph.min_income <== min_income;
    ph.max_dti_bps <== max_dti_bps;
    ph.min_liquid <== min_liquid;
    ph.min_net_assets <== min_net_assets;
    ph.min_relationship_days <== min_relationship_days;
    ph.required_flags <== required_flags;
    ph.max_risk_ratio_bps <== max_risk_ratio_bps;
    ph.haircut_bps <== haircut_bps;
    ph.max_loan_usd <== max_loan_usd;
    ph.min_duration <== min_duration;
    ph.max_duration <== max_duration;
    ph.history_rule_version <== history_rule_version;
    ph.min_volume_usd <== min_volume_usd;
    ph.min_count <== min_count;
    policy_hash === ph.out;

    // 3. Income, obligations and DTI.
    component incMin = Le(64);
    incMin.a <== min_income; incMin.b <== income;
    component debtInc = Le(64);
    debtInc.a <== monthly_debt; debtInc.b <== income;
    component dti = Le(81);
    dti.a <== monthly_debt * 10000; dti.b <== income * max_dti_bps;

    // 4. Liquid and net assets: total >= liabilities + min_net (no subtraction underflow).
    component liq = Le(64);
    liq.a <== min_liquid; liq.b <== liquid_assets;
    component net = Le(66);
    net.a <== liabilities + min_net_assets; net.b <== total_assets;

    // 5. Credential time window and relationship age, in day epochs.
    component t1 = Le(33);
    t1.a <== relationship_start_epoch; t1.b <== issuance_epoch;
    component t2 = Le(33);
    t2.a <== issuance_epoch; t2.b <== epoch;
    component t3 = Le(33);
    t3.a <== epoch; t3.b <== expiry_epoch;
    component t4 = Le(34);
    t4.a <== relationship_start_epoch + min_relationship_days; t4.b <== epoch;

    // 6. Issuer-attested risk flags.
    component flags = FlagsCover();
    flags.flags <== risk_flags;
    flags.required <== required_flags;

    // 7. Exposure bounds: allowance and the liquid-asset risk ratio.
    signal committed;
    committed <== request_usd + prior_risk_usd;
    component nzReq = NotZero();
    nzReq.in <== request_usd;
    component allow = Le(66);
    allow.a <== committed; allow.b <== allowance_usd;
    component ratio = Le(82);
    ratio.a <== committed * 10000; ratio.b <== liquid_assets * max_risk_ratio_bps;

    // 8. Term within the policy window.
    component d1 = Le(33);
    d1.a <== min_duration; d1.b <== duration;
    component d2 = Le(33);
    d2.a <== duration; d2.b <== max_duration;

    // 9. Ability to repay, only when the tier sets a haircut:
    //    committed * 2592000 * 10000 <= (income - debt) * duration * haircut_bps.
    signal disposable_term;
    disposable_term <== (income - monthly_debt) * duration;
    component atr = LessEqThan(114);
    atr.in[0] <== committed * 25920000000;
    atr.in[1] <== disposable_term * haircut_bps;
    component noHaircut = IsZero();
    noHaircut.in <== haircut_bps;
    (1 - atr.out) * (1 - noHaircut.out) === 0;

    // 10. Domain, credit ID and nullifier.
    component hDom = Poseidon(3);
    hDom.inputs[0] <== 13;
    hDom.inputs[1] <== 3;
    hDom.inputs[2] <== credit_domain;
    domain === hDom.out;
    component hCid = Poseidon(3);
    hCid.inputs[0] <== 5;
    hCid.inputs[1] <== subject_secret;
    hCid.inputs[2] <== credit_domain;
    credit_id === hCid.out;
    component nul = NullifierV3();
    nul.subject_secret <== subject_secret;
    nul.domain <== domain;
    nul.market_binding <== market_binding;
    nul.nonce <== nonce;
    nul.borrower_binding <== borrower_binding;
    nul.principal <== principal;
    nul.policy_hash <== policy_hash;
    nul.epoch <== epoch;
    nul.tier_id <== tier_id;
    nul.duration <== duration;
    nul.quote_expiry <== quote_expiry;
    nul.history_version <== history_version;
    nul.request_usd <== request_usd;
    nul.prior_risk_usd <== prior_risk_usd;
    nul.allowance_usd <== allowance_usd;
    nul.owner <== owner;
    nullifier === nul.out;
}

component main {public [
    root,
    credit_id,
    owner,
    allowance_usd,
    policy_hash,
    tier_id,
    market_binding,
    borrower_binding,
    principal,
    request_usd,
    prior_risk_usd,
    duration,
    quote_expiry,
    nonce,
    nullifier,
    epoch,
    domain,
    history_version
]} = CreditAuthorizationV3(16);
