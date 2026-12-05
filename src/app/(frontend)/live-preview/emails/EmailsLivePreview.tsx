'use client'

import type { CSSProperties } from 'react'

import Image from 'next/image'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import type {
  EmailPreviewResponse,
  PreviewEmailId,
} from '@/globals/SahajAtlasTranslations/endpoints/emailPreview'
import {
  TRANSLATION_FOCUS_MESSAGE,
  TRANSLATION_FOCUS_RESULT_MESSAGE,
} from '@/lib/livePreview/translationMarks'
import type { EmailBrand } from '@/plugins/email'

import { createTranslationHighlighter, type TranslationHighlighter } from './translationHighlight'
import { OutcomeBody, pageHeading, pageLead, primaryButton } from '../../_components/PublicPage'

const GLOBAL_SLUG = 'sy-atlas-translations'
const ENDPOINT = `/api/globals/${GLOBAL_SLUG}/email-preview`

/** How long typing must pause before the emails are rendered again. */
const SETTLE_MS = 400

const EMAILS: [PreviewEmailId, string][] = [
  ['confirmation', 'Confirmation — class in person'],
  ['confirmation-online', 'Confirmation — class online'],
  ['reminder', 'Reminder, the day before'],
  ['followup', 'Follow-up, after the class'],
]

type FormState = { data: unknown; locale: string }

type Incoming = {
  data?: unknown
  globalSlug?: string
  key?: unknown
  locale?: unknown
  type?: string
}

/**
 * One email, in a shadow root of its own: its styles stay in it, and the
 * highlighter, which walks shadow roots, finds its marked strings in the same
 * pass as the page's. A frame per email would be a document per email, each
 * needing its own highlighter and its own scroll into view.
 *
 * The markup is this server's own template render, every string in it escaped
 * by React; parsed in an inert document, so nothing in it runs.
 */
function EmailBody({ html }: { html: string }) {
  const host = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const element = host.current
    if (!element) return

    const root = element.shadowRoot ?? element.attachShadow({ mode: 'open' })
    const parsed = new DOMParser().parseFromString(html, 'text/html')
    const body = document.createElement('div')

    body.setAttribute('style', parsed.body.getAttribute('style') ?? '')
    body.append(...parsed.body.childNodes)
    root.replaceChildren(...parsed.head.querySelectorAll('style'), body)
  }, [html])

  useEffect(() => {
    const root = host.current?.shadowRoot
    // A link would navigate the panel away from the preview.
    const stay = (event: Event) => {
      if ((event.target as Element | null)?.closest?.('a')) event.preventDefault()
    }

    root?.addEventListener('click', stay)
    return () => root?.removeEventListener('click', stay)
  }, [])

  return <div ref={host} style={emailFrame} />
}

