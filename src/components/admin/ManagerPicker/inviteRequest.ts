import type { InviteByEmailResponse } from '@/collections/Managers/endpoints/inviteByEmail'

import { refusalMessage } from '../helpers/payloadListFetcher'

/** What the picker does with an answer from `POST /api/managers/invite-by-email`. */
export type InviteOutcome = InviteByEmailResponse | { status: 'refused'; message: string }

const FAILED = 'This person could not be invited. Please try again.'

/**
 * Ask the server to find, or with `name` create, the account an address
 * belongs to.
 *
 * No `locale`: the endpoint's gate resolves no per-locale role
 * (`docs/rules/access.md`, "What a check with no locale means").
 */
export async function requestInvite(email: string, name?: string): Promise<InviteOutcome> {
  const response = await fetch('/api/managers/invite-by-email', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, name }),
  }).catch(() => null)
  const body: unknown = await response?.json().catch(() => null)
  if (response?.ok && body && typeof body === 'object' && 'status' in body) {
    return body as InviteByEmailResponse
  }
  return { status: 'refused', message: refusalMessage(body) ?? FAILED }
}
