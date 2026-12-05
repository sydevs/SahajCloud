import { Link, Text } from 'react-email'

import type { RegistrationEmailDetails } from '@/lib/notifications/registrationDetails'
import type { EmailStrings } from '@/lib/translations/emailStrings'
import { createTranslator } from '@/lib/translations/translator'
import type { EmailBrand } from '@/plugins/email'

import { brandLinkColor, EmailLayout, EventItinerary, styles } from './EmailLayout'

export interface SessionReminderEmailProps {
  /** Registrant's display name. */
  name: string
  /** Branding for the client service the registration came through. */
  brand: EmailBrand
  /** Localized chrome, pre-resolved — a template never queries. */
  strings: EmailStrings
  /** Event facts for the single upcoming occurrence (via `buildReminderEmailDetails`). */
  details: RegistrationEmailDetails
  /** Signed unsubscribe link for this registration. */
  unsubscribeUrl: string
}

/**
 * Registrant-facing reminder, sent ~24h before a session.
 *
 * The confirmation's itinerary for the *single next* occurrence, with no ICS
 * (the confirmation delivered the calendar) and an unsubscribe link that stops
 * further reminders for this registration.
 */
export function SessionReminderEmail({
  name,
  brand,
  strings,
  details,
  unsubscribeUrl,
}: SessionReminderEmailProps) {
  const t = createTranslator(strings)

  return (
    <EmailLayout
      brand={brand}
      heading={strings.reminder_heading}
      previewText={t('reminder_subject', { event: details.eventTitle })}
      footer={
        <>
          {strings.reminder_footer_reason}
          <br />
          <Link href={unsubscribeUrl} style={{ color: brandLinkColor(brand.colors) }}>
            {strings.unsubscribe_cta}
          </Link>
        </>
      }
    >
      <Text style={styles.paragraph}>{t('reminder_intro', { name })}</Text>
      <EventItinerary brand={brand} details={details} strings={strings} />
    </EmailLayout>
  )
}
