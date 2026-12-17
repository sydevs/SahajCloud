import type { DocumentViewServerProps } from 'payload'

import { Gutter, SetDocumentStepNav } from '@payloadcms/ui'
import { combineQueries } from 'payload'
import { executeAccess } from 'payload'
import { formatAdminURL } from 'payload/shared'
import React from 'react'

import type { Appearance } from '@/lib/clients/appearance'
import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import { ownedHost } from '@/lib/clients/site'
import { serverEnv } from '@/lib/env/server'
import { getLanguageOptions } from '@/lib/locales'
import { MAILING_LIST_PROVIDER_LABELS } from '@/lib/mailingList/types'
import { getServerUrl } from '@/lib/utilities/serverUrl'
import type { Client } from '@/payload-types'
import { USER_EMAIL_FROM } from '@/plugins/email'

import { CenteredNotice } from '../CenteredNotice'
import { AppGuide } from './AppGuide'
import { InstallGuide } from './InstallGuide'
import styles from './InstallGuide.module.css'
import { loadInstallRecord } from './installRecord'

/**
 * The Install tab's server half (#1055).
 *
 * A server component, as every custom view here has to be — Payload hands a
 * view `locale` and `permissions` objects carrying methods, which a client
 * component cannot receive (`docs/rules/admin-ui.md`).
 *
 * ⚠ **Revealing the key is the same authority
 * `POST /api/clients/:id/api-key/reveal` requires**, so all four of its gates
 * apply: admin access by routing, the `overrideAccess: false` read below, the
 * row's own `update` access, and the `apiKey` field's `managersOnlyFieldAccess`.
 */
export default async function InstallView(
  props: DocumentViewServerProps,
): Promise<React.ReactElement> {
  const { initPageResult, doc } = props
  const { req } = initPageResult
  const clientId = Number(doc?.id ?? initPageResult.docID)

  // Payload's own document views each set the breadcrumb; a custom one has to.
  // `useAsTitle` is read off the config, so a field rename cannot leave a stale
  // copy here.
  const stepNav = (
    <SetDocumentStepNav
      collectionSlug="clients"
      id={Number.isInteger(clientId) ? clientId : undefined}
      pluralLabel="Websites / Apps"
      useAsTitle={req.payload.collections.clients.config.admin?.useAsTitle}
      view="Install"
    />
  )
  const notice = (title: string, body: string) => (
    <Gutter className={styles.noticeGutter}>
      {stepNav}
      <CenteredNotice title={title}>{body}</CenteredNotice>
    </Gutter>
  )

  if (!Number.isInteger(clientId)) {
    return notice(
      'Not yet',
      'Save this website or app first. There is nothing to install until it has a key.',
    )
  }

  const unavailable = () =>
    notice(
      'Not available',
      'You do not manage this website or app, so its install details are not shown.',
    )

  // The gate. `overrideAccess: false` with the caller's own `req` is what makes
  // the document-manager path decide, exactly as it does for the edit view.
  let client: Client
  try {
    client = await req.payload.findByID({
      collection: 'clients',
      id: clientId,
      depth: 0,
      overrideAccess: false,
      req,
    })
  } catch {
    return unavailable()
  }

  if (!client.roles?.includes('sahaj-atlas-client')) {
    return notice(
      'No atlas to install',
      `This ${client.type} does not use the Sahaj Atlas yet. An admin can turn it on under Edit → Config → Access.`,
    )
  }

  const record = await loadInstallRecord(req, clientId)
  if (!record) return unavailable()

  const apiKey = await revealApiKey(props, clientId)
  const appearance = await readAppearance(props, client)
  const editUrl = formatAdminURL({
    adminRoute: req.payload.config.routes.admin,
    path: `/collections/clients/${clientId}`,
  })

  if (client.type === 'app') {
    return (
      <>
        {stepNav}
        <AppGuide
          apiKey={apiKey}
          appearance={appearance}
          banners={record.banners}
          editUrl={editUrl}
          milestones={record.milestones}
          regionName={record.region.name}
          widgetUrl={serverEnv.SAHAJATLAS_URL}
        />
      </>
    )
  }

  // ⚠ **The key reaches the browser as a prop, not a POST response**, so no
  // `Cache-Control: no-store` guards it. What keeps that safe is a
  // cookie-authenticated — hence uncacheable — route and no session replay:
  // check both before changing either.
  return (
    <>
      {stepNav}
      <InstallGuide
        apiKey={apiKey}
        clientId={clientId}
        cmsUrl={getServerUrl()}
        editUrl={editUrl}
        initialEmbedMetadata={(client.embedMetadata ?? null) as EmbedMetadata | null}
        initialLanguage={client.language ?? null}
        initialPages={client.canonical?.pages ?? null}
        initialOwned={ownedHost(client) !== null}
        initialSite={client.site ?? null}
        languageOptions={getLanguageOptions()}
        appearance={appearance}
        region={record.region}
        widgetUrl={serverEnv.SAHAJATLAS_URL}
      />
    </>
  )
}

