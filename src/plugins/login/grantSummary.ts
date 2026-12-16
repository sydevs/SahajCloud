import type { CollectionSlug, Field, Payload, PayloadRequest, Where } from 'payload'

import { flattenAllFields } from 'payload'

import { buildInstallModel } from '@/components/admin/InstallGuide/installModel'
import type { AppStatus, InstallIssue } from '@/emails/ResponsibilityEmail'
import { getCanonicalUrl } from '@/lib/atlas/ownerPages'
import { descendantRegionIds, getRegionTree } from '@/lib/atlas/regionTree'
import { appQuietSince } from '@/lib/clients/appReport'
import { primaryPageUrl } from '@/lib/clients/site'
import { drawnOnMapWhere } from '@/lib/events/mapVisibility'
import { computeCommunityVerdict } from '@/lib/eventVerification/communityFeedback'
import { DEFAULT_LOCALE, getLocaleLabel } from '@/lib/locales'
import {
  addressOneLine,
  scheduleOneLine,
  seekerContactLines,
} from '@/lib/notifications/eventDetails'
import { findManagerForRegion, managerDisplayName } from '@/lib/notifications/recipients'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'
import { relationId } from '@/lib/utilities/relationId'
import { hostOf } from '@/lib/utilities/url'
import type { Client, Event, ProjectSlug, Region } from '@/payload-types'
import {
  getJoinProject,
  getProjectCollections,
  getProjectSlugs,
  getRoleLabel,
  getRoleProject,
  getRoleSlugs,
  hydrateLocalizedRoles,
  rankLocalesByRoleCount,
} from '@/plugins/access'
import { DEFAULT_EMAIL_PROJECT } from '@/plugins/email'

/**
 * What an invitation can honestly say about the access it grants.
 *
 * Two vocabularies: the account's `roles` and `type`, and the documents that
 * name it as a manager — the targets of the `managedPages`, `managedRegions`,
 * `managedEvents` and `managedClients` joins.
 *
 * ⚠ **Reads `managers` directly**, through `hydrateLocalizedRoles` and the
 * collection's join fields, so this is the one part of the login plugin that is
 * not generic over its served collection. No other collection it can serve has
 * per-locale roles or manager joins.
 */
export interface LocaleGrant {
  /** The locale's display label, not its code. */
  locale: string
  /** Role labels, as the admin panel spells them. */
  roles: string[]
  /** The same roles' slugs, in the same order — what the email words each by. */
  slugs: string[]
}

/** One managed document, as the responsibility email lists it. */
export interface ResponsibilityItem {
  id: number | string
  title: string
  /** Its public page, or `null` while it has none — an unpublished event. */
  url: null | string
  /** What the email says about it. Read only when `describe` is set. */
  details?: ItemDetails
}

/** A region manager a reader can write to, named with the region they look after. */
interface RegionContact {
  email: string
  name: string
  region: string
}

/**
 * What the responsibility email says about one document, by kind.
 *
 * ⚠ **One email, not two.** Adopting a class used to send an invitation naming
 * it and nothing else, leaving the new contact person to open the admin to
 * find out what they had taken on — and a class the community had flagged
 * read like any other (#1120 decision 4). Everything the email needs about
 * the class is here instead.
 */
export type ItemDetails =
  | {
      kind: 'event'
      /** When it meets, one line, as the reminder email prints it. */
      schedule: string
      online: boolean
      /** The address, or the online link. */
      location: string
      /** Who a seeker can reach, as the public listing shows it, one line each. */
      seekers: string[]
      /** Attendees had reported it missing before it was given to this manager. */
      flagged: boolean
      /** Created in the save that named them, rather than handed over. */
      created: boolean
      /** The host its public page is on, or would be once published. */
      site: null | string
      /** Who to ask about a mistake: the nearest region manager who is not them, and their region. */
      regionManager: null | RegionContact
      /** Seekers sign up on the map, rather than on an external page. */
      registersOnline: boolean
      /** Why seekers cannot see it: never published, or unpublished for want of a check. */
      offMap: 'draft' | 'expired' | null
    }
  | {
      kind: 'region'
      /** Classes the map draws across the whole subtree, or `null` without a request to count with. */
      classCount: null | number
    }
  | {
      kind: 'website'
      /** The site's own host, or `null` before the Install tab has one. */
      domain: null | string
      /** What still stands between the site and a working map, in Install tab order; none once it works. */
      issues: InstallIssue[]
      /** The page the map is meant to be on, or `null` before the Install tab names one. */
      mapPage: null | string
    }
  | { kind: 'app'; status: AppStatus }
  | {
      kind: 'page'
      /** The page's path on the site, or `null` while it is unpublished. */
      webPath: null | string
    }

