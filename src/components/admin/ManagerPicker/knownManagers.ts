'use client'

import { createContext, useContext } from 'react'

/** A manager as the picker showed them: a name it listed, or an invite. */
export type KnownManager = {
  name: string
  /** Only an address the reader typed: an invite, or an account linked by it. */
  email?: string
  /** The picker opened this account, so the Save sends its first invitation. */
  invited?: boolean
}

/**
 * What the picker knows of the managers it can add, keyed by id, for the
 * contacts table under it. That table shows an unsaved addition from this
 * alone, so it discloses nothing the reader has not already seen or typed.
 */
export const KnownManagersContext = createContext<ReadonlyMap<string, KnownManager>>(new Map())

export const useKnownManagers = () => useContext(KnownManagersContext)
