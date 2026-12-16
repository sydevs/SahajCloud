'use client'

import { useRouteTransition } from '@payloadcms/ui'
import { usePathname, useRouter } from 'next/navigation'
import { useCallback } from 'react'

import { refusalMessage, sendJson } from '@/components/admin/helpers/payloadApi'
import type { ProjectSlug } from '@/payload-types'

import { shouldRedirectToAdmin } from './utils'

/**
 * Save the user's current project, then re-render the route under it — the nav,
 * sidebar and dashboard are server-rendered from the stored value. Leaves for
 * `/admin` only when the open collection is hidden in the new project. Throws
 * when the save fails, so each caller reports it its own way.
 */
export function useSwitchProject(): (project: ProjectSlug | null) => Promise<void> {
  const { startRouteTransition } = useRouteTransition()
  const router = useRouter()
  const pathname = usePathname()

  return useCallback(
    async (project) => {
      // Self-only endpoint, gated on no per-locale role, so it needs no `locale`.
      const { body, ok, status } = await sendJson('/api/managers/set-project', {
        body: { currentProject: project },
      })
      if (!ok) {
        throw new Error(
          `Failed to change project: ${refusalMessage(body) ?? `the server answered ${status}.`}`,
        )
      }
      startRouteTransition(() =>
        shouldRedirectToAdmin(pathname, project) ? router.push('/admin') : router.refresh(),
      )
    },
    [pathname, router, startRouteTransition],
  )
}
