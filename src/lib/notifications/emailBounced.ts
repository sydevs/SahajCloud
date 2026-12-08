/** The two stamps that together answer whether an address still bounces. */
export interface EmailBounceState {
  emailBouncedAt?: null | string
  lastLoginAt?: null | string
}

/**
 * Whether a manager's address still bounces.
 *
 * Only a link delivered to the address signs anyone in, so a sign-in at or
 * after the stamp is proof it takes mail again. Every reader asks here, or one
 * of them answers "bounced" for an address another has already retired — which
 * sent a region's notices to support for good, and silenced the next bounce.
 */
export function hasBouncedEmail(
  state: EmailBounceState,
): state is EmailBounceState & { emailBouncedAt: string } {
  const { emailBouncedAt, lastLoginAt } = state
  if (!emailBouncedAt) return false
  return !(lastLoginAt && new Date(lastLoginAt) >= new Date(emailBouncedAt))
}
