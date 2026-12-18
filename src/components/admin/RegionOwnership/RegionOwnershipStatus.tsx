'use client'

import { ConfirmationModal, FieldDescription, toast, useFormFields, useModal } from '@payloadcms/ui'
import { useRouter } from 'next/navigation'
import React from 'react'

import { relationId } from '@/lib/utilities/relationId'

import styles from './RegionOwnership.module.css'
import { refusalMessage, sendJson } from '../helpers/payloadApi'
import InfoBanner from '../InfoBanner'

/** Another website, by its internal name and the page the map is on. */
export type SiteRef = { name: string; url: string | null }

/** Who holds the saved region's atlas links. `region` is the id the answer is about. */
export type RegionLinks = { region: number | null } & (
  | { state: 'owned'; regionName: string | null }
  | { state: 'unable'; regionName: string }
  | { state: 'unclaimed'; regionName: string; opensOn: SiteRef | null }
  | {
      state: 'held'
      regionName: string
      clientId: number
      holder: SiteRef
      /** Whether this website's map is confirmed, so the links may move. */
      movable: boolean
    }
)

const MODAL_SLUG = 'move-links-here'

const HELP = {
  website:
    'Where the map starts. Leave empty for the whole world. Classes in this region can also open on this website.',
  app: 'Where the map starts. Leave empty for the whole world.',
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
        <InfoBanner
          title={
            links.regionName === null
              ? 'Classes open on this website'
              : `Classes in ${links.regionName} open on this website`
          }
          type="success"
        >
          Google will be told that this website is the official site for classes in{' '}
          {links.regionName ?? 'regions without a website of their own'}.
        </InfoBanner>
      )
    case 'unclaimed':
      return (
        <InfoBanner
          title={
            links.opensOn ? (
              <>
                Classes in {links.regionName} open on <SiteName site={links.opensOn} /> for now
              </>
            ) : (
              `Classes in ${links.regionName} don’t open on any website yet`
            )
          }
        >
          They will open here once the Install tab shows this website’s map is working.
        </InfoBanner>
      )
    case 'unable':
      return (
        <InfoBanner title={`Classes in ${links.regionName} can’t open here`}>
          This kind of map can’t show each class on a page of its own.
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
          toast.error(refusalMessage(body) ?? 'The classes couldn’t be switched to this website.')
          return
        }
        toast.success(`Classes in ${regionName} now open on this website.`)
        router.refresh()
      }
      return (
        <>
          <InfoBanner
            action={
              movable
                ? { label: 'Use this website instead', onClick: () => openModal(MODAL_SLUG) }
                : undefined
            }
            title={
              <>
                Classes in {regionName} open on <SiteName site={holder} />
              </>
            }
            type="warning"
          >
            {movable
              ? 'Only one website can have them.'
              : 'Only one website can have them. You can switch them to this website once the Install tab shows its map is working.'}
          </InfoBanner>
          <ConfirmationModal
            body={
              <p>
                Classes in {regionName} will open here instead of on {holder.name}. We don’t tell
                anyone about this, so please let the people who look after {holder.name} know.
              </p>
            }
            confirmingLabel="Switching…"
            confirmLabel="Use this website"
            heading={`Open classes in ${regionName} on this website?`}
            modalSlug={MODAL_SLUG}
            onConfirm={move}
          />
        </>
      )
    }
  }
}

/** `We Meditate (wemeditate.com/map)`, the address a link to the page. */
function SiteName({ site }: { site: SiteRef }) {
  if (!site.url) return <>{site.name}</>
  return (
    <>
      {site.name} (
      <a href={site.url} rel="noreferrer" target="_blank">
        {site.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}
      </a>
      )
    </>
  )
}
