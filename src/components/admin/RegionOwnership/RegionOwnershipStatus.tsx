'use client'

import { ConfirmationModal, FieldDescription, toast, useFormFields, useModal } from '@payloadcms/ui'
import { useRouter } from 'next/navigation'
import React from 'react'

import { CONTACT_EMAIL } from '@/lib/contact'
import { relationId } from '@/lib/utilities/relationId'

import styles from './RegionOwnership.module.css'
import { refusalMessage, sendJson } from '../helpers/payloadApi'
import InfoBanner from '../InfoBanner'

/** Another website, by its internal name and the page the map is on. */
export type SiteRef = { name: string; url: string | null }

/**
 * Which website is the official site for the saved region's classes. `region` is the id the answer
 * is about; `admin` alone may move it.
 */
export type RegionLinks = { region: number | null; admin: boolean; installUrl: string } & (
  | { state: 'owned'; regionName: string | null }
  | { state: 'unable'; regionName: string }
  | { state: 'unclaimed'; regionName: string; officialSite: SiteRef | null }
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

const OWNED = 'Google lists those classes on this site.'

const HELP = {
  website:
    'Where the map starts. Leave empty for the whole world. This website can also be the official site for classes in this region.',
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
          <RegionLinksBanner links={links} />
        </div>
      ) : null}
    </>
  )
}

/**
 * One banner for the region's official site. `onInstallTab` is the Install tab itself, where the
 * words point at the tab without linking to it.
 */
export function RegionLinksBanner({
  links,
  onInstallTab = false,
}: {
  links: RegionLinks
  onInstallTab?: boolean
}) {
  const { openModal } = useModal()
  const router = useRouter()

  switch (links.state) {
    case 'owned':
      return (
        <InfoBanner
          title={`This website is the official site for classes in ${links.regionName ?? 'regions without one of their own'}`}
          type="success"
        >
          {OWNED}
        </InfoBanner>
      )
    case 'unclaimed':
      return links.officialSite ? (
        <InfoBanner
          title={
            <>
              <SiteName site={links.officialSite} /> is the official site for classes in{' '}
              {links.regionName} for now
            </>
          }
        >
          The official status will move to this site once the map is verified in{' '}
          <InstallTab links={links} onInstallTab={onInstallTab} />.
        </InfoBanner>
      ) : (
        <InfoBanner title={`Classes in ${links.regionName} have no official site yet`}>
          This site will become the official site once the map is verified in{' '}
          <InstallTab links={links} onInstallTab={onInstallTab} />.
        </InfoBanner>
      )
    case 'unable':
      return (
        <InfoBanner
          title={`This website can’t be the official site for classes in ${links.regionName}`}
        >
          Your website can’t give each class a page of its own, which Google needs. Contact us for
          help at <ContactLink />.
        </InfoBanner>
      )
    case 'held': {
      const { admin, clientId, holder, movable, regionName } = links
      const move = async () => {
        const { body, ok } = await sendJson(`/api/clients/${clientId}?depth=0&select[id]=true`, {
          method: 'PATCH',
          body: { canonical: { owned: true } },
        })
        if (!ok) {
          toast.error(refusalMessage(body) ?? 'This website couldn’t be made the official site.')
          return
        }
        toast.success(`This website is now the official site for classes in ${regionName}.`)
        router.refresh()
      }
      return (
        <>
          <InfoBanner
            action={
              admin && movable
                ? { label: 'Make this website official', onClick: () => openModal(MODAL_SLUG) }
                : undefined
            }
            title={
              <>
                <SiteName site={holder} /> is the official site for classes in {regionName}
              </>
            }
          >
            Only one website can be the official site for a region.{' '}
            {!admin ? (
              <>
                Contact us at <ContactLink /> to change this.
              </>
            ) : movable ? null : (
              <>
                You can make this website official once the map is verified in{' '}
                <InstallTab links={links} onInstallTab={onInstallTab} />.
              </>
            )}
          </InfoBanner>
          <ConfirmationModal
            body={<p>Google will list these classes here instead of on {holder.name}.</p>}
            confirmingLabel="Saving…"
            confirmLabel="Make it official"
            heading={`Make this website the official site for classes in ${regionName}?`}
            modalSlug={MODAL_SLUG}
            onConfirm={move}
          />
        </>
      )
    }
  }
}

function InstallTab({ links, onInstallTab }: { links: RegionLinks; onInstallTab: boolean }) {
  return onInstallTab ? <>the Install tab</> : <a href={links.installUrl}>the Install tab</a>
}

function ContactLink() {
  return <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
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
