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
import { drawerZBase, useDrawerDepth } from '@payloadcms/ui/elements/Drawer'
import React, { useState } from 'react'

import { CONTACT_EMAIL, HELP_MESSAGE_MAX } from '@/lib/contact'

import styles from './HelpModal.module.css'
import { refusalMessage } from './payloadListFetcher'

/**
 * The "Need help?" form: a message box whose Send emails the support inbox,
 * with `Reply-To` set to the signed-in manager (`POST /api/managers/help-request`).
 *
 * It replaced a bare `mailto:` link, which on a device with no mail app set up
 * failed with "cannot compose an email" and left the manager with nothing.
 * The address and a Copy button stay in view until the message is sent, so a
 * failed send still leaves a way through.
 *
 * Each caller passes its own `slug`, since two can be mounted on one page (the
 * header's and a manager page's notice), and opens it with
 * `useModal().openModal(slug)`. ⚠ **The `zIndex` is what puts it above a
 * drawer**, as Payload's own `ConfirmationModal` does: a bare modal sits at
 * `--z-modal`, beneath every drawer, and the notice's form opens from one.
 */
export function HelpModal({ slug }: { slug: string }): React.ReactElement {
  const { closeModal, isModalOpen } = useModal()
  const drawerDepth = useDrawerDepth()
  // Here rather than in the form, so a draft survives the modal closing.
  const [message, setMessage] = useState('')

  return (
    <Modal className="confirmation-modal" slug={slug} style={{ zIndex: drawerZBase + drawerDepth }}>
      {isModalOpen(slug) ? (
        <HelpForm message={message} onClose={() => closeModal(slug)} setMessage={setMessage} />
      ) : null}
    </Modal>
  )
}

type SendState = { kind: 'editing'; error?: string } | { kind: 'sending' } | { kind: 'sent' }

/**
 * How near the limit the count appears. An ordinary message never sees it, and
 * one long enough to be refused is told before Send rather than after it.
 */
const COUNT_FROM = 500

/**
 * Mounted only while the modal is open, so each opening starts from the form
 * — however the last one closed, Escape included.
 */
function HelpForm({
  message,
  onClose,
  setMessage,
}: {
  message: string
  onClose: () => void
  setMessage: (message: string) => void
}): React.ReactElement {
  const { user } = useAuth()
  const {
    config: {
      routes: { api },
      serverURL,
    },
  } = useConfig()
  const { code: locale } = useLocale()
  const [state, setState] = useState<SendState>({ kind: 'editing' })

  const send = async () => {
    setState({ kind: 'sending' })
    const response = await fetch(`${serverURL ?? ''}${api}/managers/help-request`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, pageUrl: window.location.href, locale }),
    }).catch(() => null)

    if (response?.ok) {
      setMessage('')
      setState({ kind: 'sent' })
      return
    }
    const body: unknown = await response?.json().catch(() => null)
    setState({
      kind: 'editing',
      error: refusalMessage(body) ?? 'Your message could not be sent.',
    })
  }

  const sending = state.kind === 'sending'
  const remaining = HELP_MESSAGE_MAX - message.length

  return (
    <div className="confirmation-modal__wrapper">
      <div className="confirmation-modal__content">
        <h1>Need help?</h1>
        {state.kind === 'sent' ? (
          <p>
            Thank you — your message is on its way. We’ll reply to <strong>{user?.email}</strong>.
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
              description={
                remaining > COUNT_FROM
                  ? undefined
                  : remaining < 0
                    ? `${-remaining} characters too many.`
                    : `${remaining} characters left.`
              }
              onChange={(event) => setMessage(event.target.value)}
            />
            {state.kind === 'editing' && state.error ? (
              <p className={styles.error} role="alert">
                {state.error}
              </p>
            ) : null}
            <p className={styles.fallback}>
              Or email us at <strong>{CONTACT_EMAIL}</strong>{' '}
              <CopyToClipboard value={CONTACT_EMAIL} />
            </p>
          </>
        )}
      </div>
      <div className="confirmation-modal__controls">
        <Button buttonStyle="secondary" onClick={onClose} size="large">
          Close
        </Button>
        {state.kind === 'sent' ? null : (
          <Button
            disabled={sending || !message.trim() || remaining < 0}
            onClick={send}
            size="large"
          >
            {sending ? 'Sending…' : 'Send'}
          </Button>
        )}
      </div>
    </div>
  )
}
