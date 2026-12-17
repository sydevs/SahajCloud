'use client'

import type { ReactNode } from 'react'

import { useDocumentDrawer } from '@payloadcms/ui'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { LinkButton } from './LinkButton'

/**
 * One document drawer serving every link to a collection, opened on the id
 * clicked — the way Payload's own relationship table does it. The id is set
 * first and the drawer opened once the hook has it.
 *
 * `Trigger` is the link that opens it. Memoized, so a parent's re-render does
 * not remount every trigger under it and drop the keyboard's focus.
 */
export function useDrawerLink(collectionSlug: string) {
  const [id, setId] = useState<number>()
  const opening = useRef(false)
  const [Drawer, , { openDrawer }] = useDocumentDrawer({ collectionSlug, id })
  useEffect(() => {
    if (!opening.current) return
    opening.current = false
    openDrawer()
  }, [id, openDrawer])
  const open = useCallback(
    (next: number) => {
      opening.current = true
      if (next === id) openDrawer()
      setId(next)
    },
    [id, openDrawer],
  )

  const Trigger = useMemo(() => {
    const DrawerTrigger = ({ children, id: target }: { children: ReactNode; id: number }) => (
      <LinkButton onClick={() => open(target)}>{children}</LinkButton>
    )
    return DrawerTrigger
  }, [open])

  return { Drawer, open, Trigger }
}
