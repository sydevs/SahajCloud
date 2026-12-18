import type { CollectionSlug, Payload, RequiredDataFromCollectionSlug, TypedUser } from 'payload'

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

import { vi } from 'vitest'

import { ALLOWED_PARENT_LEVELS } from '@/collections/Regions/regionLevels'
import type { MapPageRecord } from '@/lib/clients/verification'
import { EVENT_MACHINE } from '@/lib/eventVerification/machine'
import { fetchNirmalaVidyaVideo } from '@/lib/lectures/nirmalaVidyaApi'
import type { LocaleCode } from '@/lib/locales'
import { withActor } from '@/lib/stateMachine/actor'
import { subtleSystemNodeLabel } from '@/lib/subtleSystem'
import type {
  AppCard,
  Narrator,
  Image,
  Meditation,
  Song,
  Album,
  Frame,
  Manager,
  Client,
  UserChoice,
  SubtleSystemNode,
  SongTag,
  Audience,
  Page,
  Lesson,
  File,
  Video,
  Author,
  Lecture,
  Event,
  Region,
  RoleSlug,
} from '@/payload-types'

/**
 * The manager-specific role subset.
 *
 * `@/payload-types` exports only the combined `RoleSlug` — all seven roles, which
 * the access plugin injects into the generated JSON schema — so this is derived
 * from the collection's own `roles` field and tracks it automatically.
 */
type ManagerRole = NonNullable<Manager['roles']>[number]

/**
 * Overrides for `dummyUser`, a hand-built mock auth user, not a real document.
 * Manager roles are **localized**: at runtime they arrive as a per-locale record
 * (an absent key is no roles), while Payload generates a flat array, and an
 * intersection would add to that array rather than replace it — hence the `Omit`.
 */
type DummyUserOverrides = Partial<Omit<Manager, 'roles'> | Omit<Client, 'roles'>> & {
  roles?: RoleSlug[] | Partial<Record<LocaleCode, RoleSlug[]>>
}

/**
 * Fixture overrides: every field optional, at every depth.
 *
 * `Partial<Doc>` relaxes only the *top* level, so a group or an array row owed
 * that subtree's required keys in full, including the ones the collection fills
 * from `defaultValue` anyway (~40 of #606 Phase 2's errors).
 *
 * An unknown property, or a real one at the wrong type, still errors at any depth
 * — that is the point (#606: it is how `level: 'center'` outlived the rename).
 * Unions distribute, so a relationship keeps accepting a bare id; no date reaches
 * the object branch, since Payload generates every date field as an ISO `string`.
 */
export type FixtureOverrides<T> = T extends (infer U)[]
  ? FixtureOverrides<U>[]
  : T extends object
    ? { [K in keyof T]?: FixtureOverrides<T[K]> }
    : T

/**
 * Checks a factory's `create` payload, then hands it over at the type
 * `payload.create` wants.
 *
 * Payload derives that `data` type from the generated *output* doc, so fields it
 * fills itself are still demanded on input (`slug`, `userChoices.type`, …), and an
 * omitted one pushes the call onto the draft-create overload — the baffling
 * "Property 'draft' is missing". Hence the partial; Payload validates the rest.
 *
 * Every field a test does pass must still be a real field at a valid type: a stale
 * enum literal like `level: 'center'` fails here, not 7 minutes into CI (#606).
 */
export function createData<TSlug extends CollectionSlug>(
  data: FixtureOverrides<RequiredDataFromCollectionSlug<TSlug>>,
): RequiredDataFromCollectionSlug<TSlug> {
  return data as RequiredDataFromCollectionSlug<TSlug>
}

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const SAMPLE_FILES_DIR = path.join(__dirname, '../files')

/**
 * What a browser would send for each extension `createMediaImage` accepts.
 * `image/${ext}` derives `image/svg` and `image/jpg`, which nothing emits.
 *
 * Scoped to `images`. `createFrame` and `createFile` keep their own tables
 * because the `frames` and `files` allowlists carry video, audio and PDF and
 * neither accepts SVG, so one shared table would have to be keyed by
 * collection.
 */
export const IMAGE_MIMETYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
}

/**
 * Names a fixture upload so nothing else in the run can want that name. Payload
 * rewrites a requested name to the first free `-N` suffix, read from an upload
 * directory every suite shares — so a per-process counter cannot help: two
 * concurrent uploads pick the same suffix, and the loser trips `filename`'s index.
 */
function uniqueUploadName(sampleFile: string): string {
  const extension = path.extname(sampleFile)
  const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  return `${path.basename(sampleFile, extension)}-${token}${extension}`
}

/**
 * The shape Payload generates for a lexical `richText` field. Structurally
 * identical across collections, so one collection's field anchors it.
 */
export type LexicalContent = NonNullable<Page['content']>

