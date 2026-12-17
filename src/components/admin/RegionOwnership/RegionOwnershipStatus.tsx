'use client'

import { ConfirmationModal, FieldDescription, toast, useFormFields, useModal } from '@payloadcms/ui'
import { useRouter } from 'next/navigation'
import React from 'react'

import { relationId } from '@/lib/utilities/relationId'

import styles from './RegionOwnership.module.css'
import { refusalMessage, sendJson } from '../helpers/payloadApi'
import InfoBanner from '../InfoBanner'

/** Who holds the saved region's atlas links. `region` is the id the answer is about. */
export type RegionLinks = { region: number | null } & (
  | { state: 'owned'; regionName: string | null }
  | { state: 'unclaimed' | 'unable'; regionName: string }
  | {
      state: 'held'
      regionName: string
      clientId: number
      /** The internal name of the website holding them. */
      holder: string
      /** Whether this website's map is confirmed, so the links may move. */
      movable: boolean
    }
)

const MODAL_SLUG = 'move-links-here'

const HELP = {
  website:
    'Where the map opens, and the region whose atlas links this website can be the home for. Leave empty for a worldwide map.',
  app: 'Where the map opens when the app sends no location. Leave empty for a worldwide map.',
}

/**
 * The region's help text and the state of its links, against what the form holds now: a region
 * changed but not saved has no answer yet, and the saved one's would read as its own.
 */
export function RegionOwnershipStatus({
  links,
  path,
}: {
  links: RegionLinks | null
  path: string
}) {
  const type = useFormFields(([fields]) => fields.type?.value)
  const region = useFormFields(([fields]) => relationId(fields[path]?.value))

  return (
    <>
      <FieldDescription description={type === 'app' ? HELP.app : HELP.website} path={path} />
      {links && links.region === region ? (
        <div className={styles.status}>
          <LinksBanner links={links} />
        </div>
      ) : null}
    </>
  )
}

function LinksBanner({ links }: { links: RegionLinks }) {
  const { openModal } = useModal()
  const router = useRouter()

  switch (links.state) {
    case 'owned':
      return (
        <InfoBanner title="Atlas links lead to this website" type="success">
          {links.regionName === null
            ? 'Classes in regions without a website of their own open here.'
            : `Every class in ${links.regionName} opens here.`}
        </InfoBanner>
      )
    case 'unclaimed':
      return (
        <InfoBanner title={`No website holds ${links.regionName}’s atlas links`}>
          They will lead here once this website’s map is confirmed on its Install tab.
        </InfoBanner>
      )
    case 'unable':
      return (
        <InfoBanner title={`Atlas links for ${links.regionName} can’t lead here`}>
          An iframe can’t give each class an address of its own.
        </InfoBanner>
      )
    case 'held': {
      const { clientId, holder, movable, regionName } = links
      const move = async () => {
        const { body, ok } = await sendJson(`/api/clients/${clientId}?depth=0&select[id]=true`, {
          method: 'PATCH',
          body: { canonical: { owned: true } },
        })
        if (!ok) {
          toast.error(refusalMessage(body) ?? 'The links could not be moved.')
          return
        }
        toast.success(`Atlas links for ${regionName} now lead here.`)
        router.refresh()
      }
      return (
        <>
          <InfoBanner
            action={
              movable
                ? { label: 'Move links here', onClick: () => openModal(MODAL_SLUG) }
                : undefined
            }
            title={`Atlas links for ${regionName} lead to ${holder}`}
            type="warning"
          >
            {movable
              ? 'Only one website can hold them.'
              : 'Only one website can hold them. You can move them here once this website’s map is confirmed on its Install tab.'}
          </InfoBanner>
          <ConfirmationModal
            body={
              <p>
                Every class in {regionName} will open on this website instead of {holder}. We don’t
                email anyone about this, so tell the people who look after {holder}.
              </p>
            }
            confirmingLabel="Moving…"
            confirmLabel="Move links here"
            heading={`Move atlas links for ${regionName}?`}
            modalSlug={MODAL_SLUG}
            onConfirm={move}
          />
        </>
      )
    }
  }
}
