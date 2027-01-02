/**
 * Each bulk sender's share of the mail plan's daily limit (`docs/rules/email.md`). What is
 * left over is for mail somebody is waiting for — a sign-in link, a sign-up confirmation.
 *
 * ⚠ **One allowance, split here.** A third bulk sender takes its share from this object,
 * rather than from a warning in a rules doc that neither job reads.
 */
export const MAIL_DAILY_SHARES = {
  /** Digests one run may send, after which the month's wait for tomorrow. */
  digests: 60,
  /** Verification reminders one run may send. Every later deadline counts from the real send. */
  reminders: 25,
} as const
