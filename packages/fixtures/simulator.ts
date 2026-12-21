export const simulatorFixtureVersion = 'simulator-1' as const;
// Transport types are isolated from any financial provider dispatch.
export const simulatorPlans = {
  S01: [
    { offsetSeconds: 5, type: 'SIM_CONVERSION_SUCCEEDED' },
    { offsetSeconds: 10, type: 'SIM_MERCHANT_PAID' },
  ],
  S02: [],
  S03: [],
  S04: [],
  S05: [{ offsetSeconds: 5, type: 'SIM_PAYMENT_STATUS_UNKNOWN' }],
  S06: [
    { offsetSeconds: 5, type: 'SIM_CONVERSION_SUCCEEDED' },
    { offsetSeconds: 10, type: 'SIM_MERCHANT_REJECTED' },
  ],
} as const;
export const simulatorTransitions = {
  SIM_CONVERSION_SUCCEEDED: { from: 'FUNDING_PENDING', to: 'SUBMITTED' },
  SIM_MERCHANT_PAID: { from: 'SUBMITTED', to: 'PAID' },
  SIM_PAYMENT_STATUS_UNKNOWN: { from: 'FUNDING_PENDING', to: 'STATUS_UNKNOWN' },
  SIM_MERCHANT_REJECTED: { from: 'SUBMITTED', to: 'RECOVERY_REQUIRED' },
} as const;
