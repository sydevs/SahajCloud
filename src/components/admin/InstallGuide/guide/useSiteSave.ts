'use client'

import { useMemo, useRef, useState } from 'react'

import { sendJson } from '@/components/admin/helpers/payloadApi'

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

/**
 * Save part of the record, as the Install tab's choices are made.
 *
 * ⚠ **Payload's own `PATCH /api/clients/:id`, not an endpoint of this tab's.**
 * Field access and hooks apply exactly as they do for the edit form — the
 * Config tab's locks included — so the tab can write nothing a manager could
 * not. `clients` keeps no drafts, so a PATCH is a plain update of the row.
 *
 * Saves run one at a time, in order, so a slow save cannot land after a later
 * one and undo it. `save.flush()` waits for the queue, which is what the Check
 * runs before checking: the check reads the saved address, not the typed one.
 */
export function useSiteSave(clientId: number) {
  const [state, setState] = useState<SaveStatus>('idle')
  const queue = useRef<Promise<void>>(Promise.resolve())
  const save = useMemo(() => {
    const run = (patch: Record<string, unknown>) => {
      setState('saving')
      queue.current = queue.current.then(async () => {
        try {
          const { ok } = await sendJson(`/api/clients/${clientId}?depth=0&select[id]=true`, {
            method: 'PATCH',
            body: patch,
          })
          setState(ok ? 'saved' : 'error')
        } catch {
          setState('error')
        }
      })
    }
    return Object.assign(run, { flush: () => queue.current })
  }, [clientId])
  // `report` is for a write of the tab's own, such as dropping a map page, so its outcome reaches
  // the same word every field save does rather than passing in silence.
  return { state, save, report: setState }
}
