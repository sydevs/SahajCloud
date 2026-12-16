import { globalFixture } from './types'

/**
 * The atlas's languages, so a preview answers the sitemap and the alternates in more than
 * English. Each has a fixture class offered in it or a page of Fixture Vasanta's, and German has
 * the page alone: listed at its own address, with no class beneath it.
 */
export default globalFixture('sy-atlas-config', {
  availableLocales: ['en', 'fr', 'es', 'de'],
})
