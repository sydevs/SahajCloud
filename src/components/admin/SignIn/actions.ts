'use server'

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
 * Server Action behind the sign-in form.
 *
 * It parses with the endpoint's own schema and runs the endpoint's own body, so
 * the throttle, the eligibility refusal and the uniform answer have a single
 * implementation — see `issueMagicLink`.
 */
export async function requestSignInLinkAction(
  _prev: SignInOutcome | null,
  formData: FormData,
): Promise<SignInOutcome> {
  const parsed = magicLinkEmailSchema.safeParse({
    email: formData.get('email'),
    redirect: formData.get('redirect') ?? undefined,
  })
  if (!parsed.success) return MALFORMED

  const payload = await getPayload({ config: payloadConfig })
  // Not the bare `managersLogin`: that has no `previewAutoSignIn`, so a preview's
  // own form would mail a manager a link rather than sign them in.
  const config = managersLoginHere()

  let signedIn: Awaited<ReturnType<typeof issueMagicLink>>
  try {
    signedIn = await issueMagicLink({ payload, config, ...parsed.data })
  } catch (error) {
    // Swallowed for the same reason the endpoint swallows it: only a real
    // address gets as far as a send, so a surfaced transport failure would
    // report that the address is real.
    payload.logger.error({
      msg: 'managers sign-in page: could not issue a sign-in link',
      error: error instanceof Error ? error.message : String(error),
    })
    // The answer below is uniform by design, so nothing downstream can report
    // this. No acting manager exists here either — the page is open to anyone,
    // which is the point (#1039).
    captureFailure({ error, source: 'signIn' })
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

/**
 * Server Action behind "Send me a fresh link", for an expired link the page was
 * opened with: a sign-in link to the account's stored address, returning to the
 * page the old one opened (`renewExpiredLink`).
 *
 * ⚠ **The same answer whatever happened**, as for a typed address — the token
 * is request-supplied here too.
 */
export async function renewLinkAction(
  _prev: SignInOutcome | null,
  formData: FormData,
): Promise<SignInOutcome> {
  const token = formData.get('token')
  const payload = await getPayload({ config: payloadConfig })
  try {
    await renewExpiredLink({
      config: managersLoginHere(),
      payload,
      token: typeof token === 'string' ? token : null,
    })
  } catch (error) {
    payload.logger.error({
      msg: 'managers sign-in page: could not renew an expired link',
      error: error instanceof Error ? error.message : String(error),
    })
    captureFailure({ error, source: 'signIn' })
  }
  return RENEWED
}

const RENEWED: SignInOutcome = {
  tone: 'success',
  title: 'Check your email',
  message: `A fresh link is on its way to the address the old one was sent to. It is valid for ${SIGNIN_VALID_FOR}.`,
}
