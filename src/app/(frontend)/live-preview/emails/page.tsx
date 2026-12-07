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
 * Live Preview panel of the atlas translations' Emails tab. Registrant mail is
 * sent from this server, so no consumer site could show it. Hosted on the
 * admin's origin for the reason `live-preview-unavailable` is: the CSP
 * `frame-src` admits it and the session cookie reaches the rendering endpoint.
 */
export default function EmailsLivePreviewPage() {
  return <EmailsLivePreview brand={getEmailBrand(BRAND)} iconSrc={getProjectEmailIcon(BRAND)} />
}