/** One kind of document the account is named on as a manager. */
export interface Responsibility {
  /** The collection the documents belong to. */
  collection: string
  /** The collection's plural label, e.g. `"Regions"`. */
  label: string
  /** The singular, e.g. `"Region"`, for a count of one. */
  singular: string
  /** Every one listed, alphabetically. */
  items: ResponsibilityItem[]
}

/** One project's part of what an account holds — the content of one invitation. */
export interface GrantSummary {
  /** The project this part belongs to, and so its brand. `undefined` takes the default. */
  project: ProjectSlug | undefined
  /** An admin holds everything, so no role list applies. */
  fullAccess: boolean
  /** Locales granting at least one of this project's roles, most roles first. */
  grants: LocaleGrant[]
  /** Each kind of this project's managed documents, in the collection's join order. */
  responsibilities: Responsibility[]
}

/**
 * What was assigned since the last invitation, as the queue stores it on the
 * manager (`pendingInvitation`). A summary given one lists only these — and only
 * those still held when it is read, so an assignment undone in the meantime is
 * not announced.
 */
export interface PendingInvitation {
  /** Role slugs added, per locale code. */
  roles?: Record<string, string[]>
  /** Document ids the manager was named on, per collection slug. */
  managed?: Record<string, (number | string)[]>
  /**
   * Document ids the manager held before this window and was taken off, per
   * collection slug — so putting them back announces nothing. Never listed.
   */
  released?: Record<string, (number | string)[]>
  /**
   * Of `managed`, the ids whose own creation named them — a class an assigner
   * added with them as its contact person, rather than one handed over.
   */
  created?: Record<string, (number | string)[]>
  /** The manager whose save assigned the most recent of them. */
  by?: number | string | null
}

/**
 * Every role's label by slug, built once.
 *
 * ⚠ Not `getRoleOptions`, which refuses a derived role and would throw here on
 * the full slug set. A stored value outside that set falls back to the slug
 * rather than throwing.
 */
const ROLE_LABELS = new Map(getRoleSlugs().map((slug) => [slug as string, getRoleLabel(slug)]))

/** The one collection whose grants this can describe. @see summarizeGrants */
export const MANAGERS_COLLECTION = 'managers'

/**
 * The manager joins declared among `fields`: which collection names a manager,
 * through which of its fields, and which of its documents count.
 *
 * Takes raw fields so the plugin can read them from the unsanitized config,
 * before Payload flattens anything. A polymorphic join (`collection` as an
 * array) is skipped — there is no one title field to list it by, and `managers`
 * declares none.
 */
export function managerJoins(
  fields: Field[],
): { collection: CollectionSlug; name: string; on: string; where?: Where }[] {
  return flattenAllFields({ fields }).flatMap((field) =>
    field.type === 'join' && typeof field.collection === 'string'
      ? [
          {
            collection: field.collection as CollectionSlug,
            name: field.name,
            on: field.on,
            where: field.where,
          },
        ]
      : [],
  )
}

/**
 * How the preview sign-in picker names one kind of managed document: the
 * singular for a count of one, the plural otherwise.
 */
export const responsibilityLabel = (responsibility: Responsibility): string =>
  responsibility.items.length === 1 ? responsibility.singular : responsibility.label

