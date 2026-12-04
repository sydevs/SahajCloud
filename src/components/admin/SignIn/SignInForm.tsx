'use client'

import type { ChangeEvent } from 'react'

import { Banner, Button, TextInput } from '@payloadcms/ui'
import { useActionState, useState } from 'react'

import { renewLinkAction, requestSignInLinkAction } from './actions'
import styles from './SignIn.module.css'

/** A refused link, stated above the form that fixes it — see `NOTICES`. */
export type SignInNotice = {
  tone: 'error' | 'warning'
  title: string
  message: string
  /** An expired link's own token, which "Send me a fresh link" renews. */
  renew?: string
}

/**
 * The request form, and the message that replaces it once an address is
 * accepted.
 *
 * Submitting is the only thing that sends — opening the page does nothing, so
 * the page costs nothing to crawl or prefetch.
 *
 * @param notice A refused link, stated above the form. Cleared by the first
 *   submission: once the reader has asked for a fresh link, the old one's fate
 *   stops being news.
 * @param returnTo The page that sent the reader here, which the emailed link
 *   returns them to. Checked by the action, not here — it is the URL's.
 */
export function SignInForm({
  notice,
  returnTo,
}: {
  notice: SignInNotice | null
  returnTo?: string
}) {
  const [outcome, formAction, pending] = useActionState(requestSignInLinkAction, null)
  const [renewed, renewAction, renewing] = useActionState(renewLinkAction, null)
  const [email, setEmail] = useState('')
  const done = outcome?.tone === 'success' ? outcome : renewed

  if (done?.tone === 'success') {
    return (
      <div className={styles.stack}>
        <h2>{done.title}</h2>
        <p>{done.message}</p>
      </div>
    )
  }

  if (notice?.renew && !outcome) {
    return (
      <form action={renewAction} className={styles.stack}>
        <input name="token" type="hidden" value={notice.renew} />
        <Banner type={notice.tone}>
          <strong>{notice.title}</strong> {notice.message}
        </Banner>
        <Button buttonStyle="primary" disabled={renewing} size="large" type="submit">
          {renewing ? 'Sending…' : 'Send me a fresh link'}
        </Button>
      </form>
    )
  }

  return (
    <form action={formAction} className={styles.stack}>
      {returnTo ? <input name="redirect" type="hidden" value={returnTo} /> : null}
      {notice && !outcome ? (
        <Banner type={notice.tone}>
          <strong>{notice.title}</strong> {notice.message}
        </Banner>
      ) : null}
      <p>
        Enter your email address and we will send you a link that signs you in.
        <br />
        No password needed.
      </p>
      <TextInput
        htmlAttributes={{ autoComplete: 'email' }}
        label="Email"
        onChange={(event: ChangeEvent<HTMLInputElement>) => setEmail(event.target.value)}
        path="email"
        placeholder="you@example.org"
        required
        showError={outcome?.tone === 'error'}
        value={email}
      />
      {outcome ? <Banner type="error">{outcome.message}</Banner> : null}
      <Button buttonStyle="primary" disabled={pending} size="large" type="submit">
        {pending ? 'Sending…' : 'Email me a sign-in link'}
      </Button>
    </form>
  )
}
