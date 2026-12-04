import type { SignInNotice } from './SignInForm'
import type { Payload } from 'payload'

import { redeemUrl } from '@/app/(frontend)/_components/loginUrls'
import { managersLogin } from '@/collections/Managers/login'
import {
  EXPIRED_REASON,
  preflight,
  recordReached,
  recordReachedByToken,
  SIGNIN_VALID_FOR,
} from '@/plugins/login'

/** The page standing between a delivered link and the session it buys. */
export type Confirmation = {
  actionUrl: string
  /** Whose session the form buys, so a visitor already signed in can tell. */
  email: string
  heading: string
  detail?: string
  submitLabel: string
}

/**
 * What a delivered link earns: its confirmation, or the notice that says why
 * not. Any of the three kinds arrives as `?token=`, and {@link preflight} is
 * the whole of what it has to pass — the same checks the redeem route spends
 * against, so no button is offered that the click then refuses.
 *
 * ⚠ **The `GET` a delivered link performs spends nothing.** The token is read to
 * tell a dead link from a live one, and the account it names is read to say who
 * it signs in — which is what keeps a mail scanner's fetch free of consequence.
 * The burn lives behind the confirmation's form. Its one write is
 * `recordReached`: opening any emailed link, expired or not, confirms the
 * address (owner decision, 2026-12-04).
 *
 * An expired link offers "Send me a fresh link" rather than asking for the
 * address: the token is authentic, so it already names whose link to renew.
 *
 * Naming the account is no oracle: only an authentic token gets this far, and
 * whoever holds one was mailed at that address.
 */
export async function deliveredLink(
  token: string,
  payload: Payload,
): Promise<Confirmation | SignInNotice> {
  const checked = await preflight({
    config: managersLogin,
    payload,
    select: { email: true, name: true },
    token,
  })
  if (checked.status === 'refused') {
    if (!EXPIRED_REASONS.has(checked.reason)) return linkNotice(checked.reason) ?? NOTICES.invalid
    await recordReachedByToken({ config: managersLogin, payload, token })
    return { ...(linkNotice(checked.reason) ?? NOTICES.expired), renew: token }
  }

  const { account, token: delivered } = checked
  if (!account.email) return NOTICES.invalid
  await recordReached({ account, config: managersLogin, payload }).catch((error) =>
    payload.logger.warn({
      msg: 'sign-in page: could not record a delivered link as reached',
      error: error instanceof Error ? error.message : String(error),
    }),
  )

  const name = typeof account.name === 'string' ? account.name.trim() : ''
  const who = name || account.email
  const address = name ? account.email : undefined
  const confirmation = { actionUrl: redeemUrl(token), email: account.email }

  switch (delivered.kind) {
    // shortcut: a legacy invitation signs in to the dashboard; delete with `INVITE_TOKEN_KIND`.
    case 'invite':
      return {
        ...confirmation,
        heading: `Sign in as ${who}`,
        detail: address,
        submitLabel: 'Continue',
      }
    case 'link':
      return {
        ...confirmation,
        heading: `Sign in as ${who}`,
        detail: [address, `opens “${delivered.claims.label}”`].filter(Boolean).join(' · '),
        submitLabel: 'Continue',
      }
    case 'signin':
      return {
        ...confirmation,
        heading: `Sign in as ${who}`,
        detail: address,
        submitLabel: 'Continue',
      }
  }
}

/**
 * A refused link, stated above the form that fixes it.
 *
 * ⚠ **The retry is the form, not a button to elsewhere.** The redeem route
 * redirects here with `?error=`, and this page already asks for a link — so the
 * reader is never told to request one on a page that cannot.
 *
 * Only the reasons the redeem routes distinguish, and no more: a refusal
 * that named which check failed would describe them to whoever is probing them.
 */
type NoticeReason = 'expired' | 'invalid' | 'invite-expired' | 'link-expired'

/** The reasons an authentic token is refused for age alone, which a fresh link fixes. */
const EXPIRED_REASONS = new Set<string>(Object.values(EXPIRED_REASON))

const NOTICES: Record<NoticeReason, SignInNotice> = {
  expired: {
    tone: 'warning',
    title: 'This link has expired',
    message: `A sign-in link is valid for ${SIGNIN_VALID_FOR}.`,
  },
  invalid: {
    tone: 'error',
    title: 'This link is not valid',
    message: 'It may already have been used. Ask for a fresh one below.',
  },
  'invite-expired': {
    tone: 'warning',
    title: 'This link has expired',
    message: 'We can email you a fresh one.',
  },
  // An emailed page link lasts 30 days, so whoever opens one this late may not
  // remember the email at all: the renew button sends a fresh one to the same
  // place, and the reader types nothing.
  'link-expired': {
    tone: 'warning',
    title: 'This link has expired',
    message: 'We can email you a fresh one that opens the same page.',
  },
}

/**
 * Narrows a `?error=` value to a notice, so an unknown one shows nothing.
 *
 * ⚠ `Object.hasOwn`, never `in`: the value is request-supplied, and `in` walks
 * the prototype chain — `?error=constructor` would hand the page a function.
 */
export function linkNotice(reason: string | undefined): SignInNotice | null {
  return reason && Object.hasOwn(NOTICES, reason) ? NOTICES[reason as NoticeReason] : null
}
