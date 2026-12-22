'use client'

import type { MapPageRow, PageOption } from '../model/mapPageRows'
import type { EmbedTheme, InstallValues } from '../steps/templates'
import type { SitePlatformId, TrackId } from '../steps/trackMeta'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { ClaimResult, VerifyEmbedResponse } from '@/collections/Clients/endpoints/verifyEmbed'
import { payloadFetcher, sendJson } from '@/components/admin/helpers/payloadApi'
import type { RegionLinks } from '@/components/admin/RegionOwnership/RegionOwnershipStatus'
import type { Appearance } from '@/lib/clients/appearance'
import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import type { EmbedHeight } from '@/lib/clients/site'
import {
  hasSearchListings,
  ownedHost,
  primaryPageUrl,
  reportedMountsFor,
  sameMount,
  verifiedPageUrl,
} from '@/lib/clients/site'
import type { Client } from '@/payload-types'

import { useSiteSave } from './useSiteSave'
import { hostHints, readAtlasAddress } from '../model/address'
import { type BannerContent, checkOutcome, SITUATIONS } from '../model/banners'
import { alreadyVerified, buildInstallModel } from '../model/installModel'
import { buildMilestones, type RegionStanding } from '../model/milestones'
import { tracksFor } from '../steps/steps'
import { SURFACE_WORDING, TRACK_META, TRACKS_BY_PLATFORM } from '../steps/trackMeta'

const POLL_MS = 10_000

const ADDRESS_SAVE_DELAY_MS = 800

/** What `GET /api/clients/:id` gives the tab, narrowed to what it reads. */
type PolledClient = Pick<
  Client,
  'embedMetadata' | 'nominatedPages' | 'canonical' | 'enabled' | 'site'
>

/** Which Check button asked, so its answer shows beside it. */
type CheckSource = 'sidebar' | 'section3' | 'section4'

export interface InstallGuideProps {
  type: Client['type']
  clientId: number
  /** The website's or app's API key, revealed server-side for this one render. */
  apiKey: string | null
  cmsUrl: string
  widgetUrl: string
  /** Its Edit view, where its API key is generated and its branding set. */
  editUrl: string
  /** Where the map runs (`mapSite`), with what the tab saved last time. */
  initialSite: NonNullable<Client['site']>
  initialLanguage: string | null
  languageOptions: Array<{ label: string; value: string }>
  /** The record as the tab opened: the reports, the pages the checks found, and who owns the region. */
  initial: PolledClient
  /** Its region, and who holds that region's links. Set by an admin, read-only here. */
  region: RegionStanding
  /** Which website is the official site for the region's classes, as the tab opened. */
  regionLinks: RegionLinks | null
  /** What "Make it yours" previews, as stored — `null` where nothing is set. */
  appearance: Appearance
}

/**
 * Everything the Install tab knows and does: the choices made on it, saved as they are made, the
 * record re-read on a timer, and the checks that follow a report. The sections only draw it.
 */
