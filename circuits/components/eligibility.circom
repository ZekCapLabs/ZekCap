pragma circom 2.1.6;

include "../../node_modules/circomlib/circuits/bitify.circom";
include "../../node_modules/circomlib/circuits/comparators.circom";

template EligibilityCheckV1() {
    // Credential witness attributes
    signal input income;
    signal input monthly_debt;
    signal input assets;
    signal input allowance_witness;
    signal input expiry_epoch;

    // Public request inputs
    signal input allowance;
    signal input amount;
    signal input epoch;

    // Policy bounds
    signal input policy_version;
    signal input min_income;
    signal input max_dti_bps;
    signal input min_assets;
    signal input collateral_bps;
    signal input apr_bps;
    signal input duration_seconds;
    signal input max_principal;

    // 1. Exact witness-to-public allowance binding
    allowance === allowance_witness;

    // 2. Strict operand bit-width range checks before any comparison
    component rc_income = Num2Bits(64);
    rc_income.in <== income;
    component rc_debt = Num2Bits(64);
    rc_debt.in <== monthly_debt;
    component rc_assets = Num2Bits(64);
    rc_assets.in <== assets;
    component rc_allowance = Num2Bits(64);
    rc_allowance.in <== allowance;
    component rc_amount = Num2Bits(64);
    rc_amount.in <== amount;
    component rc_expiry = Num2Bits(64);
    rc_expiry.in <== expiry_epoch;
    component rc_epoch = Num2Bits(64);
    rc_epoch.in <== epoch;

    component rc_min_income = Num2Bits(64);
    rc_min_income.in <== min_income;
    component rc_min_assets = Num2Bits(64);
    rc_min_assets.in <== min_assets;
    component rc_max_principal = Num2Bits(64);
    rc_max_principal.in <== max_principal;
    component rc_duration = Num2Bits(64);
    rc_duration.in <== duration_seconds;
    component rc_version = Num2Bits(32);
    rc_version.in <== policy_version;

    component rc_max_dti = Num2Bits(16);
    rc_max_dti.in <== max_dti_bps;
    component rc_collateral = Num2Bits(16);
    rc_collateral.in <== collateral_bps;
    component rc_apr = Num2Bits(16);
    rc_apr.in <== apr_bps;

    // 3. Policy validity invariants
    component p_ver_pos = GreaterEqThan(33);
    p_ver_pos.in[0] <== policy_version;
    p_ver_pos.in[1] <== 1;
    p_ver_pos.out === 1;

    component p_min_inc_pos = GreaterEqThan(65);
    p_min_inc_pos.in[0] <== min_income;
    p_min_inc_pos.in[1] <== 1;
    p_min_inc_pos.out === 1;

    component p_max_prin_pos = GreaterEqThan(65);
    p_max_prin_pos.in[0] <== max_principal;
    p_max_prin_pos.in[1] <== 1;
    p_max_prin_pos.out === 1;

    component p_dur_pos = GreaterEqThan(65);
    p_dur_pos.in[0] <== duration_seconds;
    p_dur_pos.in[1] <== 1;
    p_dur_pos.out === 1;

    component p_dti_cap = LessEqThan(17);
    p_dti_cap.in[0] <== max_dti_bps;
    p_dti_cap.in[1] <== 10000;
    p_dti_cap.out === 1;

    component p_apr_cap = LessEqThan(17);
    p_apr_cap.in[0] <== apr_bps;
    p_apr_cap.in[1] <== 10000;
    p_apr_cap.out === 1;

    component p_col_cap = LessEqThan(17);
    p_col_cap.in[0] <== collateral_bps;
    p_col_cap.in[1] <== 30000;
    p_col_cap.out === 1;

    // 4. Financial eligibility constraints
    component inc_pos = GreaterEqThan(65);
    inc_pos.in[0] <== income;
    inc_pos.in[1] <== 1;
    inc_pos.out === 1;

    component inc_min = GreaterEqThan(65);
    inc_min.in[0] <== income;
    inc_min.in[1] <== min_income;
    inc_min.out === 1;

    component assets_min = GreaterEqThan(65);
    assets_min.in[0] <== assets;
    assets_min.in[1] <== min_assets;
    assets_min.out === 1;

    // 5. 80-bit Debt-to-Income constraint: monthly_debt * 10000 <= income * max_dti_bps
    signal dti_lhs;
    signal dti_rhs;
    dti_lhs <== monthly_debt * 10000;
    dti_rhs <== income * max_dti_bps;

    component rc_dti_lhs = Num2Bits(80);
    rc_dti_lhs.in <== dti_lhs;
    component rc_dti_rhs = Num2Bits(80);
    rc_dti_rhs.in <== dti_rhs;

    component dti_check = LessEqThan(81);
    dti_check.in[0] <== dti_lhs;
    dti_check.in[1] <== dti_rhs;
    dti_check.out === 1;

    // 6. Borrow request bounds: 0 < amount <= allowance && amount <= max_principal
    component amt_pos = GreaterEqThan(65);
    amt_pos.in[0] <== amount;
    amt_pos.in[1] <== 1;
    amt_pos.out === 1;

    component amt_allow = LessEqThan(65);
    amt_allow.in[0] <== amount;
    amt_allow.in[1] <== allowance;
    amt_allow.out === 1;

    component amt_prin = LessEqThan(65);
    amt_prin.in[0] <== amount;
    amt_prin.in[1] <== max_principal;
    amt_prin.out === 1;

    // 7. Inclusive expiry boundary: expiry_epoch >= epoch
    component exp_check = GreaterEqThan(65);
    exp_check.in[0] <== expiry_epoch;
    exp_check.in[1] <== epoch;
    exp_check.out === 1;
}
