import type { LoginMailArgs } from './types'

import { createElement } from 'react'

import { SignInLinkEmail } from '@/emails/SignInLinkEmail'
import { headerDisplayName, stripNewlines } from '@/lib/utilities/emailSafeText'
import { getEmailBrand, MANAGER_EMAIL_FROM, renderEmail } from '@/plugins/email'

/**
 * The sign-in mail. Nothing here is `managers`-specific: the template brands
 * itself from `project`, which `LoginCollectionConfig.project` resolves per
 * document.
 */
export function generateEmail({
  doc,
  project,
  signInUrl,
  validFor,
}: LoginMailArgs): Promise<{ html: string; text: string }> {
  return renderEmail(
    createElement(SignInLinkEmail, {
      name: doc.name || doc.email || '',
      project,
      signInUrl,
      validFor,
    }),
  )
}

/** @see generateEmail */
export function generateEmailSubject(_args: LoginMailArgs): string {
  // SahajCloud by name in every project: it is what the link opens, and the
  // product rides the `From` name.
  return stripNewlines('Your link to sign in to SahajCloud')
}

/**
 * Envelope `From`, not overridable.
 *
 * `MANAGER_EMAIL_FROM` is the sender for mail to an account holder, and every
 * collection this plugin can serve is an auth collection — so there is no
 * second audience to choose between. Payload's own auth mail takes the adapter
 * default instead; this project sets a sender per send, because Resend drops a
 * send from an unverified domain (#790).
 */
export function emailFrom(project: LoginMailArgs['project'], via?: string): string {
  const product = getEmailBrand(project).productName
  // "Anton Smith via Sahaj Atlas": the person who asked, on our verified sender.
  return `${headerDisplayName(via ? `${via} via ${product}` : product)} <${MANAGER_EMAIL_FROM}>`
}