export function EmailsLivePreview({ brand, iconSrc }: { brand: EmailBrand; iconSrc: string }) {
  const [form, setForm] = useState<FormState | null>(null)
  const [preview, setPreview] = useState<EmailPreviewResponse | null>(null)
  const [failed, setFailed] = useState(false)
  const highlighter = useRef<TranslationHighlighter | null>(null)
  const focusedKey = useRef<null | string>(null)

  useEffect(() => {
    const origin = window.location.origin
    const owner = window.opener ?? window.parent
    const outlines = createTranslationHighlighter(document)

    highlighter.current = outlines

    const onMessage = (event: MessageEvent<Incoming>) => {
      // The admin is this page's own origin; nothing else may drive it.
      if (event.origin !== origin) return

      const message = event.data

      if (message?.type === 'payload-live-preview' && message.globalSlug === GLOBAL_SLUG) {
        setForm({
          data: message.data,
          locale: typeof message.locale === 'string' ? message.locale : 'en',
        })
      } else if (message?.type === TRANSLATION_FOCUS_MESSAGE) {
        const key = typeof message.key === 'string' ? message.key : null

        focusedKey.current = key
        owner.postMessage(
          { count: outlines.focus(key), key, type: TRANSLATION_FOCUS_RESULT_MESSAGE },
          origin,
        )
      }
    }

    window.addEventListener('message', onMessage)
    // Payload's handshake (`ready` in `@payloadcms/live-preview`): it posts the
    // form once it hears this, and on every change after.
    owner.postMessage({ ready: true, type: 'payload-live-preview' }, origin)

    return () => {
      window.removeEventListener('message', onMessage)
      outlines.focus(null)
    }
  }, [])

  const body = form && JSON.stringify(form)

  useEffect(() => {
    if (!body) return

    // The abort keeps an older render from landing after a newer one.
    const abort = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(ENDPOINT, {
          body,
          headers: { 'Content-Type': 'application/json' },
          method: 'POST',
          signal: abort.signal,
        })

        if (!response.ok) return setFailed(true)
        setPreview((await response.json()) as EmailPreviewResponse)
        setFailed(false)
      } catch {
        // An abort is the ordinary path, and a network failure leaves the last
        // rendering on screen.
      }
    }, SETTLE_MS)

    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [body])

  // The emails' shadow roots are out of the highlighter's mutation watch, so a
  // new rendering is scanned again here.
  useEffect(() => {
    if (preview && focusedKey.current) highlighter.current?.focus(focusedKey.current)
  }, [preview])

  if (!preview) {
    return (
      <p style={notice}>
        {failed
          ? 'The emails could not be rendered. Reload the page, and sign in again if asked.'
          : 'Rendering the emails…'}
      </p>
    )
  }

  const page = preview.unsubscribe

  return (
    <div style={column}>
      {EMAILS.map(([id, label]) => (
        <section key={id} style={section}>
          <h2 style={sectionLabel}>{label}</h2>
          <p style={subject}>
            <span style={subjectLabel}>Subject</span> {preview.emails[id].subject}
          </p>
          <EmailBody html={preview.emails[id].html} />
        </section>
      ))}

      <section style={section}>
        <h2 style={sectionLabel}>Unsubscribe page, from the reminder&rsquo;s link</h2>
        <div style={card}>
          <Image alt="" height={48} src={iconSrc} style={icon} width={48} />
          <h3 style={pageHeading}>{page.heading}</h3>
          <p style={pageLead}>{page.intro}</p>
          <span style={primaryButton(brand)}>{page.confirm}</span>
          <p style={{ ...pageLead, marginTop: 12 }}>
            <span style={subjectLabel}>While it works</span> {page.working}
          </p>
        </div>
        <div style={card}>
          <OutcomeBody message={page.doneMessage} title={page.doneTitle} tone="success" />
        </div>
        <div style={card}>
          <OutcomeBody message={page.errorMessage} title={page.errorTitle} tone="error" />
        </div>
      </section>
    </div>
  )
}

const column: CSSProperties = { margin: '0 auto', maxWidth: 640, padding: '16px 12px 48px' }
const section: CSSProperties = { marginBottom: 32 }
const sectionLabel: CSSProperties = {
  color: 'var(--text-muted)',
  fontSize: 13,
  fontWeight: 600,
  letterSpacing: '0.04em',
  margin: '0 0 8px',
  textTransform: 'uppercase',
}
const subject: CSSProperties = { color: 'var(--text)', fontSize: 15, margin: '0 0 8px' }
const subjectLabel: CSSProperties = { color: 'var(--text-muted)', fontSize: 13, marginRight: 6 }
const emailFrame: CSSProperties = { borderRadius: 8, overflow: 'hidden' }
const card: CSSProperties = {
  border: '1px solid var(--border)',
  borderRadius: 8,
  marginBottom: 12,
  padding: '24px 16px',
  textAlign: 'center',
}
const icon: CSSProperties = { display: 'block', margin: '0 auto 16px' }
const notice: CSSProperties = { color: 'var(--text-muted)', padding: 24, textAlign: 'center' }