/**
 * Name the access a manager holds — roles per locale, and the documents naming
 * them — as one summary per project, in project order. Given `only`, just the
 * part of that listed there.
 *
 * ⚠ **One summary per project, because one invitation per project.** A brand,
 * an introduction and a heading can only speak for one product, so an Atlas
 * event and a We Meditate page assigned together are two emails. A role goes
 * with its own project. A document goes with its collection's project; a
 * collection in several (pages, in both We Meditate projects) goes with one the
 * account holds a role in, and otherwise the first. An account with nothing to
 * name gets one empty summary, for its current project if it is an admin.
 *
 * ⚠ **`req` is passed through `localeIsolatedReq`, and both halves matter.**
 * The roles read asks for `locale: 'all'`, and `createLocalReq` assigns
 * `req.locale` onto the object it is handed — so passing the caller's own
 * request would repoint the rest of their operation at `all` (#609). The copy also drops
 * `?locale=`, so these emails name each document's setup page rather than the caller's
 * language's (#1391).
 */
export async function summarizeGrants({
  collection,
  current,
  id,
  describe = false,
  only,
  payload,
  req,
  type,
}: {
  /** The served collection the id belongs to. @see MANAGERS_COLLECTION */
  collection: string
  /**
   * Also read what the email says about each document ({@link ItemDetails}).
   *
   * ⚠ **Off by default, because the other caller renders none of it.** The
   * preview sign-in picker summarises up to 25 accounts, one after another, to
   * print a single line each — a region-manager walk per class and a class
   * count per region there would be a page load's worth of work nothing
   * displays.
   */
  describe?: boolean
  /** The account's own current project, which an admin's empty summary keeps. */
  current?: ProjectSlug
  id: number | string
  /** List only these — what was assigned since the last invitation. */
  only?: PendingInvitation
  payload: Payload
  req?: PayloadRequest
  type: unknown
}): Promise<GrantSummary[]> {
  const fullAccess = type === 'admin'
  const empty: GrantSummary[] = [
    { project: fullAccess ? current : undefined, fullAccess, grants: [], responsibilities: [] },
  ]
  // ⚠ **The guard, not a tidiness check.** `hydrateLocalizedRoles` reads
  // `managers` by id, so for any other served collection this would name a
  // stranger's roles.
  if (collection !== MANAGERS_COLLECTION) return [{ ...empty[0]!, project: current }]

  const isolated = req ? localeIsolatedReq(req) : undefined
  const managed = await readManaged(payload, id, isolated, only, describe)
  // An admin holds every role, so none is worth naming — but the regions and
  // events naming them are still theirs to look after.
  const held = fullAccess ? {} : await hydrateLocalizedRoles(payload, id, isolated)
  const roles = narrowRoles(held, only)

  const roleProject = (role: string) => getRoleProject(role as Parameters<typeof getRoleProject>[0])
  const heldProjects = new Set(Object.values(held).flat().map(roleProject))

  const parts = new Map<
    ProjectSlug,
    { roles: Record<string, string[]>; responsibilities: Responsibility[] }
  >()
  const part = (project: ProjectSlug) => {
    if (!parts.has(project)) parts.set(project, { roles: {}, responsibilities: [] })
    return parts.get(project)!
  }

  for (const [locale, slugs] of Object.entries(roles)) {
    for (const slug of slugs) {
      const project = roleProject(slug)
      if (project) (part(project).roles[locale] ??= []).push(slug)
    }
  }
  for (const { collection: slug, join, responsibility } of managed) {
    const candidates = getProjectSlugs().filter((project) =>
      (getProjectCollections(project) as string[]).includes(slug),
    )
    // A collection in no project — `clients` is restricted — goes with the
    // project of the role its listing derives, so a service is a Sahaj Atlas
    // invitation rather than the default brand's.
    const project =
      candidates.find((candidate) => heldProjects.has(candidate)) ??
      candidates[0] ??
      getJoinProject(join) ??
      DEFAULT_EMAIL_PROJECT
    part(project).responsibilities.push(responsibility)
  }

  if (parts.size === 0) return empty
  return getProjectSlugs().flatMap((project) => {
    const found = parts.get(project)
    if (!found) return []
    return [
      {
        project,
        fullAccess,
        grants: rankLocalesByRoleCount(found.roles).map((locale) => ({
          locale: getLocaleLabel(locale),
          roles: (found.roles[locale] ?? []).map((role) => ROLE_LABELS.get(role) ?? role),
          slugs: found.roles[locale] ?? [],
        })),
        responsibilities: found.responsibilities,
      },
    ]
  })
}

