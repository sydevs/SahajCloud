import type { Metadata } from 'next'

import { notFound } from 'next/navigation'
import { createLocalReq, getPayload } from 'payload'

import { isFeedbackOpen } from '@/lib/eventVerification/communityFeedback'
import { loadRegistrantContext } from '@/lib/notifications/registrantContext'
import { verifyFeedbackToken } from '@/lib/registrations/feedbackLinks'
import { getProjectEmailIcon } from '@/plugins/access'
import { getEmailBrand } from '@/plugins/email'

import config from '@payload-config'

import { FeedbackForm } from './FeedbackForm'
import { VerificationCard } from '../../_components/VerificationCard'

export const metadata: Metadata = {
  title: 'Event feedback — Sahaj Atlas',
  // Token-gated, per-recipient page — keep it out of search indexes.
  robots: { index: false, follow: false },
}

const BRAND = 'sahaj-atlas' as const

/**
 * Logged-out post-event feedback landing page: the
 * signed token in `?token=` is the sole access gate — missing/tampered 404s;
 * expired gets a friendly card; valid shows the confirm/deny question. The
 * vote is written only on the explicit button POST.
 */
export default async function RegistrationFeedbackPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; vote?: string }>
}) {
  const { token = '', vote } = await searchParams
  const payload = await getPayload({ config })
  const brand = getEmailBrand(BRAND)
  const iconSrc = getProjectEmailIcon(BRAND)

  const result = await verifyFeedbackToken(token, payload.secret)
  if (result.status === 'invalid') notFound()

  if (result.status === 'expired') {
    return (
      <VerificationCard
        brand={brand}
        iconSrc={iconSrc}
        tone="warning"
        title="This link has expired"
        message="This feedback link is no longer valid — thank you anyway!"
      />
    )
  }

  const registration = await payload
    .findByID({
      collection: 'user-submissions',
      id: result.claims.submissionId,
      depth: 0,
      overrideAccess: true,
    })
    .catch(() => null)
  if (!registration) notFound()

  const context = await loadRegistrantContext(await createLocalReq({}, payload), registration)

  // A class deleted or trashed since is closed too.
  if (!context || !isFeedbackOpen(context.event)) {
    return (
      <VerificationCard
        brand={brand}
        iconSrc={iconSrc}
        tone="warning"
        title="Feedback closed"
        message="This listing is no longer collecting feedback — it has since been verified by a coordinator or taken down."
      />
    )
  }

  // An answer already on file is *not* a dead end — the form shows what was
  // recorded and offers to flip it. Reloading the emailed link used to land on
  // "Already recorded", which is the least useful moment to take the choice
  // away: realising you misclicked is exactly why you'd come back.
  const existingVote =
    registration.eventFeedback === 'confirmed' || registration.eventFeedback === 'denied'
      ? registration.eventFeedback
      : null

  return (
    <FeedbackForm
      brand={brand}
      iconSrc={iconSrc}
      token={token}
      eventTitle={context.event.title || 'this class'}
      initialVote={vote === 'confirmed' || vote === 'denied' ? vote : null}
      existingVote={existingVote}
    />
  )
}
