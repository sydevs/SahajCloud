'use client'

import {
  Button,
  CopyToClipboard,
  Modal,
  TextareaInput,
  useAuth,
  useConfig,
  useLocale,
  useModal,
} from '@payloadcms/ui'
import React, { useState } from 'react'

import { CONTACT_EMAIL } from '@/lib/contact'

import styles from './HelpModal.module.css'

type SendState =
  { kind: 'editing'; error?: string } | { kind: 'sending' } | { kind: 'sent'; replyTo: string }

/**
 * The "Need help?" form: a message box whose Send emails the support inbox,
 * with `Reply-To` set to the signed-in manager (`POST /api/managers/help-request`).
 *
 * It replaced a bare `mailto:` link, which on a device with no mail app set up
 * failed with "cannot compose an email" and left the manager with nothing.
 * The address and a Copy button stay in view as the fallback, so a failed send
 * still leaves a way through — and a failed send keeps the message typed.
 *
 * Each caller passes its own `slug`, since two can be mounted on one page (the
 * header's and a manager page's notice). The open button is the caller's: it
 * calls `useModal().openModal(slug)`.
 */
export function HelpModal({ slug }: { slug: string }): React.ReactElement {
  const { closeModal, isModalOpen } = useModal()
  const { user } = useAuth()
  const {
    config: {
      routes: { api },
      serverURL,
    },
  } = useConfig()
  const locale = useLocale()
  const [message, setMessage] = useState('')
  const [state, setState] = useState<SendState>({ kind: 'editing' })

  const close = () => {
    closeModal(slug)
    // A sent message is done with; an unsent one is kept for the next open.
    if (state.kind === 'sent') {
      setMessage('')
      setState({ kind: 'editing' })
    }
  }

  const send = async () => {
    setState({ kind: 'sending' })
    try {
      const response = await fetch(`${serverURL ?? ''}${api}/managers/help-request`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          path: window.location.href,
          ...(locale?.code ? { locale: locale.code } : {}),
        }),
      })
      const body = (await response.json().catch(() => null)) as {
        replyTo?: string
        errors?: { message: string }[]
      } | null

      if (!response.ok) {
        setState({
          kind: 'editing',
          error: body?.errors?.[0]?.message ?? 'Your message could not be sent.',
        })
        return
      }
      setState({ kind: 'sent', replyTo: body?.replyTo ?? user?.email ?? '' })
    } catch {
      setState({ kind: 'editing', error: 'Your message could not be sent.' })
    }
  }

  const sending = state.kind === 'sending'

  return (
    <Modal className="confirmation-modal" slug={slug}>
      {isModalOpen(slug) ? (
        <div className="confirmation-modal__wrapper">
          <div className="confirmation-modal__content">
            <h1>Need help?</h1>
            {state.kind === 'sent' ? (
              <p>
                Thank you — your message is on its way. We’ll reply to{' '}
                <strong>{state.replyTo}</strong>.
              </p>
            ) : (
              <>
                <p>Tell us what you were trying to do and what went wrong.</p>
                <TextareaInput
                  path="helpMessage"
                  label="Message"
                  rows={6}
                  value={message}
                  readOnly={sending}
                  onChange={(event) => setMessage(event.target.value)}
                />
                {state.kind === 'editing' && state.error ? (
                  <p className={styles.error} role="alert">
                    {state.error}
                  </p>
                ) : null}
              </>
            )}
            {state.kind === 'sent' ? null : (
              <p className={styles.fallback}>
                Or email us at <strong>{CONTACT_EMAIL}</strong>{' '}
                <CopyToClipboard value={CONTACT_EMAIL} />
              </p>
            )}
          </div>
          <div className="confirmation-modal__controls">
            <Button buttonStyle="secondary" onClick={close} size="large">
              Close
            </Button>
            {state.kind === 'sent' ? null : (
              <Button disabled={sending || !message.trim()} onClick={send} size="large">
                {sending ? 'Sending…' : 'Send'}
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </Modal>
  )
}
