import type { PayloadRequest } from 'payload'

import type { Manager } from '@/payload-types'

/** The account an address belongs to: its id, its name, and whether an admin deactivated it. */
export interface ManagerByEmail {
  id: number
  name: string
  type: Manager['type']
}

/**
 * The accounts these addresses belong to, keyed by the lowercased address.
 * The class import matches a roster this way, and the pickers' invite endpoint
 * asks for one address.
 *
 * ⚠ **Keyed on the lowercased address, because Payload is.** An auth collection
 * lowercases `email` on write, so a caller comparing case-sensitively finds
 * nobody and goes on to create a duplicate the unique index then refuses.
 */
export async function findManagersByEmail(
  req: PayloadRequest,
  emails: readonly string[],
): Promise<Map<string, ManagerByEmail>> {
  if (!emails.length) return new Map()

  const { docs } = await req.payload.find({
    collection: 'managers',
    where: { email: { in: [...emails] } },
    // `email` is unique, so each address is one row or none.
    pagination: false,
    depth: 0,
    overrideAccess: true,
    select: { email: true, name: true, type: true },
    req,
  })

  return new Map(
    (docs as Manager[]).flatMap((manager) =>
      manager.email
        ? [
            [
              manager.email.toLowerCase(),
              { id: manager.id, name: manager.name, type: manager.type },
            ] as const,
          ]
        : [],
    ),
  )
}