/** What the Install tab's "Make it yours" previews, as the record holds it. */
async function readAppearance(props: DocumentViewServerProps, client: Client): Promise<Appearance> {
  const list = client.mailingList
  return {
    logoUrl: await readLogoUrl(props, client.logo),
    colors: {
      color1: client.color1 ?? null,
      color2: client.color2 ?? null,
      color3: client.color3 ?? null,
    },
    replyTo: client.supportEmail || USER_EMAIL_FROM,
    ...(client.type === 'app'
      ? {}
      : { mailingList: list?.provider ? MAILING_LIST_PROVIDER_LABELS[list.provider] : null }),
  }
}

/** The logo's own URL, or `null` when there is none or it cannot be read. */
async function readLogoUrl(
  props: DocumentViewServerProps,
  logo: Client['logo'],
): Promise<string | null> {
  if (logo === null || logo === undefined) return null
  if (typeof logo === 'object') return logo.url ?? null
  try {
    const image = await props.initPageResult.req.payload.findByID({
      collection: 'images',
      id: logo,
      depth: 0,
      select: { url: true },
    })
    return image.url ?? null
  } catch {
    return null
  }
}

/**
 * The website's or app's own API key, in plaintext, or `null`.
 *
 * ⚠ **The `apiKey` field's `update` lock is evaluated here**, the last gate
 * Payload's own reveal endpoint applies: `managersOnlyFieldAccess` passes a
 * `managers` caller and refuses everyone else.
 */
async function revealApiKey(
  props: DocumentViewServerProps,
  clientId: number,
): Promise<string | null> {
  const { req } = props.initPageResult
  if (req.user?.collection !== 'managers') return null

  try {
    // ⚠ **The row's `update` access, evaluated and combined into the query** —
    // the one gate the endpoint applies that routing does not. `read` and
    // `update` fall to the same document-manager branch today, but
    // `docs/rules/access.md` warns this collection is where a narrowing lands.
    const update = await executeAccess(
      { id: clientId, data: {}, disableErrors: true, req },
      req.payload.collections.clients.config.access.update,
    )
    if (!update) return null

    // ⚠ **Read through the database adapter, not `payload.findByID`.** Every
    // read path runs `omitEncryptedAPIKey`, so the column is absent from a
    // normal read; Payload's own reveal endpoint uses `findOne` for the same
    // reason.
    const row = await req.payload.db.findOne({
      collection: 'clients',
      req,
      select: { apiKey: true },
      where: combineQueries({ id: { equals: clientId } }, update),
    })
    const stored = (row as { apiKey?: unknown } | null)?.apiKey
    return typeof stored === 'string' ? req.payload.decrypt(stored) : null
  } catch (error) {
    req.payload.logger.error({
      msg: 'InstallView: could not reveal the API key',
      clientId,
      error: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}
