import type { Metadata } from 'next'

import { getProjectEmailIcon } from '@/plugins/access'
import { getEmailBrand } from '@/plugins/email'

import { EmailsLivePreview } from './EmailsLivePreview'

/** A panel inside the admin, never a page to index. */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
  title: 'Email preview — Sahaj Atlas',
}

const BRAND = 'sahaj-atlas' as const

/**
 * The Live Preview panel of the atlas translations' Emails tab: every registrant
 * email and the unsubscribe page, drawn from the words in the form as they are
 * typed. Registrant mail is sent from this server, so no consumer site could
 * show it.
 *
 * Hosted here, on the admin's own origin, for the reason
 * `live-preview-unavailable` is: the CSP `frame-src` already admits it, and the
 * admin's session cookie reaches the endpoint that renders the emails.
 */
export default function EmailsLivePreviewPage() {
  return <EmailsLivePreview brand={getEmailBrand(BRAND)} iconSrc={getProjectEmailIcon(BRAND)} />
}
