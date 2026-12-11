import { z } from 'zod'

import { MAX_HOME_ROUTE_LENGTH } from '@/lib/clients/canonical'
import { MAX_MOUNT_KEY_LENGTH } from '@/lib/clients/embedMetadata'

/**
 * The requesting page's `page` and `home`, which `/api/atlas/seo` and `/api/atlas/sitemap` both
 * read and publish. Neither is refused for naming nothing we know: the host cannot know what we
 * hold. `page` is bounded by the mount key it is compared against.
 */
export const pageQueryFields = {
  page: z
    .string()
    .max(MAX_MOUNT_KEY_LENGTH)
    .optional()
    .describe(
      "The requesting page's own address with no atlas route: origin plus the `base` in path " +
        'routing, origin plus path (and a WordPress `?p=`) in query routing. An address the ' +
        'service has no record of is read as none.',
    ),
  home: z
    .string()
    .max(MAX_HOME_ROUTE_LENGTH)
    .optional()
    .describe(
      'The route that page shows bare, as its script names it (`home`), e.g. `/gb/london`, ' +
        'answered as the page itself ahead of what we last verified. Send it empty when the ' +
        'page names none, so the region your service claims answers at once. Omit it to use ' +
        'what we last verified. A value that is not a route is ignored.',
    ),
}
