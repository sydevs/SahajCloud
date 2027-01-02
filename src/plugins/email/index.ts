/**
 * Email plugin: the production adapter, the non-production transports, the envelope `From`
 * addresses, the template renderer, and the branding of mail to managers and to the public.
 *
 * Templates live in `src/emails/`; all email glue lives here in the plugin.
 */

export { MAIL_DAILY_SHARES } from './dailyShares'
export { isQuotaError, resendAdapter } from './resendAdapter'
export { buildSmtpTransportOptions, warnEmailDisabled } from './smtp'

export { renderEmail } from './render'
export { MANAGER_EMAIL_FROM, USER_EMAIL_FROM } from './senders'
export { EMAIL_ICON_TONES, emailIconUrl } from './icons'
export type { EmailIcon, EmailIconColour } from './icons'
export {
  CARD_BACKGROUND,
  DEFAULT_EMAIL_PROJECT,
  getEmailBrand,
  getSeekerEmailBrand,
  PROJECT_PURPOSE,
} from './brand'
export type { EmailBrand } from './brand'
