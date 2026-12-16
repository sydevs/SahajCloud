'use client'

import { useDocumentDrawer } from '@payloadcms/ui'
import { useEffect, useRef, useState } from 'react'

/**
 * One document drawer serving every link to a collection, opened on the id
 * clicked — the way Payload's own relationship table does it. The id is set
 * first and the drawer opened once the hook has it.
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
  const open = (next: number) => {
    opening.current = true
    if (next === id) openDrawer()
    setId(next)
  }
  return { Drawer, open }
}
