/**
 * The component schemas the custom endpoints' `custom.openapi` operations
 * reference by `$ref`. payload-oapi documents each operation where it is
 * declared but has no per-endpoint home for a shared component, so
 * `adjustGeneratedSpec` adds these to the generated document
 * (`openapiOptions.ts`).
 */

import { wixRouteResponse, wixSitemapEntry } from '@/endpoints/atlas/wix/contract'
import { ROUTING_MODES } from '@/lib/clients/canonical'
import { EMBED_MODES, MAX_MOUNT_KEY_LENGTH } from '@/lib/clients/embedMetadata'
import { LOCALES } from '@/lib/locales'
import { fromZod } from '@/lib/openapi/operations'

type OpenAPISchemaObject = Record<string, unknown>

/**
 * Lecture player-data subtitle map: `{ [localeCode]: subtitleFileUrl }`.
 * Distinct from the inline caption-data shape in `src/lib/utilities/subtitles.ts`
 * (which is what Videos / Lessons / Lecture authoring fields store).
 * Keys are constrained to the known `LOCALES` codes via
 * `propertyNames: { enum: ... }` (JSON Schema 2020-12 / OpenAPI 3.1 —
 * advisory for most validators, but Scalar renders the constraint).
 * Values are declared as URL-formatted strings (`format: 'uri'` is also
 * advisory but documents intent).
 */
const lectureSubtitleUrlsSchema: OpenAPISchemaObject = {
  type: 'object',
  description: 'Map of locale code to subtitle URL.',
  propertyNames: {
    enum: LOCALES.map((l) => l.code),
  },
  additionalProperties: {
    type: 'string',
    format: 'uri',
  },
}

/**
 * Hand-authored schemas the endpoints' `custom.openapi` operations reference.
 *
 * Keep `LecturePlayerData` in lockstep with the matching type in
 * `src/lib/lectures/lectureShape.ts` and the shapers in
 * `src/collections/Lectures/endpoints/forAudience.ts` /
 * `src/collections/Meditations/endpoints/lectures.ts` — kept in sync by hand
 * (the `api-explorer.int.spec.ts` shape test that used to enforce this was
 * removed in the #434 audit). `additionalProperties: false` keeps the shape
 * tight so accidental fields are rejected.
 */