/**
 * Creates minimal Lexical rich text content for testing
 *
 * The return type is annotated rather than inferred: without it `direction` and
 * `format` widen to `string` and the result is rejected by every `richText`
 * field it is assigned to (`'ltr'` vs `('ltr' | 'rtl') | null`) — 7 of #606
 * Phase 2's errors. The annotation contextually types the literal instead.
 *
 * @param text - The text content to include
 * @returns Lexical root structure compatible with PayloadCMS richText fields
 */
export function createTestLexicalContent(text: string = 'Test content'): LexicalContent {
  return {
    root: {
      type: 'root',
      children: [
        {
          type: 'paragraph',
          children: [{ type: 'text', text }],
          version: 1,
        },
      ],
      direction: 'ltr',
      format: '',
      indent: 0,
      version: 1,
    },
  }
}

/** Test data factory functions for creating test entities with payload.create() */
export const testData = {
  /** Create an app card with image relationship */
  async createAppCard(
    payload: Payload,
    overrides: FixtureOverrides<AppCard> = {},
  ): Promise<AppCard> {
    const uniqueId = Math.random().toString(36).substring(7)
    const { default: defaultOverrides, ...restOverrides } = overrides

    const defaultTitle = (defaultOverrides as { title?: string })?.title || `Test Card ${uniqueId}`

    // Create image for the card unless a default.image is already provided
    const providedImage = (defaultOverrides as { image?: number | object | null })?.image
    let imageId: number
    if (providedImage && typeof providedImage === 'number') {
      imageId = providedImage
    } else {
      const img = await testData.createMediaImage(payload, { alt: 'App card image' })
      imageId = img.id
    }

    return (await payload.create({
      collection: 'app-cards',
      data: createData<'app-cards'>({
        label: `Test Card ${uniqueId}`,
        type: 'standard',
        ...restOverrides,
        default: {
          title: defaultTitle,
          header: 'Test Header',
          textColor: 'black',
          image: imageId,
          // `default` is a nested group, so `createData`'s top-level `Partial`
          // does not reach inside it — and both of these are `required: true` with
          // a `defaultValue` in AppCards. Pass the collection's own declared
          // defaults, which is what Payload would have filled in anyway.
          aspectRatio: 'square',
          alignment: 'center',
          ...defaultOverrides,
        },
      }),
    })) as AppCard
  },

  /** Create a narrator */
  async createNarrator(payload: Payload, overrides = {}): Promise<Narrator> {
    return (await payload.create({
      collection: 'narrators',
      data: {
        name: 'Test Narrator',
        gender: 'male' as const,
        ...overrides,
      },
    })) as Narrator
  },

  /**
   * An image a meditation may name as its `thumbnail`. `mediaField({ tagName })`
   * refuses an untagged one on a create as well as an update (#1329), so the tag
   * lives here rather than at each fixture that wants one. `tags` is the point of
   * the helper, so it is not overridable.
   */
  async createMeditationThumbnail(
    payload: Payload,
    overrides = {},
    sampleFile = 'image-1050x700.jpg',
  ): Promise<Image> {
    return testData.createMediaImage(payload, { ...overrides, tags: ['meditation'] }, sampleFile)
  },

  /** Create image media using sample file */
  async createMediaImage(
    payload: Payload,
    overrides = {},
    sampleFile = 'image-1050x700.jpg',
  ): Promise<Image> {
    const filePath = path.join(SAMPLE_FILES_DIR, sampleFile)
    // A real Buffer, not a Uint8Array view: `canResizeImage` excludes
    // `image/svg+xml`, so `generateFileData` hands an SVG no `sharp` whatever
    // `buildConfig` holds, and the `probeImageSize` fallback that measures it
    // uses `Buffer`-only methods.
    const fileData = fs.readFileSync(filePath)
    const extension = path.extname(sampleFile).toLowerCase()
    const mimetype = IMAGE_MIMETYPES[extension]
    if (!mimetype) {
      throw new Error(
        `No IMAGE_MIMETYPES entry for ${extension} — ${sampleFile} is not an images fixture.`,
      )
    }
    const uploadName = uniqueUploadName(sampleFile)

    return (await payload.create({
      collection: 'images',
      data: {
        alt: 'Test image file',
        ...overrides,
      },
      file: {
        data: fileData,
        mimetype,
        name: uploadName,
        size: fileData.length,
      },
    })) as Image
  },

  /** Create an album with artwork image relationship */
  async createAlbum(payload: Payload, overrides: FixtureOverrides<Album> = {}): Promise<Album> {
    // Generate unique title to avoid collisions
    const uniqueId = Math.random().toString(36).substring(7)
    const defaultTitle = overrides.title || `Test Album ${uniqueId}`
    const defaultArtist = overrides.artist || 'Test Artist'

    // Create image for artwork unless already provided
    let artworkId = overrides.artwork
    if (!artworkId || typeof artworkId === 'object') {
      const img = await testData.createMediaImage(payload, { alt: 'Album artwork' })
      artworkId = img.id
    }

    return (await payload.create({
      collection: 'albums',
      data: createData<'albums'>({
        title: defaultTitle,
        artist: defaultArtist,
        artwork: artworkId,
        ...overrides,
      }),
    })) as Album
  },

  /**
   * Create a File using sample file
   * Note: Files collection accepts audio, video, PDF, and images (jpeg, png, webp)
   */
  async createFile(payload: Payload, overrides = {}, sampleFile = 'audio-42s.mp3'): Promise<File> {
    const filePath = path.join(SAMPLE_FILES_DIR, sampleFile)
    // A real Buffer: this can be a video, which Payload 3.90+ sniffs with
    // Buffer-only methods (see `createVideo`).
    const fileData = fs.readFileSync(filePath)

    // Determine MIME type based on extension
    const extension = path.extname(sampleFile).slice(1).toLowerCase()
    let mimetype: string
    if (extension === 'mp3') {
      mimetype = 'audio/mpeg'
    } else if (extension === 'wav') {
      mimetype = 'audio/wav'
    } else if (extension === 'mp4') {
      mimetype = 'video/mp4'
    } else if (extension === 'webm') {
      mimetype = 'video/webm'
    } else if (extension === 'mov') {
      mimetype = 'video/mpeg'
    } else if (extension === 'pdf') {
      mimetype = 'application/pdf'
    } else if (extension === 'jpg' || extension === 'jpeg') {
      mimetype = 'image/jpeg'
    } else if (extension === 'png') {
      mimetype = 'image/png'
    } else if (extension === 'webp') {
      mimetype = 'image/webp'
    } else if (extension === 'vtt') {
      mimetype = 'text/vtt'
    } else {
      mimetype = `audio/${extension}` // Default to audio
    }

    return (await payload.create({
      collection: 'files',
      data: {
        ...overrides,
      },
      file: {
        data: fileData,
        mimetype,
        name: sampleFile,
        size: fileData.length,
      },
    })) as File
  },

  /**
   * Create a meditation tag (upload collection with SVG icon)
   * Note: SVG files need Buffer (not Uint8Array) for detectSvgFromXml to work
   */
  async createUserChoice(
    payload: Payload,
    overrides: FixtureOverrides<UserChoice> = {},
    sampleFile = 'icon-test.svg',
  ): Promise<UserChoice> {
    const filePath = path.join(SAMPLE_FILES_DIR, sampleFile)
    const fileBuffer = fs.readFileSync(filePath)

    // Generate unique filename to avoid collisions
    const uniqueFilename = `${Date.now()}_${Math.random().toString(36).substring(7)}_${sampleFile}`

    // Generate unique title suffix if no title override provided
    const uniqueId = Math.random().toString(36).substring(7)
    const defaultTitle = overrides.title || `Test Choice ${uniqueId}`

    return (await payload.create({
      collection: 'user-choices',
      data: createData<'user-choices'>({
        title: defaultTitle,
        color: '#FF5733',
        ...overrides,
      }),
      file: {
        // Use Buffer directly - SVG detection requires Buffer.toString(encoding, start, end)
        data: fileBuffer,
        mimetype: 'image/svg+xml',
        name: uniqueFilename,
        size: fileBuffer.length,
      },
    })) as UserChoice
  },

  /**
   * Create a SubtleSystemNode (chakra/nadi metadata) along with a placeholder Page.
   *
   * Picks an unused slug from the closed 12-element enum each call to allow
   * multiple nodes per test. Pass `slug` in overrides to pin a specific value
   * (for example, when seeding a known node for backfill testing).
   */
  async createSubtleSystemNode(
    payload: Payload,
    deps: { page?: number } = {},
    overrides: FixtureOverrides<SubtleSystemNode> = {},
  ): Promise<SubtleSystemNode> {
    const NODE_SLUGS = [
      'mooladhara',
      'swadhistan',
      'nabhi',
      'void',
      'anahat',
      'vishuddhi',
      'agnya',
      'sahasrara',
      'kundalini',
      'pingala',
      'ida',
      'sushumna',
    ] as const

    let pageId = deps.page
    if (pageId === undefined) {
      const placeholder = await testData.createPage(payload)
      pageId = placeholder.id
    }

    let slug = (overrides.slug as (typeof NODE_SLUGS)[number] | undefined) ?? null
    if (!slug) {
      const existing = await payload.find({
        collection: 'subtle-system-nodes',
        select: { slug: true },
        limit: NODE_SLUGS.length,
        depth: 0,
      })
      const taken = new Set(existing.docs.map((d) => d.slug))
      const available = NODE_SLUGS.find((s) => !taken.has(s))
      if (!available) {
        throw new Error('No SubtleSystemNode slugs available — all 12 enum values are taken')
      }
      slug = available
    }

    return (await payload.create({
      collection: 'subtle-system-nodes',
      data: createData<'subtle-system-nodes'>({
        slug,
        name: subtleSystemNodeLabel(slug),
        page: pageId,
        ...overrides,
      }),
    })) as SubtleSystemNode
  },

  /**
   * Create a song tag (upload collection with SVG icon)
   * Note: SVG files need Buffer (not Uint8Array) for detectSvgFromXml to work
   */
  async createSongTag(
    payload: Payload,
    overrides: FixtureOverrides<SongTag> = {},
    sampleFile = 'icon-test.svg',
  ): Promise<SongTag> {
    const filePath = path.join(SAMPLE_FILES_DIR, sampleFile)
    const fileBuffer = fs.readFileSync(filePath)

    // Generate unique filename to avoid collisions
    const uniqueFilename = `${Date.now()}_${Math.random().toString(36).substring(7)}_${sampleFile}`

    // Generate unique title suffix if no title override provided
    const uniqueId = Math.random().toString(36).substring(7)
    const defaultTitle = overrides.title || `Test Song Tag ${uniqueId}`

    return (await payload.create({
      collection: 'song-tags',
      data: createData<'song-tags'>({
        title: defaultTitle,
        ...overrides,
      }),
      file: {
        // Use Buffer directly - SVG detection requires Buffer.toString(encoding, start, end)
        data: fileBuffer,
        mimetype: 'image/svg+xml',
        name: uniqueFilename,
        size: fileBuffer.length,
      },
    })) as SongTag
  },

  /**
   * Create an audience with optional progress ranges and/or country gate.
   * All fields are optional — omit a range to leave it unbounded. Omit
   * country to match all countries.
   */
  async createAudience(
    payload: Payload,
    overrides: FixtureOverrides<Audience> = {},
  ): Promise<Audience> {
    const uniqueId = Math.random().toString(36).substring(7)
    const defaultLabel = overrides.label || `Test Audience ${uniqueId}`

    return (await payload.create({
      collection: 'audiences',
      data: createData<'audiences'>({
        label: defaultLabel,
        ...overrides,
      }),
    })) as Audience
  },

  // Note: createImageTag, createPageTag, createVideoTag removed
  // These tags are now inline enum select values, not separate collections

  /**
   * Create a video with file upload
   * Note: In test environment without Cloudflare Stream, uses local storage
   */
  async createVideo(
    payload: Payload,
    overrides: FixtureOverrides<Video> = {},
    sampleFile = 'video-30s.mp4',
  ): Promise<Video> {
    const filePath = path.join(SAMPLE_FILES_DIR, sampleFile)
    // A real Buffer: Payload 3.90+ sniffs a video's container with Buffer-only
    // methods (`readUInt32BE` in `uploads/validateISOBaseMediaFile.ts`).
    const fileData = fs.readFileSync(filePath)

    // Determine MIME type based on extension
    const extension = path.extname(sampleFile).slice(1).toLowerCase()
    let mimetype: string
    if (extension === 'mp4') {
      mimetype = 'video/mp4'
    } else if (extension === 'webm') {
      mimetype = 'video/webm'
    } else if (extension === 'mov') {
      mimetype = 'video/quicktime'
    } else {
      mimetype = `video/${extension}`
    }

    // Generate unique title to avoid collisions
    const uniqueId = Math.random().toString(36).substring(7)
    const defaultTitle = overrides.title || `Test Video ${uniqueId}`

    return (await payload.create({
      collection: 'videos',
      data: createData<'videos'>({
        title: defaultTitle,
        tags: 'testimonial', // Default tag for required field (single select, not hasMany)
        ...overrides,
      }),
      file: {
        data: fileData,
        mimetype,
        name: sampleFile,
        size: fileData.length,
      },
    })) as Video
  },

  /**
   * Create a meditation with direct audio upload. `as` runs the create through
   * access control instead of over it. ⚠ `as.locale` is the REQUEST locale, kept
   * separate from the document's own `locale` field — a spec about who may write
   * which language needs them to differ, and `overrides.locale` sets both.
   */
  async createMeditation(
    payload: Payload,
    deps?: { narrator?: number; thumbnail?: null | number },
    overrides: FixtureOverrides<Meditation> = {},
    sampleFile = 'audio-42s.mp3',
    as?: {
      user: Parameters<Payload['create']>[0]['user']
      overrideAccess: boolean
      locale?: LocaleCode
    },
  ): Promise<Meditation> {
    const filePath = path.join(SAMPLE_FILES_DIR, sampleFile)
    // A real Buffer: Payload sniffs an `audio/mp4` or `audio/x-m4a` container
    // with `validateISOBaseMediaFile`, which uses Buffer-only methods.
    const fileData = fs.readFileSync(filePath)

    // `locale` is resolved once below, so it must not travel in the spread too.
    const { locale: requestLocale, ...createAs } = as ?? {}

    // Create dependencies if not provided
    let thumbnail = deps?.thumbnail
    let narrator = deps?.narrator

    // An explicit `null` is the audio-only first save the create screen makes,
    // so it must not fall through to a thumbnail of its own.
    if (thumbnail === undefined) {
      const thumbMedia = await testData.createMeditationThumbnail(
        payload,
        {
          alt: 'Meditation thumbnail',
          hidden: false, // Explicitly ensure it's not hidden
        },
        'image-1050x700.webp',
      ) // Use landscape image
      thumbnail = thumbMedia.id
    }

    if (!narrator) {
      const defaultNarrator = await testData.createNarrator(payload, { name: 'Test Narrator' })
      narrator = defaultNarrator.id
    }

    // Unique label keeps the upload filename / internal name collision-free.
    // `title` is now a virtual field, so a `title` override is mapped onto
    // `label` (the stored, queryable identifier) rather than written directly.
    const uniqueId = Math.random().toString(36).substring(7)
    const defaultLabel = `Test Meditation ${uniqueId}`

    return (await payload.create({
      collection: 'meditations',
      // locale option provides request-level locale context for join subqueries
      // that reference localized fields on other collections (for example, user-choices)
      locale: requestLocale || overrides.locale || 'en',
      data: createData<'meditations'>({
        label: overrides.label || overrides.title || defaultLabel,
        thumbnail: thumbnail,
        narrator: narrator,
        locale: overrides.locale || 'en',
        type: overrides.type || 'daily', // Default to 'daily' type
        ...overrides,
      }),
      file: {
        data: fileData,
        mimetype:
          path.extname(sampleFile).slice(1) === 'mp3'
            ? 'audio/mpeg'
            : `audio/${path.extname(sampleFile).slice(1)}`,
        name: sampleFile,
        size: fileData.length,
      },
      ...createAs,
    })) as Meditation
  },

  /**
   * Create song track using sample audio file
   * @param payload - Payload instance
   * @param overrides - Optional field overrides (including album)
   * @param sampleFile - Sample audio file to use
   */
  async createSong(
    payload: Payload,
    overrides: FixtureOverrides<Song> & { album?: number | Album } = {},
    sampleFile = 'audio-42s.mp3',
  ): Promise<Song> {
    const filePath = path.join(SAMPLE_FILES_DIR, sampleFile)
    // A real Buffer: Payload sniffs an `audio/mp4` or `audio/x-m4a` container
    // with `validateISOBaseMediaFile`, which uses Buffer-only methods.
    const fileData = fs.readFileSync(filePath)

    // Extract album from overrides or create a default one
    let albumId: number
    if (overrides.album) {
      albumId = typeof overrides.album === 'object' ? overrides.album.id : overrides.album
    } else {
      const defaultAlbum = await testData.createAlbum(payload, { title: 'Default Test Album' })
      albumId = defaultAlbum.id
    }

    // Generate unique title to avoid collisions
    const uniqueId = Math.random().toString(36).substring(7)
    const defaultTitle = overrides.title || `Test Song ${uniqueId}`

    // Prepare data without album (will add it separately to ensure correct type)
    const { album: _album, ...restOverrides } = overrides

    return (await payload.create({
      collection: 'songs',
      data: createData<'songs'>({
        title: defaultTitle,
        album: albumId,
        ...restOverrides,
      }),
      file: {
        data: fileData,
        mimetype:
          path.extname(sampleFile).slice(1) === 'mp3'
            ? 'audio/mpeg'
            : `audio/${path.extname(sampleFile).slice(1)}`,
        name: sampleFile,
        size: fileData.length,
      },
    })) as Song
  },

  /** Create frame with image file (default) or video file */
  async createFrame(
    payload: Payload,
    overrides = {},
    sampleFile = 'image-1050x700.jpg',
  ): Promise<Frame> {
    const filePath = path.join(SAMPLE_FILES_DIR, sampleFile)
    // A real Buffer: this can be a video, which Payload 3.90+ sniffs with
    // Buffer-only methods (see `createVideo`).
    const fileData = fs.readFileSync(filePath)

    // Get correct mimetype based on file extension
    const extension = path.extname(sampleFile).slice(1).toLowerCase()
    let mimetype: string
    if (['jpg', 'jpeg'].includes(extension)) {
      mimetype = 'image/jpeg'
    } else if (extension === 'png') {
      mimetype = 'image/png'
    } else if (extension === 'webp') {
      mimetype = 'image/webp'
    } else if (extension === 'gif') {
      mimetype = 'image/gif'
    } else if (extension === 'mp4') {
      mimetype = 'video/mp4'
    } else if (extension === 'webm') {
      mimetype = 'video/webm'
    } else if (extension === 'mov') {
      mimetype = 'video/quicktime'
    } else {
      mimetype = `image/${extension}`
    }

    return (await payload.create({
      collection: 'frames',
      data: {
        imageSet: 'male' as const,
        label: 'Test Frame',
        ...overrides,
      },
      file: {
        data: fileData,
        mimetype: mimetype,
        name: sampleFile,
        size: fileData.length,
      },
    })) as Frame
  },

  /**
   * Create a manager with default roles. `roles` takes a flat array, stored against
   * English, or a per-locale record, each locale written in turn —
   * `{ fr: ['web-translator'] }` is the non-English-only manager in #665's report.
   */
  async createManager(
    payload: Payload,
    overrides: FixtureOverrides<Omit<Manager, 'roles'>> & {
      roles?: ManagerRole[] | Partial<Record<LocaleCode, ManagerRole[]>> | null
    } = {},
  ) {
    const testEmail = `test_${Date.now()}_${Math.random().toString(36).substring(7)}`

    // Roles are LOCALIZED, so a per-locale object has to be written one locale at
    // a time — a single create only ever stores the locale it was created at.
    // Writing only `roles.en` makes the manager in #665's bug report, roles in a
    // non-English locale only, unconstructible, so no suite can reach that defect.
    const { roles, ...fields } = overrides
    const rolesByLocale: Partial<Record<LocaleCode, ManagerRole[]>> = Array.isArray(roles)
      ? { en: roles }
      : (roles ?? {})

    const [firstLocale, ...remainingLocales] = Object.keys(rolesByLocale) as LocaleCode[]
    const createLocale: LocaleCode = firstLocale ?? 'en'

    const manager = await payload.create({
      collection: 'managers',
      locale: createLocale,
      data: createData<'managers'>({
        name: 'Test Manager',
        email: `${testEmail}@example.com`,
        // No password: `loginPlugin` sets `disableLocalStrategy`, so `create`
        // skips password registration and Payload stores nothing (#840).
        type: 'manager', // Default to 'manager' type
        ...fields,
        roles: rolesByLocale[createLocale] ?? [],
      }),
    })

    for (const locale of remainingLocales) {
      await payload.update({
        collection: 'managers',
        id: manager.id,
        locale,
        data: { roles: rolesByLocale[locale] ?? [] },
      })
    }

    // `collection` last: the access-control mocks in `tests/AGENTS.md`
    // require the discriminator, so it must not be spreadable-away.
    return { ...manager, collection: 'managers' as const }
  },

  /**
   * Create an API client with specific permissions
   * @param payload - Payload instance
   * @param managerId - Manager user ID (required)
   * @param overrides - Optional field overrides
   */
  async createClient(
    payload: Payload,
    managerId: number,
    overrides: FixtureOverrides<Client> = {},
  ) {
    const client = await payload.create({
      collection: 'clients',
      data: createData<'clients'>({
        label: 'Test Client',
        managers: [managerId],
        primaryContact: managerId,
        enableAPIKey: true,
        enabled: true, // `Clients.enabled` is the key's switch
        ...overrides,
      }),
    })

    return { ...client, collection: 'clients' as const }
  },

  /** One map page's record in `canonical.pages`, as a check that loaded it writes it. */
  mapPageRecord(args: {
    domain: string
    mount: string
    routing: 'path' | 'query'
    locale?: string
  }): MapPageRecord {
    const at = '2026-08-18T00:00:00.000Z'
    const { domain, mount, routing, locale } = args
    return {
      verified: {
        domain,
        mount,
        widgetVersion: 2,
        at,
        ...(locale ? { locale, base: mount, home: null } : {}),
      },
      failureCount: 0,
      attempts: [],
      routingProbe: { at, verdict: routing, failedAttempts: 0 },
    }
  },

  /** Create a page */
  async createPage(payload: Payload, overrides: FixtureOverrides<Page> = {}): Promise<Page> {
    // Generate unique title to avoid slug collisions
    const uniqueId = Math.random().toString(36).substring(7)
    const defaultTitle = `Test Page ${uniqueId}`

    return (await payload.create({
      collection: 'pages',
      data: createData<'pages'>({
        title: overrides.title || defaultTitle,
        tags: [],
        content: {
          root: {
            type: 'root',
            children: [
              {
                type: 'paragraph',
                version: 1,
                children: [
                  {
                    type: 'text',
                    version: 1,
                    text: 'Test content',
                    format: 0,
                    detail: 0,
                    mode: 'normal',
                    style: '',
                  },
                ],
              },
            ],
            direction: 'ltr',
            format: '',
            indent: 0,
            version: 1,
          },
        },
        ...overrides,
      }),
    })) as Page
  },

  /**
   * Create a lesson with panels. `meditation` accepts a bare id (shorthand for a
   * meditation link) or an explicit `{ relationTo, value }` wrapper — pass
   * `{ relationTo: 'videos', value: id }` to link a video instead. Both normalize
   * to the polymorphic shape the field stores.
   */
  async createLesson(
    payload: Payload,
    overrides: Omit<FixtureOverrides<Lesson>, 'meditation'> & {
      meditation?: number | Lesson['meditation']
    } = {},
  ): Promise<Lesson> {
    // Create a default meditation if not provided
    // Note: Lessons collection filters meditations by type='lesson'
    let meditation = overrides.meditation
    if (meditation == null) {
      const defaultMeditation = await testData.createMeditation(payload, undefined, {
        type: 'lesson',
      })
      meditation = defaultMeditation.id
    }
    const meditationRel =
      typeof meditation === 'number'
        ? { relationTo: 'meditations' as const, value: meditation }
        : meditation

    // Icon is required - create a default image if not provided
    let icon = overrides.icon
    if (!icon) {
      const iconImage = await testData.createMediaImage(payload)
      icon = iconImage.id
    }

    // Use provided panels or create default panels
    const panelsData = overrides.panels || [
      {
        title: 'Test Lesson Title',
        text: 'Test intro text',
      },
    ]

    const lessonData: any = {
      title: overrides.title || 'Test Lesson',
      unit: overrides.unit || 'Unit 1',
      step: overrides.step || 1,
      panels: panelsData,
      meditation: meditationRel,
      introAudio: overrides.introAudio || undefined,
      article: overrides.article || undefined,
      icon,
    }

    const lesson = (await payload.create({
      collection: 'lessons',
      data: lessonData,
      depth: 0, // Prevent auto-population of relationships
    })) as Lesson

    return lesson
  },

  /** Create an author */
  async createAuthor(payload: Payload, overrides: FixtureOverrides<Author> = {}): Promise<Author> {
    return (await payload.create({
      collection: 'authors',
      data: createData<'authors'>({
        name: 'Test Author',
        ...overrides,
      }),
    })) as Author
  },

  /**
   * Create a lecture, with every field the `populateFromNirmalaVidya` hook would
   * fill. The hook still runs, so a spec calling this stubs the API client with
   * vi.mock('@/lib/lectures/nirmalaVidyaApi', ...) at the top of the file — without
   * it, `fetchNirmalaVidyaVideo` reaches the real service over the network.
   */
  async createLecture(
    payload: Payload,
    deps?: { thumbnail?: number },
    overrides: FixtureOverrides<Lecture> = {},
  ): Promise<Lecture> {
    // Refused rather than left to the doc comment: an unmocked spec would make a
    // live call to Nirmala Vidya from the test lane.
    if (!vi.isMockFunction(fetchNirmalaVidyaVideo)) {
      throw new Error(
        "createLecture needs vi.mock('@/lib/lectures/nirmalaVidyaApi', ...) in the spec: its `nirmalVidyaVimeoUrl` makes `populateFromNirmalaVidya` call the real service.",
      )
    }
    // Thumbnail is an optional editor override — only set it when the caller asks.
    const thumbnail = deps?.thumbnail
    // Generate a numeric vimeo id per call so each lecture lands on a distinct
    // Vimeo URL (the underlying NV mock keys on it). `populateFromNirmalaVidya`
    // also enforces uniqueness across full lectures.
    const uniqueVimeoId = `${Date.now()}${Math.floor(Math.random() * 1000)}`
    return (await payload.create({
      collection: 'lectures',
      data: createData<'lectures'>({
        type: 'full',
        title: 'Test Lecture',
        ...(thumbnail !== undefined ? { thumbnail } : {}),
        nirmalVidyaVimeoUrl: `https://vimeo.com/${uniqueVimeoId}`,
        ...overrides,
      }),
    })) as Lecture
  },

  /**
   * Create a clip Lecture (`type: 'clip'`) referencing a parent full lecture via
   * `fullLecture`, plus playback bounds. `deps.fullLecture` reuses an existing
   * parent; otherwise `createLecture` makes one, which needs that helper's NV mock.
   * The clip sets no `nirmalVidyaVimeoUrl`: clips source it from the parent (#338).
   */
  async createLectureExcerpt(
    payload: Payload,
    deps?: { fullLecture?: number },
    overrides: FixtureOverrides<Lecture> = {},
  ): Promise<Lecture> {
    let fullLecture = deps?.fullLecture
    if (!fullLecture) {
      const parentLecture = await testData.createLecture(payload)
      fullLecture = parentLecture.id
    }
    return (await payload.create({
      collection: 'lectures',
      data: createData<'lectures'>({
        type: 'clip',
        title: 'Test Lecture Excerpt',
        startTime: 0,
        stopTime: 60,
        fullLecture,
        ...overrides,
      }),
    })) as Lecture
  },

  // Alias for createManager to maintain backward compatibility with tests
  async createUser(payload: Payload, overrides: FixtureOverrides<Manager> = {}) {
    return this.createManager(payload, overrides)
  },

  /**
   * Re-read a manager as an authenticated request carries them. ⚠ A `createManager`
   * result is not one: its `managedPages`, `managedRegions` and `managedEvents` joins
   * are empty, so a region or event listed afterwards is invisible and the Atlas
   * roles those joins derive do not apply (`payload/dist/auth/strategies/jwt.js`).
   */
  async authUser(payload: Payload, manager: { id: number | string }) {
    const doc = await payload.findByID({
      collection: 'managers',
      id: manager.id,
      depth: 0,
      overrideAccess: true,
    })
    // `roles` stays the flat default-locale array, as in every hand-built fixture
    // here — the per-locale record is `hydrateLocalizedRoles`' job.
    return { ...doc, collection: 'managers' as const }
  },

  /**
   * A mock auth user for access-control tests, never a document. `roles` takes the
   * per-locale record a manager carries at runtime.
   */
  dummyUser(collection: 'managers' | 'clients', overrides: DummyUserOverrides = {}) {
    // Handle roles field based on collection type
    let defaultRoles: NonNullable<DummyUserOverrides['roles']>
    if (collection === 'managers') {
      // Managers have localized roles
      defaultRoles = overrides.roles || { en: [] }
    } else {
      // Clients have non-localized roles
      defaultRoles = overrides.roles || []
    }

    const baseUser = {
      collection,
      roles: defaultRoles,
      permissions: {}, // Empty permissions - will be computed from roles
      ...overrides,
    }

    // Add type field for managers
    if (collection === 'managers') {
      return {
        ...baseUser,
        type: 'manager', // Default to 'manager' type
        ...overrides, // Allow overriding type
      } as TypedUser
    }

    // Clients authenticate only while active (`Clients.enabled`)
    return {
      ...baseUser,
      enabled: true,
      ...overrides, // Allow overriding enabled
    } as TypedUser
  },

  /**
   * Create a region (city-level). Every level but `country` needs a parent
   * (`requireParent`) at a level `ALLOWED_PARENT_LEVELS` allows, so a caller naming
   * no `parent` key at all gets a chain up to a country instead of a refusal.
   * ⚠ `parent: null` is an answer, not a gap: it is passed through to be refused.
   */
  async createRegion(payload: Payload, overrides: FixtureOverrides<Region> = {}): Promise<Region> {
    const uniqueId = Math.random().toString(36).substring(7)
    const level = overrides.level ?? 'city'
    const name = overrides.name || `Test ${level} ${uniqueId}`
    const mapboxId = overrides.mapboxId || `manual-test-${Date.now()}-${uniqueId}`
    const parentLevel = ALLOWED_PARENT_LEVELS[level]?.[0]
    let parent = overrides.parent
    if (!('parent' in overrides) && parentLevel) {
      parent = (await testData.createRegion(payload, { level: parentLevel })).id
    }

    return (await payload.create({
      collection: 'regions',
      data: createData<'regions'>({
        name,
        level,
        mapboxId,
        // Required for manual locations (mapboxId starts with 'manual-')
        latitude: 0,
        longitude: 0,
        radius: 1000,
        ...overrides,
        parent,
      }),
    })) as Region
  },

  /**
   * Create one node of a region tree, for suites that build an explicit hierarchy
   * — canonical URLs, the breadcrumb backfill, the blank-slug cascade. Unlike
   * {@link createRegion}, the slug, level and ancestry *are* the fixture. `prefix`
   * keeps `mapboxId` unique (a unique index), so two suites can each build a `london`.
   */
  async createRegionNode(
    payload: Payload,
    args: { prefix: string; slug: string; level: string; parent?: number },
  ): Promise<number> {
    const { prefix, slug, level, parent } = args
    const doc = await payload.create({
      collection: 'regions',
      overrideAccess: true,
      data: {
        name: slug,
        slug,
        level,
        mapboxId: `${prefix}-${slug}`,
        ...(parent ? { parent } : {}),
      } as never,
    })
    return doc.id
  },

  /**
   * Create an image using sample file
   * Alias for createMediaImage for convenience in cleanup tests
   */
  async createImage(payload: Payload, overrides = {}): Promise<Image> {
    return this.createMediaImage(payload, overrides)
  },

  /**
   * Create an event with all required fields populated
   * Events require: title, languages, region, manager, schedule (with firstDate when not inactive)
   */
  async createEvent(payload: Payload, overrides: FixtureOverrides<Event> = {}): Promise<Event> {
    const uniqueId = Math.random().toString(36).substring(7)

    // Create required relationships if not provided
    let managerId = overrides.manager
    if (!managerId) {
      const manager = await testData.createManager(payload)
      managerId = manager.id
    }
    if (typeof managerId === 'object') {
      managerId = managerId.id
    }

    let regionId = overrides.region
    if (!regionId) {
      const region = await testData.createRegion(payload)
      regionId = region.id
    }
    if (typeof regionId === 'object') {
      regionId = regionId.id
    }

    // Default to inactive (simplest case): no schedule required, but needs contact info
    const eventData: any = {
      title: overrides.title || `Test Event ${uniqueId}`,
      languages: overrides.languages || ['en'],
      manager: managerId,
      region: regionId,
      verificationStage: overrides.verificationStage || 'verified',
      inactive: true, // Default to inactive to avoid schedule complexity
      // A dormant class owes a contact, which counts only while the box is on.
      allowContact: true,
      contactPhone: overrides.contactPhone || '+1-555-0100',
      contactName: overrides.contactName || 'Test Contact',
      ...overrides,
    }

    return (await payload.create({
      collection: 'events',
      data: eventData,
      // ⚠ **A fixture's own writer.** `EVENT_MACHINE` opens a class at
      // `verified`; every other stage needs a writer that may author one, and
      // `import` is the actor for a file that decides (#1121). This is setup:
      // a case asserting a writer may make a *move* still has to make it.
      context: withActor(undefined, EVENT_MACHINE, 'import'),
    })) as Event
  },
}
