import type {
  MailingListAdapter,
  MailingListConfig,
  MailingListResult,
  SubscribeArgs,
} from '../types'

import { postJson, providerError } from '../http'
import { probeCredentials } from '../probe'
import { statusFailure } from '../types'

/**
 * Subscribe one address to a Brevo list.
 *
 * **Always single opt-in**: Brevo's double opt-in needs a template id and redirect
 * URL the generic provider trio does not carry, so this never returns `pending`
 * and `doubleOptIn` is not rendered. `updateEnabled` makes a repeat a no-op.
 */
async function subscribeBrevo(args: SubscribeArgs): Promise<MailingListResult> {
  const { config, email, name, locale, source, signal } = args

  const listId = Number(config.listId)
  if (!Number.isInteger(listId)) {
    return {
      ok: false,
      code: 'provider_rejected',
      message: 'The Brevo list id must be a number.',
      retryable: false,
    }
  }

  const response = await postJson('https://api.brevo.com/v3/contacts', {
    headers: { 'api-key': config.apiKey ?? '' },
    body: {
      email,
      listIds: [listId],
      updateEnabled: true,
      attributes: {
        ...(name ? { FIRSTNAME: name } : {}),
        ...(locale ? { LANGUAGE: locale } : {}),
        ...(source ? { SOURCE: source } : {}),
      },
    },
    signal,
  })
  if ('code' in response) return response

  if (response.ok) return { ok: true, status: 'subscribed' }

  const detail = await readError(response)

  // Brevo reports a blocklisted contact rather than silently re-adding it. It
  // is the same promise Mailchimp's compliance state carries, under its own
  // name, and it is terminal for the same reason.
  if (/blocklist|blacklist|unsubscrib/i.test(detail)) {
    return { ok: false, code: 'previously_unsubscribed', message: detail, retryable: false }
  }

  return statusFailure(response.status, detail)
}

/**
 * Brevo's error body, as one sentence. A `code` with no `message` beside it is
 * dropped for the status line: an opaque `invalid_parameter` names nothing an
 * operator can act on.
 */
function readError(response: Response): Promise<string> {
  return providerError<{ code?: unknown; message?: unknown }>(response, 'Brevo', (body) =>
    typeof body.message === 'string' ? [body.code, body.message] : [],
  )
}

/** Read the named list back. Brevo's list id is numeric, so that is checked first. */
async function verifyBrevo(config: MailingListConfig, signal: AbortSignal): Promise<string | null> {
  const listId = config.listId ?? ''
  if (!Number.isInteger(Number(listId))) return 'the Brevo list id must be a number.'

  return probeCredentials(
    `https://api.brevo.com/v3/contacts/lists/${encodeURIComponent(listId)}`,
    { 'api-key': config.apiKey ?? '' },
    signal,
  )
}

export const brevoAdapter: MailingListAdapter = {
  subscribe: subscribeBrevo,
  verifyCredentials: verifyBrevo,
}
