'use server'

import type { Payload } from 'payload'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { getPayload } from 'payload'

import {
  issueMagicLink,
  magicLinkEmailSchema,
  renewExpiredLink,
  returnPath,
  sessionCookieParts,
  SIGNIN_VALID_FOR,
} from '@/plugins/login'
import { managersLoginHere } from '@/plugins/previewAdmin'
import { captureFailure } from '@/plugins/sentry/captureFailure'

import payloadConfig from '@payload-config'

/**
 * This page either accepts the address or rejects what was typed.
 *
 * The two arms carry different fields because they are rendered differently:
 * acceptance replaces the form with a card, refusal keeps the form and puts the
 * message beneath it. A `title` on the refusal would never reach a screen.
 */
export type SignInOutcome =
  { tone: 'error'; message: string } | { tone: 'success'; title: string; message: string }

/**
 * ⚠ **The one answer a submitted address gets.** It must not vary with whether
 * a manager holds it, whether that manager is active, or whether one was sent a
 * link seconds ago — any of those would be an account-enumeration oracle on a
 * page anyone can open. The request endpoint holds the same discipline, and
 * `issueMagicLink` is the shared body that keeps both honest.
 */
const SENT: SignInOutcome = {
  tone: 'success',
  title: 'Check your email',
  message:
    `If that address belongs to a manager account, a sign-in link is on its way. ` +
    `The link is valid for ${SIGNIN_VALID_FOR}.`,
}

/**
 * Rejecting a malformed address is not an oracle: it reads the typed string and
 * never the account table.
 */
const MALFORMED: SignInOutcome = {
  tone: 'error',
  message: 'That does not look like an email address. Please check it and try again.',
}

/**
 * The answer "Send me a fresh link" gets, for an expired link the page was
 * opened with: a sign-in link to the account's stored address, returning to the
 * page the old one opened (`renewExpiredLink`).
 */
const RENEWED: SignInOutcome = {
  tone: 'success',
  title: 'Check your email',
  message: `A fresh link is on its way to the address the old one was sent to. It is valid for ${SIGNIN_VALID_FOR}.`,
}

/**
 * Both paths swallow a failed send, for the reason the request endpoint does:
 * only a real address gets as far as a send, so a surfaced transport failure
 * would report that the address is real.
 *
 * Nothing downstream can report it either. The answer above is uniform by
 * design, and no acting manager exists here — the page is open to anyone,
 * which is the point (#1039).
 */
function swallowFailure(payload: Payload, error: unknown, what: string): void {
  payload.logger.error({
    msg: `managers sign-in page: could not ${what}`,
    error: error instanceof Error ? error.message : String(error),
  })
  captureFailure({ error, source: 'signIn' })
}

/**
 * Server Action behind the sign-in form, in both the states it has: a typed
 * address, and an expired link to renew.
 *
 * For a typed address it parses with the endpoint's own schema and runs the
 * endpoint's own body, so the throttle, the eligibility refusal and the uniform
 * answer have a single implementation — see `issueMagicLink`.
 */
export async function requestSignInLinkAction(
  _prev: SignInOutcome | null,
  formData: FormData,
): Promise<SignInOutcome> {
  const payload = await getPayload({ config: payloadConfig })
  // Not the bare `managersLogin`: that has no `previewAutoSignIn`, so a preview's
  // own form would mail a manager a link rather than sign them in.
  const config = managersLoginHere()

  // ⚠ **Only the renew form carries a token, and its presence is the whole
  // test.** Branching on the value instead would answer an empty token one way
  // and a refused one another, which is the difference this must not have: the
  // token is request-supplied here too.
  const token = formData.get('token')
  if (typeof token === 'string') {
    try {
      await renewExpiredLink({ config, payload, token })
    } catch (error) {
      swallowFailure(payload, error, 'renew an expired link')
    }
    return RENEWED
  }

  const parsed = magicLinkEmailSchema.safeParse({
    email: formData.get('email'),
    redirect: formData.get('redirect') ?? undefined,
  })
  if (!parsed.success) return MALFORMED

  let signedIn: Awaited<ReturnType<typeof issueMagicLink>>
  try {
    signedIn = await issueMagicLink({ payload, config, ...parsed.data })
  } catch (error) {
    swallowFailure(payload, error, 'issue a sign-in link')
    return SENT
  }

  // A Railway preview signs any manager in rather than mailing a link, which is
  // the whole of how anyone gets into a preview since #840 — see
  // `previewAutoSignIn`. Nowhere else can reach this: the option is off in
  // production, in CI and in local dev. The preview's own page shows the picker
  // instead of this form (`SignInAsForm`), which must not land in the panel by
  // the soft navigation `redirect` makes.
  //
  // ⚠ Outside the `try` on purpose: Next signals a navigation by throwing, and
  // a `catch` around `redirect` would swallow it — leaving the caller on this
  // page, signed in, reading "check your email".
  if (signedIn) {
    const { name, options, value } = sessionCookieParts(payload, config.slug, signedIn.token)
    ;(await cookies()).set(name, value, options)
    redirect(returnPath(payload, parsed.data.redirect) ?? payload.config.routes.admin)
  }

  return SENT
}