/** The held roles, cut down to the pending ones when there is a pending set. */
function narrowRoles(
  held: Record<string, string[]>,
  only: PendingInvitation | undefined,
): Record<string, string[]> {
  if (!only) return held
  return Object.fromEntries(
    Object.entries(only.roles ?? {})
      .map(([locale, added]) => [
        locale,
        (held[locale] ?? []).filter((role) => added.includes(role)),
      ])
      .filter(([, kept]) => kept.length > 0),
  )
}

/**
 * The documents naming this manager, one entry per `managers` join field — or,
 * given a pending set, the ones in it that still do.
 *
 * Driven by the joins rather than a list of slugs, so a collection that gains a
 * manager relationship — and so a join here — is listed without an edit.
 */
async function readManaged(
  payload: Payload,
  id: number | string,
  req: PayloadRequest | undefined,
  only: PendingInvitation | undefined,
  describe: boolean,
): Promise<{ collection: CollectionSlug; join: string; responsibility: Responsibility }[]> {
  const found = []
  const describer = describe ? itemDescriber({ managerId: id, only, payload, req }) : null

  for (const join of managerJoins(payload.collections[MANAGERS_COLLECTION].config.fields)) {
    const ids = only?.managed?.[join.collection]
    if (only && !ids?.length) continue

    const config = payload.collections[join.collection].config
    const titleField = config.admin?.useAsTitle ?? 'id'

    const { docs } = await payload.find({
      collection: join.collection,
      // `in` matches a hasMany `managers` and a single `manager` alike, and
      // re-checking it is what drops an assignment undone since it was queued.
      // The join's own `where` too, so a document it does not count — an app's
      // key, on `managedClients` — is never announced.
      where: {
        and: [
          { [join.on]: { in: [id] } },
          ...(join.where ? [join.where] : []),
          ...(ids ? [{ id: { in: ids } }] : []),
        ],
      },
      pagination: false,
      sort: titleField,
      depth: 0,
      // The email's copy is English, so its titles are too, falling back where
      // a localized title was never written in English.
      locale: DEFAULT_LOCALE,
      overrideAccess: true,
      req,
    })

    const items: ResponsibilityItem[] = (
      await Promise.all(
        docs.map(async (doc) => {
          const record = doc as unknown as Record<string, unknown>
          // A finished event keeps its page for late visitors, but it is over —
          // nothing to look after.
          if (record.verificationStage === 'finished') return []
          const title = record[titleField]
          const details = await describer?.(join.collection, record)
          return [
            {
              id: doc.id,
              title: typeof title === 'string' && title.trim() ? title : 'Untitled',
              url: typeof record.webUrl === 'string' ? record.webUrl : null,
              ...(details ? { details } : {}),
            },
          ]
        }),
      )
    ).flat()
    if (items.length === 0) continue

    const { plural, singular } = config.labels ?? {}
    found.push({
      collection: join.collection,
      join: join.name,
      responsibility: {
        collection: join.collection,
        label: typeof plural === 'string' ? plural : join.collection,
        singular: typeof singular === 'string' ? singular : join.collection,
        items,
      },
    })
  }

  return found
}

/**
 * Reads {@link ItemDetails} for one listing's documents. A region manager is
 * looked up once per region, however many classes sit in it.
 */
function itemDescriber({
  managerId,
  only,
  payload,
  req,
}: {
  managerId: number | string
  only: PendingInvitation | undefined
  payload: Payload
  /** Absent only where the caller holds no request; the counts and the site need one. */
  req: PayloadRequest | undefined
}): (collection: string, record: Record<string, unknown>) => Promise<ItemDetails | undefined> {
  const regionManagers = new Map<number, Promise<null | RegionContact>>()
  const regionManager = (regionId: number) => {
    if (!regionManagers.has(regionId)) {
      regionManagers.set(
        regionId,
        findManagerForRegion(payload, regionId, {
          excludeManagerId: Number(managerId),
          req,
        }).then((found) =>
          found?.manager.email
            ? {
                email: found.manager.email,
                name: managerDisplayName(found.manager),
                region: found.regionName,
              }
            : null,
        ),
      )
    }
    return regionManagers.get(regionId)!
  }
  const created = (collection: string, id: unknown) =>
    (only?.created?.[collection] ?? []).map(String).includes(String(id))

  return async (collection, record) => {
    switch (collection) {
      case 'events':
        return describeEvent(record as unknown as Event, {
          created: created('events', record.id),
          regionManager,
          req,
        })
      case 'regions':
        return {
          kind: 'region',
          classCount: req ? await countClasses(record as unknown as Region, req) : null,
        }
      case 'clients':
        return describeClient(record as unknown as Client)
      case 'pages':
        return {
          kind: 'page',
          webPath: typeof record.webPath === 'string' ? record.webPath : null,
        }
      default:
        return undefined
    }
  }
}

