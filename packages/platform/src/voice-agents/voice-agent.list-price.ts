/**
 * The voice provider's published per-minute list price for an agent
 * conversation, before Ringee's margin.
 *
 * This is for **quoting only** — the public pricing pages. Billing never reads
 * it: an agent call is settled from the provider's own usage records, so a
 * call is charged what the provider actually metered (BILL-020). When the
 * provider changes its list price, update this and regenerate the public
 * pricing snapshot.
 *
 * Source: telnyx.com/pricing/voice-ai (checked 2026-09-15).
 */
export const VOICE_AGENT_LIST_PRICE_PER_MINUTE_USD = {
  /** Conversation engine: orchestration, speech-to-text and text-to-speech. */
  engine: 0.05,
  /**
   * Typical token cost of the provider-hosted "Ringee AI" model. A
   * bring-your-own-key model bills to the customer's own account instead.
   */
  hostedModel: 0.004,
} as const;

/**
 * The voice provider's published price for one answering-machine detection,
 * per mode, before Ringee's margin (AGENT-026, BILL-023).
 *
 * Unlike the minute above, billing **does** read this: the provider reports a
 * detection as its own usage record type, which the agent settlement does not
 * read, so Ringee charges each detection it was told about at this price ×
 * `CALL_PROFIT_MARGIN`, and the agent settings quote the same figure. A
 * detection is charged whatever it found — a person or a machine — and only
 * when one ran: an unanswered call runs none. When the provider changes this
 * price, change it here; the quote and the charge move together.
 *
 * Source: telnyx.com/pricing/voice-api, "Standard answering machine
 * detection $0.002 per call" and "Premium answering machine detection $0.0065
 * per call" (checked 2026-12-08).
 */
export const MACHINE_DETECTION_LIST_PRICE_USD = {
  standard: 0.002,
  premium: 0.0065,
} as const;
