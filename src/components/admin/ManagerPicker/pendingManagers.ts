'use client'

import { createContext, useContext } from 'react'

/** A manager as the picker showed them: a name it listed, or an invite. */
export type PendingManager = {
  name: string
  /** Only an address they typed: an invite, or an existing account linked by it. */
  email?: string
  /** The picker opened this account, so the Save sends its first invitation. */
  invited?: boolean
}

/**
 * What the picker knows of the managers it can add, keyed by id, for the
 * contacts table under it. That table shows an unsaved addition from this
 * alone, so it discloses nothing the reader has not already seen or typed.
 */
export const PendingManagersContext = createContext<ReadonlyMap<string, PendingManager>>(new Map())

export const usePendingManagers = () => useContext(PendingManagersContext)