/**
 * What a contact person needs to know about a class they have just been given.
 *
 * ⚠ **The lines are composed here, not taken from `buildEventEmailDetails`.**
 * That builder's only query counts recent registrations, which this email does
 * not print.
 *
 * `seekers` reads the public contact, not `manager`: the two are separate
 * fields, and the email says what a seeker sees so a mismatch between them is
 * visible to the one person who would notice it.
 *
 * `flagged` reads the stored vote tally rather than the stage: by the time this
 * runs the adoption has already moved the class to `verified`, so `denied` is
 * no longer there to read, and the denials that put it there are. It re-runs
 * the verdict that unpublished it, because a bare denial count would tell a
 * manager a listing nobody ever took down was off the map.
 */
async function describeEvent(
  event: Event,
  {
    created,
    regionManager,
    req,
  }: {
    created: boolean
    regionManager: (regionId: number) => Promise<null | RegionContact>
    req: PayloadRequest | undefined
  },
): Promise<ItemDetails> {
  const online = event.eventType === 'online'
  const regionId = relationId(event.region)
  // Unpublished, any URL under its region's canonical owner names the host: the root's will do.
  const url =
    event.webUrl ?? (req ? await getCanonicalUrl(req, regionId, '/').catch(() => null) : null)

  return {
    kind: 'event',
    schedule: scheduleOneLine(event.schedule),
    online,
    location: online ? (event.onlineUrl ?? '') : addressOneLine(event.address ?? {}),
    seekers: seekerContactLines(event),
    flagged: computeCommunityVerdict({
      confirmations: event.systemMeta?.communityFeedback?.confirmations ?? 0,
      denials: event.systemMeta?.communityFeedback?.denials ?? 0,
    }).denied,
    created,
    site: url ? hostOf(url) : null,
    regionManager: regionId === null ? null : await regionManager(regionId),
    registersOnline: event.registrationMode !== 'external',
    offMap:
      event._status === 'published'
        ? null
        : event.verificationStage === 'expired'
          ? 'expired'
          : 'draft',
  }
}

/** The classes the map draws across a region's whole subtree. */
async function countClasses(region: Region, req: PayloadRequest): Promise<number> {
  const { chainById } = await getRegionTree(req)
  const { totalDocs } = await req.payload.count({
    collection: 'events',
    overrideAccess: true,
    req,
    where: {
      and: [
        { region: { in: descendantRegionIds(chainById, region.id) } },
        drawnOnMapWhere(new Date()),
      ],
    },
  })
  return totalDocs
}

/**
 * A website's host, the page the map belongs on, and what its install still needs, or whether an
 * app's map has been opened — read off
 * the same model as the Install tab's banners, so the email and the tab cannot disagree.
 */
function describeClient(client: Client): ItemDetails {
  if (client.type === 'app') {
    const { appReport } = client
    const status = !appReport
      ? 'waiting'
      : appQuietSince(appReport, new Date())
        ? 'quiet'
        : 'working'
    return { kind: 'app', status }
  }
  const domain = client.site?.domain?.trim() || null
  const { problems, situation } = buildInstallModel({
    embedMetadata: client.embedMetadata,
    site: client.site,
    pages: client.canonical?.pages,
    track: null,
  })
  const issues: InstallIssue[] =
    situation === 'waiting' || situation === 'failed' ? [situation] : problems
  return { kind: 'website', domain, issues, mapPage: primaryPageUrl(client.site) }
}
