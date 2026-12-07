import type { ProjectSlug } from '@/payload-types'

/**
 * Resend tags: name/value pairs a send carries, which Resend hands back on
 * every webhook event about that message. A responsibility email carries who it
 * went to and who assigned the work, so a bounce can tell someone who can fix
 * the address (`./emailBounce.ts`).
 *
 * The writer and the reader live here together because the names are a
 * contract between them and nothing else checks it.
 *
 * ⚠ **Resend refuses the whole send over a malformed tag**: a name or value may
 * hold ASCII letters, digits, `_` and `-` only, at most 256 characters.
 */
export interface EmailTag {
  name: string
  value: string
}

const RESPONSIBILITY_KIND = 'responsibility'

const clean = (value: number | string) =>
  String(value)
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .slice(0, 256)

/** The tags a responsibility email is sent with. */
export function responsibilityTags({
  assigner,
  manager,
  project,
}: {
  assigner?: number | string | null
  manager: number | string
  project: ProjectSlug
}): EmailTag[] {
  return [
    { name: 'kind', value: RESPONSIBILITY_KIND },
    { name: 'manager', value: clean(manager) },
    { name: 'project', value: clean(project) },
    ...(assigner == null ? [] : [{ name: 'assigner', value: clean(assigner) }]),
  ]
}

/** A responsibility email's tags, read back from a webhook event. */
export interface ResponsibilityTags {
  assigner: null | number
  manager: number
  project: string
}

/** Read a webhook event's tags back, or `null` for any other kind of email. */
export function readResponsibilityTags(
  tags: Record<string, string> | undefined,
): null | ResponsibilityTags {
  if (tags?.kind !== RESPONSIBILITY_KIND) return null
  const manager = Number(tags.manager)
  if (!Number.isInteger(manager)) return null
  const assigner = Number(tags.assigner)
  return {
    assigner: Number.isInteger(assigner) && assigner > 0 ? assigner : null,
    manager,
    project: tags.project ?? '',
  }
}
