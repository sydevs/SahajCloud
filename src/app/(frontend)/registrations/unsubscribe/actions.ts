'use server'

import type { UnsubscribeOutcome } from './UnsubscribeCard'

import { getPayload } from 'payload'

import { readSubmissionValue } from '@/collections/UserSubmissions/submissionData'
import { appendLogEntry } from '@/lib/atomicWrites/appendLogEntry'
import type { LocaleCode } from '@/lib/locales'
import { readUnsubscribeToken } from '@/lib/registrations/unsubscribeToken'
import { resolveEmailStrings } from '@/lib/translations/emailStrings'

import config from '@payload-config'

/**
 * Server Action backing the "Unsubscribe" button. Re-validates the token (never
 * trust the client), sets `remindersUnsubscribedAt` on the registration — which
 * stops the reminder job, without touching the registration itself — and returns
 * a localized outcome. The mutation lives only here (POST); opening the page
 * (GET) never unsubscribes, so an email link-scanner can't trigger it.
 *
 * Setting the flag when it's already set is a harmless no-op, so a replayed link
 * is safe. The token names one registration and is HMAC-signed, so it can't be
 * forged or altered to affect another.
 */
export async function unsubscribeAction(
  _prev: UnsubscribeOutcome | null,
  formData: FormData,
): Promise<UnsubscribeOutcome> {
  const token = typeof formData.get('token') === 'string' ? (formData.get('token') as string) : ''
  const payload = await getPayload({ config })

  const result = await readUnsubscribeToken(token, payload.secret)
  if (result.status !== 'valid') {
    // A tampered/forged submission — no registration to localize against.
    const english = await resolveEmailStrings({ payload })
    return {
      tone: 'error',
      title: english.unsubscribe_error_title,
      message: english.unsubscribe_error_message,
    }
  }

  try {
    const registration = await payload.findByID({
      collection: 'user-submissions',
      id: result.claims.submissionId,
      depth: 0,
      overrideAccess: true,
    })
    const strings = await resolveEmailStrings({
      payload,
      // `locale` is a `submissionData` pair on this collection, not a column —
      // `deliverRegistration` reads it the same way. Do not add a column for it.
      locale: (readSubmissionValue(registration.submissionData, 'locale') ??
        null) as LocaleCode | null,
    })

    // Two writes of one fact, for two readers: `unsubscribedAt` is the column
    // the reminder sweep filters on (a JSON log is no cheap `where`), and the
    // log entry is what a manager reads. The column is deliberately generic, so
    // a future subscribe-type unsubscribe reuses it.
    if (!registration.unsubscribedAt) {
      const now = new Date().toISOString()
      await payload.update({
        collection: 'user-submissions',
        id: registration.id,
        data: { unsubscribedAt: now },
        overrideAccess: true,
      })
      await appendLogEntry({
        payload,
        collection: 'user-submissions',
        id: registration.id,
        entry: {
          at: now,
          type: 'unsubscribe',
          key: 'reminders',
          cells: { activity: 'Unsubscribed from reminders' },
        },
      })
    }

    return {
      tone: 'success',
      title: strings.unsubscribe_done_title,
      message: strings.unsubscribe_done_message,
    }
  } catch (error) {
    payload.logger.warn({
      msg: 'unsubscribe page: failed to unsubscribe',
      submissionId: result.claims.submissionId,
      error: error instanceof Error ? error.message : String(error),
    })
    const english = await resolveEmailStrings({ payload })
    return {
      tone: 'error',
      title: english.unsubscribe_error_title,
      message: english.unsubscribe_error_message,
    }
  }
}