export function useInstall(props: InstallGuideProps) {
  const { clientId, apiKey, cmsUrl, type, widgetUrl } = props
  /** An app has no page of its own, so nothing here to type, save as an address or check. */
  const hasPage = type === 'website'

  const saved = props.initialSite
  const [track, setTrackState] = useState<TrackId | null>(saved.track ?? null)
  // Only for a platform chosen before its version: once there is a track, it names the platform.
  const [pickedPlatform, setPickedPlatform] = useState<SitePlatformId | null>(null)
  const platform = !hasPage ? 'app' : track ? TRACK_META[track].platform : pickedPlatform
  const [addressInput, setAddressInput] = useState(() => (hasPage && primaryPageUrl(saved)) || '')
  const [embedHeight, setEmbedHeightState] = useState<EmbedHeight>(saved.embedHeight ?? 'screen')
  const [language, setLanguageState] = useState(props.initialLanguage)
  // shortcut: not saved, so the tab reopens on `auto`; store it on `site` if volunteers come back to it.
  const [embedTheme, setEmbedTheme] = useState<EmbedTheme>('auto')
  const [polled, setPolled] = useState(props.initial)
  const owned = useMemo(() => ownedHost(polled) !== null, [polled])
  const embedMetadata = useMemo(
    () => (polled.embedMetadata ?? null) as EmbedMetadata | null,
    [polled],
  )
  const { nominatedPages } = polled
  const mapPageRecords = useMemo(() => polled.canonical?.pages ?? null, [polled])
  const [pageChoices, setPageChoices] = useState(saved.languagePages ?? null)
  const { state: saveState, save, report } = useSiteSave(clientId)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ from: CheckSource; banner: BannerContent } | null>(null)

  // What has already been confirmed for, so a poll that finds the same report
  // again does not re-run verification every ten seconds.
  const confirmedFor = useRef<string | null>(null)
  // The last answer, verbatim, so an unchanged poll touches no state.
  const lastRead = useRef<string | null>(null)

  const address = useMemo(
    () => readAtlasAddress(addressInput, track ?? undefined),
    [addressInput, track],
  )
  const atlasPath = address.path

  const values: InstallValues = useMemo(() => {
    // The snippets need *something* while the address has a problem; the
    // sections showing them are hidden until it has none.
    const path = atlasPath ?? '/classes'
    return {
      apiKey: apiKey ?? 'YOUR-API-KEY',
      prefix: path.slice(1),
      atlasUrl: path,
      pageUrl: `https://${address.host ?? 'yoursite.org'}${path}`,
      cmsUrl,
      widgetUrl,
      embedHeight,
      language,
      theme: embedTheme,
    }
  }, [apiKey, atlasPath, address.host, cmsUrl, widgetUrl, embedHeight, language, embedTheme])

  const tracks = useMemo(() => tracksFor(values), [values])
  const activeTrack = track ? tracks[track] : null

  // The site as the tab has it: what is saved, overlaid with what is being typed. The address
  // decides which stored page record is the setup page's, so an address still being typed reads
  // as a page no check has loaded — which is what it is.
  const site = useMemo(
    () => ({
      ...saved,
      ...(hasPage ? { domain: address.host ?? saved.domain, page: atlasPath } : {}),
      track,
      languagePages: pageChoices,
    }),
    [saved, hasPage, address.host, atlasPath, track, pageChoices],
  )
  const model = useMemo(
    () =>
      buildInstallModel({
        type,
        embedMetadata,
        nominatedPages,
        site,
        pages: mapPageRecords,
        language,
        track: activeTrack,
        busy,
      }),
    [type, embedMetadata, nominatedPages, site, mapPageRecords, language, activeTrack, busy],
  )

  const milestones = buildMilestones({
    type,
    model,
    owned,
    track: activeTrack,
    region: props.region,
    host: address.host,
  })
  const confirmedNow = milestones
    .filter((milestone) => milestone.id === 'seen' || milestone.id === 'confirmed')
    .every((milestone) => milestone.state === 'done')
  // A check in flight keeps what it found last: picking another page for the site's own language
  // re-confirms the install, and step 4 must not vanish and come back around it.
  const [lastWorking, setLastWorking] = useState(confirmedNow)
  if (!busy && lastWorking !== confirmedNow) setLastWorking(confirmedNow)
  const working = confirmedNow || (busy && lastWorking)

  const savedDomain = saved.domain ?? null
  const hints = useMemo(
    () => (track ? hostHints({ address, trackId: track, savedDomain }) : []),
    [address, track, savedDomain],
  )

  // Each choice is saved as it is made. The address waits for a pause in typing
  // and for an address with no problem, so a half-typed one is never stored.
  // `stored` is the address last sent. A save names the address only when the typed one differs
  // from it, so an app's choices never write the address keys.
  const stored = useRef(
    hasPage
      ? { domain: saved.domain ?? null, page: saved.page ?? null }
      : { domain: null, page: null },
  )
  const saveSite = useCallback(
    (patch: Partial<NonNullable<Client['site']>> = {}) => {
      const typed = address.problem === null ? { domain: address.host, page: address.path } : null
      const changed =
        hasPage &&
        typed !== null &&
        (typed.domain !== stored.current.domain || typed.page !== stored.current.page)
      // Nothing to say: the typed address matches the stored one and no choice came with it.
      if (!changed && Object.keys(patch).length === 0) return
      const site = { ...(changed ? typed : {}), track, embedHeight, ...patch }
      stored.current = {
        domain: site.domain ?? stored.current.domain,
        page: site.page ?? stored.current.page,
      }
      save({ site })
    },
    [address, hasPage, track, embedHeight, save],
  )
  useEffect(() => {
    // ⚠ A stored address is live: `site.domain` is the key's whole origin
    // allowlist, so a half-typed edit saved on a pause turns away every visitor.
    // Changing one waits for the field to lose focus, or for Check.
    if (stored.current.domain) return
    const timer = setTimeout(() => saveSite(), ADDRESS_SAVE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [saveSite])
  const setTrack = (next: TrackId | null) => {
    setTrackState(next)
    if (next) saveSite({ track: next })
  }
  const setEmbedHeight = (next: EmbedHeight) => {
    setEmbedHeightState(next)
    saveSite({ embedHeight: next })
  }
  const setLanguage = (next: string | null) => {
    setLanguageState(next)
    save({ language: next })
  }

  /**
   * Re-read the record — the one thing that makes this tab live. A volunteer is told to leave it
   * open, so it asks for the five fields the tab reads, and leaves state untouched when the answer
   * is byte-for-byte the previous one.
   */
  const reread = useCallback(async (): Promise<PolledClient | null> => {
    try {
      const body = await payloadFetcher<PolledClient>(
        `/api/clients/${clientId}?depth=0&select[embedMetadata]=true&select[nominatedPages]=true&select[canonical]=true&select[enabled]=true&select[site]=true`,
      )
      // The answer re-serialized, not its own bytes: Payload spells a given
      // document the same way every poll, so this compares what changed.
      const text = JSON.stringify(body)
      if (text !== lastRead.current) {
        lastRead.current = text
        setPolled(body)
      }
      return body
    } catch {
      return null
    }
  }, [clientId])

  /**
   * Claim the region, confirm the embed and run the SEO checks — one call,
   * `verify-embed`, which does all three in that order — then re-read the row.
   * Answers what it said, for the Check buttons to show.
   */
  const confirm = useCallback(async (): Promise<{
    claim: ClaimResult | null
    verify: VerifyEmbedResponse | null
  }> => {
    setBusy(true)
    try {
      // The check reads the stored address, so a pending one is sent and the
      // queue flushed first.
      saveSite()
      await save.flush()
      const verify = await post<VerifyEmbedResponse>(`/api/clients/${clientId}/verify-embed`)
      await reread()
      return { claim: verify?.claim ?? null, verify }
    } finally {
      setBusy(false)
    }
  }, [clientId, reread, save, saveSite])

  // The poll. Re-reading the record turns a report arriving on the volunteer's own
  // site into a confirmed install with nothing clicked. ⚠ It stops once nothing it reads can
  // change without a person (`SITUATIONS[…].settled`), or an open tab costs 360 reads an hour.
  const settled = SITUATIONS[model.situation].settled
  useEffect(() => {
    if (settled) return
    const timer = setInterval(() => void reread(), POLL_MS)
    return () => clearInterval(timer)
  }, [reread, settled])

  // And this is what acts on it. Keyed on the mount, so a second report from the
  // same page does nothing and a report from a different page confirms afresh.
  useEffect(() => {
    const candidate = model.candidate
    if (!hasPage || !candidate || busy) return
    if (confirmedFor.current === candidate.key) return
    confirmedFor.current = candidate.key
    // Already confirmed at this page: opening the tab again must not re-run a
    // browser verification. "Check again" still forces one.
    if (alreadyVerified(model.setupPage, candidate)) return
    void confirm()
  }, [hasPage, model.candidate, model.setupPage, busy, confirm])

  /**
   * Re-run everything after a fix, for a volunteer who has just redone a step.
   *
   * It asks `reportedMountsFor` directly rather than rebuilding the model: that
   * function is also what `buildInstallModel` picks the candidate with, so the
   * button and the poll cannot disagree about which mount to claim.
   */
  const recheck = async (from: CheckSource): Promise<void> => {
    setResult(null)
    const fresh = await reread()
    const candidate = reportedMountsFor(
      (fresh?.embedMetadata ?? embedMetadata) as EmbedMetadata | null,
      { domain: address.host, page: atlasPath },
    )[0]
    // Marked as confirmed, so the poll's effect does not confirm it a second time.
    confirmedFor.current = candidate?.key ?? null
    const answers = candidate ? await confirm() : { claim: null, verify: null }
    setResult({
      from,
      banner: checkOutcome({
        path: atlasPath,
        reported: Boolean(candidate),
        searchListings: hasSearchListings(track),
        ...answers,
      }),
    })
  }

  const choosePlatform = (next: SitePlatformId) => {
    setPickedPlatform(next)
    setResult(null)
    const choices = TRACKS_BY_PLATFORM[next]
    setTrack(choices.length === 1 ? choices[0] : null)
  }
  const switchTo = (to: TrackId) => {
    if (TRACK_META[to].platform !== platform) setResult(null)
    setTrack(to)
  }

  /** Choose the page for a row's language: the atlas address itself, in the site's own language. */
  const pickPage = (row: MapPageRow, { mount }: PageOption) => {
    if (row.isDefault) {
      // The setup page's language: its page is the Atlas address, and step 2's
      // field follows.
      const domain = address.host ?? saved.domain
      if (!domain) return
      setAddressInput(`https://${domain}${mount}`)
      saveSite({ domain, page: mount })
      return
    }
    const next = { ...pageChoices, [row.locale]: mount }
    setPageChoices(next)
    // A group saved in part keeps its other fields: Payload fills them from the row.
    save({ site: { languagePages: next } })
  }

  /** Drop a page the check can no longer find. */
  const removePage = async (option: PageOption) => {
    report('saving')
    const dropped = await post(`/api/clients/${clientId}/forget-page`, { page: option.key })
    if (!dropped) {
      report('error')
      return
    }
    report('saved')
    // A pick naming the page goes with it, so a page put back later is not
    // chosen again unseen.
    const kept = Object.entries(pageChoices ?? {}).filter(
      ([, mount]) => !sameMount(mount, option.mount),
    )
    if (kept.length !== Object.keys(pageChoices ?? {}).length) {
      const next = Object.fromEntries(kept)
      setPageChoices(next)
      save({ site: { languagePages: next } })
    }
    await reread()
  }

  const verifiedPage = model.setupPage?.verified

  return {
    activeTrack,
    address: {
      hints,
      input: addressInput,
      onBlur: () => saveSite(),
      onChange: setAddressInput,
      problem: addressInput.trim() === '' ? null : address.problem,
    },
    busy,
    choosePlatform,
    choices: {
      'embed-height': { onChange: setEmbedHeight, value: embedHeight },
      'embed-theme': { onChange: setEmbedTheme, value: embedTheme },
    },
    hasPage,
    language: { onChange: setLanguage, value: language },
    /** The page the live headline names. An app's map is on no page to open. */
    liveUrl: !hasPage ? null : verifiedPage ? verifiedPageUrl(verifiedPage) : primaryPageUrl(saved),
    milestones,
    model,
    /** Whether this website is its region's official site now. */
    owned,
    pickPage,
    platform,
    /** Whether enough is chosen for the steps to be about this site or app. */
    ready: activeTrack !== null && (!hasPage || atlasPath !== null),
    recheck,
    removePage,
    result,
    saveState,
    setTrack,
    switchTo,
    track,
    wording: SURFACE_WORDING[type],
    working,
  }
}

export type Install = ReturnType<typeof useInstall>

/** POST to one of this client's endpoints; `null` for anything but a JSON 200. */
async function post<T>(url: string, body?: unknown): Promise<T | null> {
  const { body: answer, ok } = await sendJson(url, { body })
  return ok ? (answer as T) : null
}