export const CUSTOM_ENDPOINT_SCHEMAS: Record<string, OpenAPISchemaObject> = {
  /**
   * Response shape for `GET /api/audiences/for-user`. Sorted ascending so
   * the body is byte-stable across calls.
   */
  AudienceIdList: {
    type: 'object',
    additionalProperties: false,
    required: ['audiences'],
    properties: {
      audiences: {
        type: 'array',
        items: { type: 'integer' },
      },
    },
  },
  LecturePlayerData: {
    type: 'object',
    additionalProperties: false,
    required: [
      'id',
      'hlsUrl',
      'thumbnailUrl',
      'subtitles',
      'startTime',
      'stopTime',
      'duration',
      'fullLectureId',
      'userChoices',
    ],
    properties: {
      id: { type: 'integer' },
      title: { type: ['string', 'null'] },
      hlsUrl: { type: 'string' },
      thumbnailUrl: { type: ['string', 'null'] },
      subtitles: lectureSubtitleUrlsSchema,
      startTime: { type: 'number' },
      stopTime: { type: ['number', 'null'] },
      duration: { type: ['number', 'null'] },
      fullLectureId: { type: ['integer', 'null'] },
      userChoices: {
        type: 'array',
        description:
          'User choices this lecture belongs to, for client-side filter pills. ' +
          '`title` is localized to the request locale. Empty when the lecture ' +
          'has no user choices assigned.',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'title'],
          properties: {
            id: { type: 'integer' },
            title: { type: ['string', 'null'] },
          },
        },
      },
    },
  },
  /**
   * Flat, card-ready meditation returned by `GET /api/lectures/{id}/related-meditations`.
   * Keep in lockstep with `MeditationCardData` in `src/lib/meditations/meditationShape.ts` —
   * the shaper drops any meditation missing `title` / `durationMinutes` / a thumbnail URL,
   * so those three are always present (non-null); `narratorName` is best-effort (nullable).
   * `additionalProperties: false` keeps the shape tight so no other Meditation field leaks.
   */
  MeditationCardData: {
    type: 'object',
    additionalProperties: false,
    required: ['id', 'title', 'durationMinutes', 'thumbnailUrl', 'narratorName'],
    properties: {
      id: { type: 'integer' },
      title: { type: 'string' },
      durationMinutes: { type: 'number' },
      thumbnailUrl: { type: 'string' },
      narratorName: { type: ['string', 'null'] },
    },
  },
  /**
   * Trimmed song doc returned by `GET /api/meditations/{id}/songs`. `url` is the
   * virtual R2 file URL; `tags` is an array of song-tag IDs (depth: 0). Keep in
   * lockstep with the allowlist in `src/collections/Meditations/endpoints/songs.ts`.
   * `additionalProperties: false` keeps the shape tight so no other Song field leaks.
   */
  MeditationSong: {
    type: 'object',
    additionalProperties: false,
    required: ['id'],
    properties: {
      id: { type: 'integer' },
      title: { type: ['string', 'null'] },
      url: { type: ['string', 'null'] },
      tags: {
        type: 'array',
        items: { type: 'integer' },
      },
    },
  },
  /** GeoJSON Point; `coordinates` is `[longitude, latitude]` (lon-first axis order). */
  GeoJsonPoint: {
    type: 'object',
    required: ['type', 'coordinates'],
    properties: {
      type: { type: 'string', enum: ['Point'] },
      coordinates: {
        type: 'array',
        description: '[longitude, latitude]',
        items: { type: 'number' },
        minItems: 2,
        maxItems: 2,
      },
    },
  },
  /**
   * One feature in `GET /api/events/geojson`. `geometry` is a Point when the
   * event's coordinates were selected and set, else `null`. `properties` is the
   * selected/populated event document verbatim — its field set is driven by the
   * request's `select`/`populate`/`depth`, so it's an open object.
   */
  EventFeature: {
    type: 'object',
    required: ['type', 'id', 'geometry', 'properties'],
    properties: {
      type: { type: 'string', enum: ['Feature'] },
      id: { type: 'integer' },
      geometry: { oneOf: [{ $ref: '#/components/schemas/GeoJsonPoint' }, { type: 'null' }] },
      properties: {
        type: 'object',
        additionalProperties: true,
        description:
          'The selected/populated event document verbatim (field set varies by select/populate/depth).',
      },
    },
  },
  /**
   * `GET /api/events/geojson` response: a GeoJSON FeatureCollection plus Payload
   * pagination metadata as foreign members (the same fields `GET /api/events`
   * returns alongside `docs`).
   */
  EventFeatureCollection: {
    type: 'object',
    required: ['type', 'features'],
    properties: {
      type: { type: 'string', enum: ['FeatureCollection'] },
      features: { type: 'array', items: { $ref: '#/components/schemas/EventFeature' } },
      totalDocs: { type: 'integer' },
      limit: { type: 'integer' },
      totalPages: { type: 'integer' },
      page: { type: 'integer' },
      pagingCounter: { type: 'integer' },
      hasPrevPage: { type: 'boolean' },
      hasNextPage: { type: 'boolean' },
      prevPage: { type: ['integer', 'null'] },
      nextPage: { type: ['integer', 'null'] },
    },
  },
  /**
   * `POST /api/clients/report` request body. The enums are sourced from the
   * collection's own constants, so adding an embed mode or routing mode updates
   * the spec for free rather than drifting from the Zod schema in
   * `src/collections/Clients/endpoints/report.ts`.
   */
  ClientEmbedReportRequest: {
    type: 'object',
    additionalProperties: false,
    required: [
      'origin',
      'pathname',
      'mode',
      'topLevel',
      'urlWritable',
      'paramPersisted',
      'routing',
    ],
    properties: {
      origin: {
        type: 'string',
        maxLength: MAX_MOUNT_KEY_LENGTH,
        description:
          'Bare origin of the host page, e.g. `https://sahajayoga.nl`. No path, query or fragment.',
      },
      pathname: {
        type: 'string',
        maxLength: MAX_MOUNT_KEY_LENGTH,
        description:
          'Path of the host page, e.g. `/locatelessons`. No query string or fragment — the one ' +
          'exception is a WordPress default permalink, `?p=<digits>`, which is kept because such ' +
          'sites cannot name their page any other way.',
      },
      mode: {
        type: 'string',
        enum: [...EMBED_MODES],
        description:
          '`iframe` when the widget is running inside a frame it did not create, ' +
          '`inline` when it rendered directly into the host document.',
      },
      topLevel: {
        type: 'boolean',
        description: 'Whether the widget is running in the top-level browsing context.',
      },
      urlWritable: {
        type: 'boolean',
        description: 'Whether the widget can write to the host page’s URL.',
      },
      paramPersisted: {
        type: 'boolean',
        description: 'Whether a written URL parameter survived a reload of the host page.',
      },
      routing: {
        type: 'string',
        enum: [...ROUTING_MODES],
        description: 'How the widget encodes its state into that URL. There is no `hash` option.',
      },
    },
  },
  /** `POST /api/clients/report` success body. */
  ClientEmbedReportResponse: {
    type: 'object',
    additionalProperties: false,
    required: ['ok', 'mounts', 'updated'],
    properties: {
      ok: { type: 'boolean', enum: [true] },
      mounts: {
        type: 'integer',
        description: 'Distinct mounts stored for this service after the merge.',
      },
      updated: {
        type: 'boolean',
        description: 'False when the report repeated a recent, identical observation.',
      },
    },
  },
  /** One `<link rel="alternate">` row from `GET /api/atlas/seo`. */
  AtlasSeoAlternate: {
    type: 'object',
    additionalProperties: false,
    required: ['hreflang', 'href'],
    properties: {
      hreflang: {
        type: 'string',
        // The CMS locale set, which is the *superset* this can draw from. The
        // effective list is operator-configured on the `sy-atlas-config`
        // global, so it is runtime data and this statically-built spec cannot
        // name it — read `alternates` to see what a given page actually offers.
        enum: [...LOCALES.map((l) => l.code), 'x-default'],
        description:
          'An enabled atlas locale, or `x-default` — which points at the bare, ' +
          'locale-free canonical rather than at English. The enabled set is ' +
          'configured by an operator and can change without a deploy; this enum ' +
          'is the superset it is drawn from.',
      },
      href: { type: 'string', format: 'uri' },
    },
  },
  /** One rung of the region ancestry, root first. */
  AtlasSeoBreadcrumb: {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'route', 'url'],
    properties: {
      name: { type: 'string' },
      route: { type: 'string', description: 'Atlas route for that rung, e.g. `/gb/london`.' },
      url: {
        type: ['string', 'null'],
        description:
          'Canonical URL for that rung. Resolved per rung, because ownership is ' +
          'per-subtree — `/gb` and `/gb/greater-london` can be different domains. ' +
          '`null` when no owner can publish one.',
      },
    },
  },
  /** A postal address, plus the one-line rendering most hosts display. */
  AtlasSeoAddress: {
    type: 'object',
    additionalProperties: false,
    required: [
      'venueName',
      'street',
      'room',
      'city',
      'region',
      'postCode',
      'country',
      'latitude',
      'longitude',
      'oneLine',
    ],
    properties: {
      venueName: { type: ['string', 'null'] },
      street: { type: ['string', 'null'] },
      room: { type: ['string', 'null'] },
      city: { type: ['string', 'null'] },
      region: { type: ['string', 'null'] },
      postCode: { type: ['string', 'null'] },
      country: { type: ['string', 'null'] },
      latitude: { type: ['number', 'null'] },
      longitude: { type: ['number', 'null'] },
      oneLine: {
        type: 'string',
        description: '`street, room, city, region, country postCode` — blank parts dropped.',
      },
    },
  },
  /** When a class happens, in renderable and machine-readable form. */
  AtlasSeoSchedule: {
    type: 'object',
    additionalProperties: false,
    required: [
      'oneLine',
      'startDate',
      'endDate',
      'timezone',
      'recurrence',
      'weekdays',
      'endTime',
      'inactive',
    ],
    properties: {
      oneLine: {
        type: 'string',
        description:
          'e.g. `Every week on Saturday at 9:26 AM`. Empty for a dormant class, ' +
          'which by definition has no active schedule.',
      },
      startDate: { type: ['string', 'null'], format: 'date-time' },
      endDate: {
        type: ['string', 'null'],
        format: 'date-time',
        description: 'End of the final occurrence; `null` for an open-ended recurrence.',
      },
      timezone: { type: ['string', 'null'], description: 'IANA zone for the wall-clock times.' },
      recurrence: { type: ['string', 'null'], enum: ['DAILY', 'WEEKLY', 'MONTHLY', null] },
      weekdays: {
        type: 'array',
        items: { type: 'string', enum: ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] },
        description: 'Empty unless the class recurs weekly.',
      },
      endTime: { type: ['string', 'null'], description: '`HH:MM` local end time, when declared.' },
      inactive: { type: 'boolean', description: 'True for a dormant class.' },
    },
  },
  /** An image, ready for `og:image` or an `<img>` in the rendered children. */
  AtlasSeoImage: {
    type: 'object',
    additionalProperties: false,
    required: ['url', 'alt'],
    properties: {
      url: { type: 'string', format: 'uri' },
      alt: { type: ['string', 'null'] },
    },
  },
  /** One class in a region's listing. */
  AtlasSeoEventCard: {
    type: 'object',
    additionalProperties: false,
    required: ['id', 'route', 'url', 'title', 'schedule', 'address', 'online'],
    properties: {
      id: { type: 'integer' },
      route: { type: ['string', 'null'], description: 'e.g. `/gb/london/1204`.' },
      url: { type: ['string', 'null'], description: 'Canonical URL for that route.' },
      title: { type: 'string' },
      schedule: { type: 'string', description: 'One-line schedule.' },
      address: { type: 'string', description: 'One-line address; empty for an online class.' },
      online: { type: 'boolean' },
    },
  },
  /** Body content for an event route. */
  AtlasSeoEventContent: {
    type: 'object',
    additionalProperties: false,
    required: [
      'title',
      'languages',
      'schedule',
      'address',
      'onlineUrl',
      'website',
      'paragraphs',
      'images',
    ],
    properties: {
      title: { type: 'string' },
      languages: {
        type: 'array',
        items: { type: 'string' },
        description: 'ISO 639-1 codes the class is conducted in.',
      },
      schedule: { $ref: '#/components/schemas/AtlasSeoSchedule' },
      address: {
        oneOf: [{ $ref: '#/components/schemas/AtlasSeoAddress' }, { type: 'null' }],
        description: '`null` for an online class.',
      },
      onlineUrl: { type: ['string', 'null'] },
      website: { type: ['string', 'null'] },
      paragraphs: {
        type: 'array',
        items: { type: 'string' },
        description:
          'The description as plain text, one entry per block, ready to wrap in ' +
          'your own markup. **No HTML is emitted** — a consumer that echoes this ' +
          'into a template without a sanitizer is safe by construction.',
      },
      images: { type: 'array', items: { $ref: '#/components/schemas/AtlasSeoImage' } },
    },
  },
  /** Body content for a region route. */
  AtlasSeoRegionContent: {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'subtitle', 'level', 'events', 'eventCount'],
    properties: {
      name: { type: 'string' },
      subtitle: { type: ['string', 'null'] },
      level: { type: 'string', enum: ['country', 'region', 'city', 'venue'] },
      events: {
        type: 'array',
        items: { $ref: '#/components/schemas/AtlasSeoEventCard' },
        description:
          'Classes in this region **and every region beneath it**, so a city page ' +
          'includes classes at its shared venues. Capped at 50.',
      },
      eventCount: {
        type: 'integer',
        description: 'The true total, which `events` may be capped below.',
      },
    },
  },
  /**
   * The body content of the atlas landing page — `content` when `type` is `root`.
   *
   * `additionalProperties: false` is load-bearing here, not tidiness: an
   * event's `content` also carries a `paragraphs` array, so an open shape would
   * match two branches of `AtlasSeoResponse.content`'s `oneOf` and a strict
   * validator would reject a correct event response.
   */
  AtlasSeoRootContent: {
    type: 'object',
    additionalProperties: false,
    required: ['paragraphs'],
    properties: {
      paragraphs: {
        type: 'array',
        items: { type: 'string' },
        description:
          'The landing page’s description as plain-text blocks — the same shape an ' +
          'event’s `content.paragraphs` uses, so one renderer serves both. Empty ' +
          'when no description has been written in this locale.',
      },
    },
  },
  /**
   * `GET /api/atlas/seo` success body. Keep in lockstep with `AtlasSeoResponse`
   * in `src/endpoints/responseTypes.ts` — a discriminated union on `type`, so a
   * consumer narrows once and gets that variant's content shape rather than a
   * flat object half of whose fields are null on any given route.
   */
  AtlasSeoResponse: {
    type: 'object',
    required: [
      'type',
      'id',
      'route',
      'locale',
      'title',
      'description',
      'canonical',
      'alternates',
      'openGraph',
      'jsonLd',
      'breadcrumbs',
      'content',
    ],
    properties: {
      type: { type: 'string', enum: ['root', 'region', 'event'] },
      id: {
        type: ['integer', 'null'],
        description: 'The document’s id, or `null` on a root route, which names no document.',
      },
      route: {
        type: 'string',
        description:
          'The normalized route this answer describes — the document’s own path, ' +
          'so a legacy or stale prefix is answered with the route it should use. ' +
          '`/` for the atlas root, whichever bare view route you asked about.',
      },
      locale: { type: 'string' },
      title: {
        type: 'string',
        description:
          'The document’s own name — a region’s is qualified by its country, since ' +
          'region names collide across the tree. On a root route it is the landing ' +
          'page’s own seeded title, or, in a locale carrying none, that locale’s ' +
          'own name for the atlas rather than the English one. ' +
          'Append your own site name; we ' +
          'compose no prose, because nothing here is translated and an invented ' +
          'sentence would be English in somebody else’s `<head>`.',
      },
      description: {
        type: ['string', 'null'],
        description:
          'Plain-text meta description, bounded to ~160 characters. `null` on a ' +
          'region route — a region carries no description in the CMS — and `null` on ' +
          'a root route in any locale carrying no landing description of its own, ' +
          'rather than the English one. For an event with no description of its own, this ' +
          'falls back to its schedule and address, which are data rather than prose.',
      },
      canonical: {
        type: ['string', 'null'],
        description:
          'The document’s own `webUrl`, read and never recomputed, and locale-free. ' +
          'On a root route it is your own verified embed page, with no route ' +
          'appended. `null` when no owning client can publish one.',
      },
      alternates: {
        type: 'array',
        items: { $ref: '#/components/schemas/AtlasSeoAlternate' },
        description: 'The widget’s locales plus `x-default`. Empty when there is no canonical.',
      },
      openGraph: {
        type: 'object',
        additionalProperties: { type: 'string' },
        description:
          'Open Graph properties keyed by their `property` attribute, so you can ' +
          'emit them in a loop. `og:site_name` is absent — you know what site you ' +
          'are, and we don’t.',
      },
      jsonLd: {
        type: 'string',
        description:
          'A complete JSON-LD document, already serialized and escaped for direct ' +
          'embedding in `<script type="application/ld+json">`. `<`, `>`, `&` and ' +
          'the two Unicode line separators are escaped here, once, so a ' +
          'CMS-authored string containing `</script>` or `<!--` cannot break out. ' +
          'Emit it verbatim.',
      },
      breadcrumbs: {
        type: 'array',
        items: { $ref: '#/components/schemas/AtlasSeoBreadcrumb' },
        description:
          'Region ancestry, root first, ending at this page. Empty on a root route, ' +
          'which has no ancestry.',
      },
      content: {
        oneOf: [
          { $ref: '#/components/schemas/AtlasSeoRootContent' },
          { $ref: '#/components/schemas/AtlasSeoRegionContent' },
          { $ref: '#/components/schemas/AtlasSeoEventContent' },
        ],
        description:
          'Keyed by `type`: the landing page’s paragraphs, a region’s listing, or ' +
          'an event’s facts.',
      },
    },
  },
  /** One `<url>` element from `GET /api/atlas/sitemap`. */
  AtlasSitemapUrl: {
    type: 'object',
    required: ['loc', 'lastmod', 'route'],
    properties: {
      loc: {
        type: 'string',
        description:
          'The canonical URL to publish — byte-identical to the `canonical` that ' +
          '`GET /api/atlas/seo` returns for the `route` beside it, because both are ' +
          'the document’s own `webUrl`, read rather than recomputed.',
      },
      lastmod: {
        type: 'string',
        format: 'date-time',
        description: 'When the document was last edited — its `updatedAt`.',
      },
      route: {
        type: 'string',
        description:
          'The atlas route this URL is of, e.g. `/nl/amsterdam` — the `?atlas=` value ' +
          'to pass back to `GET /api/atlas/seo`.',
      },
    },
  },
  /**
   * `GET /api/atlas/sitemap` success body. Keep in lockstep with
   * `AtlasSitemapResponse` in `src/endpoints/responseTypes.ts`.
   */
  AtlasSitemapResponse: {
    type: 'object',
    required: ['generated', 'urls'],
    properties: {
      generated: {
        type: 'string',
        format: 'date-time',
        description: 'When this answer was built.',
      },
      urls: {
        type: 'array',
        items: { $ref: '#/components/schemas/AtlasSitemapUrl' },
        description:
          'Every URL this client owns, ascending by `route`. Empty — not a 404 — when ' +
          'the client owns no region subtree. Unpaginated.',
      },
    },
  },
  // Both Wix bodies, from the handlers' own contract (`wix/contract.ts`).
  AtlasWixRouteResponse: fromZod(wixRouteResponse) as OpenAPISchemaObject,
  AtlasWixSitemapEntry: fromZod(wixSitemapEntry) as OpenAPISchemaObject,
  /**
   * Shape of 4xx response bodies emitted by the custom endpoints. Zod errors
   * use `{ errors: ZodIssue[] }` (each issue has at minimum `message` + `path`);
   * framesByNarrator's 404 emits `{ errors: [{ message }] }`. Both flow through
   * this schema — `path` is declared optional to cover the narrator-not-found
   * case.
   */
  ErrorResponse: {
    type: 'object',
    required: ['errors'],
    properties: {
      errors: {
        type: 'array',
        items: {
          type: 'object',
          required: ['message'],
          properties: {
            message: { type: 'string' },
            path: {
              type: 'array',
              items: { type: ['string', 'integer'] },
            },
            code: { type: 'string' },
          },
        },
      },
    },
  },
}
