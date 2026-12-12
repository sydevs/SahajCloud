'use client'

import type { MapPageRow, PageOption } from './mapPageRows'
import type { Action, Notice, PlatformId, Step, TrackId } from './steps'
import type { InstallValues } from './templates'

import {
  Button,
  Collapsible,
  FieldDescription,
  FieldError,
  SelectInput,
  TextInput,
} from '@payloadcms/ui'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { ClaimResult, VerifyEmbedResponse } from '@/collections/Clients/endpoints/verifyEmbed'
import { CopyBlock } from '@/components/admin/CopyBlock'
import { StackedTable } from '@/components/admin/helpers/stackedTable'
import { InfoBanner } from '@/components/admin/InfoBanner'
import { StatusIcon } from '@/components/admin/ReadinessField/StatusIcon'
import { ToggleGroup } from '@/components/admin/ToggleGroupField/ToggleGroup'
import {
  ATLAS_DEFAULT_COLORS,
  BRAND_COLOR_LABELS,
  DEFAULT_SERVICE_LOGO,
  effectiveColor,
  isBrandColor,
} from '@/lib/clients/appearance'
import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import type { EmbedHeight } from '@/lib/clients/site'
import { ownedHost, primaryPageUrl, reportedMountsFor, sameMount } from '@/lib/clients/site'
import type { CanonicalVerification } from '@/lib/clients/verification'
import type { Client, ClientLanguagePages } from '@/payload-types'

import { InstallBanners } from './InstallBanners'
import styles from './InstallGuide.module.css'
import {
  alreadyVerified,
  type BannerContent,
  buildInstallModel,
  buildMilestones,
  checkOutcome,
  installBanners,
  installSettled,
  sectionConfirmed,
  type StepStatus,
} from './installModel'
import { InstallProgress } from './InstallProgress'
import { MapPages } from './MapPages'
import {
  hostHints,
  PLATFORM_LABELS,
  PLATFORM_RECOGNISE,
  readAtlasAddress,
  SIZING_HELP,
  TRACK_META,
  TRACKS_BY_PLATFORM,
  tracksFor,
} from './steps'

/**
 * The Install tab: how one volunteer gets the atlas onto their own site (#1055).
 *
 * **There is no Verify step, on purpose.** Every check this tab can run, it runs
 * by itself: the address is validated as it is typed, and the moment the widget
 * reports itself from the chosen page the tab confirms the embed, claims the
 * region's canonical URLs if nobody else holds them, and runs the SEO checks.
 * A button to remember is a button somebody does not press, and the failure that
 * follows — a site that looks installed and is unindexable — is invisible to the
 * person who caused it. The Check buttons only bring that forward.
 *
 * **Each section waits for the one before it.** Nothing is chosen for the
 * volunteer, so the steps never show for a platform they did not pick, and
 * step 4 waits until the atlas is detected and confirmed: it builds on a working
 * map, and on Wix it starts by renaming the page step 3 made.
 *
 * **Everything it knows comes off the service's own record**, re-read on a
 * timer, and every choice made here is saved back to it as it is made
 * (`useSiteSave`): the kind of site, the address, the map's height and the
 * site's language. Reopening the tab picks up where it was left. The edit form
 * never carries those fields (`admin.disabled` on `Clients.site`), so saving
 * the form cannot write back an older copy.
 */

const POLL_MS = 10_000

/** What `GET /api/clients/:id` gives the tab, narrowed to what it reads. */
type PolledClient = Pick<Client, 'embedMetadata' | 'canonical' | 'enabled' | 'site'>

/** Which Check button asked, so its answer shows beside it. */
type CheckSource = 'sidebar' | 'section3' | 'section4'

interface InstallGuideProps {
  clientId: number
  /** The service's API key, revealed server-side for this one render. */
  apiKey: string | null
  cmsUrl: string
  widgetUrl: string
  /** This service's Edit view, where its API key is generated and its branding set. */
  editUrl: string
  /** What the tab saved last time: the kind of site, the address, the map's height. */
  initialSite: Client['site'] | null
  initialLanguage: string | null
  languageOptions: Array<{ label: string; value: string }>
  initialEmbedMetadata: EmbedMetadata | null
  initialVerification: CanonicalVerification | null
  /** The pages in other languages the nightly check found (`canonical.pages`). */
  initialLanguagePages: ClientLanguagePages | null
  /** Whether this service's site is the home for its region's links. */
  initialOwned: boolean
  /** The region's name, or `null` for a worldwide map. Set by an admin, read-only here. */
  regionName: string | null
  /** What "Make it yours" previews, as stored — `null` where nothing is set. */
  appearance: Appearance
}

/** A service's look, as the Atlas tab holds it. */
export interface Appearance {
  logoUrl: string | null
  colors: Record<keyof typeof ATLAS_DEFAULT_COLORS, string | null>
  /**
   * Where a seeker's reply lands: the support email, else the sender address
   * (`USER_EMAIL_FROM`, server-only), since a registration email without one
   * carries no Reply-To.
   */
  replyTo: string
  /** The mailing-list provider's name while the list is on, else `null`. */
  mailingList: string | null
}

/**
 * Four small tiles — the logo and the three brand colours — each showing the
 * default when the service has none of its own, and a two-row table of where
 * replies and subscribers go, the other two things the Atlas tab sets.
 */
function AppearancePreview({ appearance }: { appearance: Appearance }) {
  return (
    <>
      <div className={styles.appearance}>
        <figure className={styles.tile}>
          <img
            alt=""
            className={styles.tileLogo}
            src={appearance.logoUrl ?? DEFAULT_SERVICE_LOGO}
          />
          <figcaption>
            Logo
            <span className={styles.tileNote}>{appearance.logoUrl ? 'Yours' : 'Default'}</span>
          </figcaption>
        </figure>
        {(Object.keys(BRAND_COLOR_LABELS) as Array<keyof typeof ATLAS_DEFAULT_COLORS>).map(
          (column) => {
            const value = appearance.colors[column]
            const color = effectiveColor(column, value)
            return (
              <figure className={styles.tile} key={column}>
                <span className={styles.tileColor} style={{ background: color }} />
                <figcaption>
                  {BRAND_COLOR_LABELS[column]}
                  <span className={styles.tileNote}>
                    {color.toUpperCase()} {isBrandColor(value) ? '' : '· Default'}
                  </span>
                </figcaption>
              </figure>
            )
          },
        )}
      </div>
      <div className={styles.appearanceTable}>
        <StackedTable
          appearance="condensed"
          columns={[
            {
              accessor: 'setting',
              cells: ['Contact Email', 'Mailing List'],
              heading: 'Setting',
            },
            {
              accessor: 'value',
              cells: [
                `${appearance.replyTo} — Seekers’ replies to emails are sent here`,
                appearance.mailingList ??
                  'None configured — configure it to automatically subscribe new seekers to your mailing list',
              ],
              heading: 'Current',
            },
          ]}
          rows={[{ id: 'replies' }, { id: 'list' }]}
        />
      </div>
    </>
  )
}

export function InstallGuide(props: InstallGuideProps): React.ReactElement {
  const { clientId, apiKey, cmsUrl, widgetUrl, editUrl } = props

  const saved = props.initialSite
  const [track, setTrackState] = useState<TrackId | null>(saved?.track ?? null)
  const [platform, setPlatform] = useState<PlatformId | null>(
    saved?.track ? TRACK_META[saved.track].platform : null,
  )
  const [addressInput, setAddressInput] = useState(() => primaryPageUrl(saved) ?? '')
  const [embedHeight, setEmbedHeightState] = useState<EmbedHeight>(saved?.embedHeight ?? 'screen')
  const [language, setLanguageState] = useState(props.initialLanguage)
  const [owned, setOwned] = useState(props.initialOwned)
  const [embedMetadata, setEmbedMetadata] = useState(props.initialEmbedMetadata)
  const [verification, setVerification] = useState(props.initialVerification)
  const [languagePages, setLanguagePages] = useState(props.initialLanguagePages)
  const [pageChoices, setPageChoices] = useState(saved?.languagePages ?? null)
  const { state: saveState, save, report } = useSiteSave(clientId)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ from: CheckSource; banner: BannerContent } | null>(null)

  // What has already been confirmed for, so a poll that finds the same report
  // again does not re-run verification every ten seconds.
  const confirmedFor = useRef<string | null>(null)
  // The last answer, verbatim, so an unchanged poll touches no state.
  const lastRead = useRef<string | null>(null)

  const address = useMemo(
    () =>
      readAtlasAddress(addressInput, {
        oneLevel:
          platform === 'wix' || platform === 'squarespace' ? PLATFORM_LABELS[platform] : undefined,
      }),
    [addressInput, platform],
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
      cmsUrl,
      widgetUrl,
      embedHeight,
      language,
    }
  }, [apiKey, atlasPath, cmsUrl, widgetUrl, embedHeight, language])

  const tracks = useMemo(() => tracksFor(values), [values])
  const activeTrack = track ? tracks[track] : null

  const model = useMemo(
    () =>
      buildInstallModel({
        embedMetadata,
        verification,
        atlasUrl: atlasPath,
        track: activeTrack,
        busy,
        host: address.host,
        mapPages: {
          pages: languagePages,
          choices: pageChoices,
          site: { ...saved, domain: address.host ?? saved?.domain, page: atlasPath },
          language,
        },
      }),
    [
      embedMetadata,
      verification,
      atlasPath,
      activeTrack,
      busy,
      address.host,
      languagePages,
      pageChoices,
      saved,
      language,
    ],
  )

  const milestones = buildMilestones({
    model,
    verification,
    owned,
    track: activeTrack,
    regionName: props.regionName,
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

  const savedDomain = saved?.domain ?? null
  const hasTrack = activeTrack !== null
  const hints = useMemo(
    () =>
      platform && hasTrack ? hostHints({ address, platform, trackId: track, savedDomain }) : [],
    [address, platform, hasTrack, track, savedDomain],
  )

  // Each choice is saved as it is made. The address waits for a pause in typing
  // and for an address with no problem, so a half-typed one is never stored.
  // `stored` is the address last sent: a save carries the typed address while it
  // has no problem, and the stored one otherwise.
  const stored = useRef({ domain: saved?.domain ?? null, page: saved?.page ?? null })
  const saveSite = useCallback(
    (patch: Partial<NonNullable<Client['site']>> = {}) => {
      const site = {
        ...(address.problem === null
          ? { domain: address.host, page: address.path }
          : stored.current),
        track,
        embedHeight,
        ...patch,
      }
      stored.current = { domain: site.domain ?? null, page: site.page ?? null }
      save({ site })
    },
    [address, track, embedHeight, save],
  )
  /** Store the typed address now, when it has no problem and differs from the stored one. */
  const saveAddress = useCallback(() => {
    if (address.problem !== null) return
    if (address.host === stored.current.domain && address.path === stored.current.page) return
    saveSite()
  }, [address, saveSite])
  useEffect(() => {
    // ⚠ A stored address is live: `site.domain` is the key's whole origin
    // allowlist, so a half-typed edit saved on a pause turns away every visitor.
    // Changing one waits for the field to lose focus, or for Check.
    if (stored.current.domain) return
    const timer = setTimeout(saveAddress, ADDRESS_SAVE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [saveAddress])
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
   * Re-read the record. The one thing that makes this tab live.
   *
   * Two bounds, both because this runs every {@link POLL_MS} for as long as the
   * tab is open — and the tab is the one page a volunteer is told to leave open
   * while they work: it asks for the four fields the tab reads rather than the
   * whole document, and it leaves state untouched when the answer is byte-for-byte
   * the previous one, so an unchanged poll costs no re-render.
   */
  const reread = useCallback(async (): Promise<PolledClient | null> => {
    try {
      const response = await fetch(
        `/api/clients/${clientId}?depth=0&select[embedMetadata]=true&select[canonical]=true&select[enabled]=true&select[site]=true`,
        { credentials: 'include' },
      )
      if (!response.ok) return null
      const text = await response.text()
      const body = JSON.parse(text) as PolledClient
      if (text !== lastRead.current) {
        lastRead.current = text
        setEmbedMetadata((body.embedMetadata ?? null) as EmbedMetadata | null)
        setVerification((body.canonical?.verification ?? null) as CanonicalVerification | null)
        setLanguagePages(body.canonical?.pages ?? null)
        setOwned(ownedHost(body) !== null)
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
      saveAddress()
      await save.flush()
      const verify = await post<VerifyEmbedResponse>(`/api/clients/${clientId}/verify-embed`)
      await reread()
      return { claim: verify?.claim ?? null, verify }
    } finally {
      setBusy(false)
    }
  }, [clientId, reread, save, saveAddress])

  // The poll. Re-reading the record is what turns a report arriving on the
  // volunteer's own site into a confirmed install with nothing clicked.
  //
  // ⚠ **It stops once nothing it reads can change without a person** — see
  // `installSettled`. A volunteer leaves this page open, so polling on would be
  // 360 document reads an hour saying the same thing.
  const settled = installSettled(model)
  useEffect(() => {
    if (settled) return
    const timer = setInterval(() => void reread(), POLL_MS)
    return () => clearInterval(timer)
  }, [reread, settled])

  // And this is what acts on it. Keyed on the mount, so a second report from the
  // same page does nothing and a report from a different page confirms afresh.
  useEffect(() => {
    const candidate = model.candidate
    if (!candidate || busy) return
    if (confirmedFor.current === candidate.key) return
    confirmedFor.current = candidate.key
    // Already confirmed at this page: opening the tab again must not re-run a
    // browser verification. "Check again" still forces one.
    if (alreadyVerified(verification, candidate)) return
    void confirm()
  }, [model.candidate, busy, confirm, verification])

  /**
   * Re-run everything after a fix, for a volunteer who has just redone a step.
   *
   * It asks `reportedMountsFor` directly rather than rebuilding the model: that
   * function is also what `buildInstallModel` picks the candidate with, so the
   * button and the poll cannot disagree about which mount to claim.
   */
  const recheck = async (from: CheckSource): Promise<void> => {
    setResult(null)
    const polled = await reread()
    const candidate = reportedMountsFor(
      (polled?.embedMetadata ?? embedMetadata) as EmbedMetadata | null,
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
        searchListings: activeTrack?.searchListings !== false,
        ...answers,
      }),
    })
  }

  const choosePlatform = (next: PlatformId) => {
    setPlatform(next)
    setResult(null)
    const choices = TRACKS_BY_PLATFORM[next]
    setTrack(choices.length === 1 ? choices[0] : null)
  }
  const switchTo = (to: TrackId) => {
    const next = TRACK_META[to].platform
    if (next !== platform) {
      setPlatform(next)
      setResult(null)
    }
    setTrack(to)
  }
  // The last section, after step 4 whenever step 4 shows.
  const nextSection = activeTrack?.more && working ? 5 : 4

  const tracksHere = platform ? TRACKS_BY_PLATFORM[platform] : []
  const showProblem = addressInput.trim() !== '' && address.problem !== null
  const ready = activeTrack !== null && atlasPath !== null
  const banners = installBanners(model)
  const verifiedPage = verification?.verified
  const livePage = verifiedPage
    ? `https://${verifiedPage.domain}${verifiedPage.mount}`
    : primaryPageUrl(saved)

  // A lone step, and the unordered follow-on steps, carry no number.
  const stepCard = (step: Step, number: number | null, quiet: boolean) => (
    <StepCard
      embedHeight={embedHeight}
      key={step.id}
      number={number}
      onEmbedHeight={setEmbedHeight}
      onSwitch={switchTo}
      quiet={quiet}
      status={model.stepStatus[step.id]}
      step={step}
    />
  )

  return (
    <div className={styles.layout}>
      <div className={styles.main}>
        <InstallBanners banners={banners} liveUrl={livePage} />
        {apiKey === null ? (
          <div className={styles.banners}>
            <InfoBanner
              action={{ href: editUrl, label: 'Generate one on the Edit tab' }}
              title="No API key yet"
              type="error"
            >
              Every value below needs one.
            </InfoBanner>
          </div>
        ) : null}

        <section className={styles.section}>
          <h3 className={styles.heading}>
            1. What kind of site is it? <SaveState state={saveState} />
          </h3>
          <div className={styles.choice}>
            <ToggleGroup
              aria-label="What kind of site is it?"
              onChange={(next) => choosePlatform(next as PlatformId)}
              options={(Object.keys(PLATFORM_LABELS) as PlatformId[]).map((id) => ({
                label: PLATFORM_LABELS[id],
                value: id,
              }))}
              value={platform ?? ''}
            />
          </div>
          <FieldDescription
            description={platform ? PLATFORM_RECOGNISE[platform] : 'Choose how your site is built.'}
            path="platform"
          />

          {tracksHere.length > 1 ? (
            <>
              <div className={styles.choice}>
                <ToggleGroup
                  aria-label="Which version?"
                  onChange={(next) => setTrack(next as TrackId)}
                  options={tracksHere.map((id) => ({ label: TRACK_META[id].label, value: id }))}
                  value={track ?? ''}
                />
              </div>
              <FieldDescription
                description={activeTrack ? activeTrack.recognise : 'Which version is it?'}
                path="track"
              />
            </>
          ) : null}

          {activeTrack?.caveat ? (
            <div className={styles.banners}>
              <NoticeBanner
                notice={{ ...activeTrack.caveat, tone: 'warning' }}
                onSwitch={switchTo}
              />
            </div>
          ) : null}
        </section>

        {activeTrack ? (
          <section className={styles.section}>
            <h3 className={styles.heading}>2. Where should the atlas live?</h3>
            {/* Not a control: it saves when focus leaves the group, and the
                input inside it is what a keyboard reaches. */}
            {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
            <div className={styles.urlField} onBlur={saveAddress}>
              <TextInput
                // Payload's error tooltip truncates a sentence, so the whole
                // message goes in the description and the tooltip stays short.
                Description={
                  <FieldDescription
                    className={showProblem ? styles.problem : undefined}
                    description={
                      showProblem && address.problem
                        ? address.problem
                        : addressHelp(activeTrack.platform)
                    }
                    path="atlasUrl"
                  />
                }
                Error={
                  showProblem ? <FieldError message="Check this address" showError /> : undefined
                }
                label="Atlas address"
                onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                  setAddressInput(event.target.value)
                }
                path="atlasUrl"
                placeholder="https://yoursite.org/classes"
                showError={showProblem}
                value={addressInput}
              />
            </div>
            {activeTrack.languageHelp ? (
              <div className={styles.urlField}>
                <SelectInput
                  description={activeTrack.languageHelp}
                  Error={
                    model.languageProblem ? (
                      <FieldError message={model.languageProblem} showError />
                    ) : undefined
                  }
                  label="Language of your site"
                  name="language"
                  onChange={(option) =>
                    setLanguage((option as { value?: string } | null)?.value ?? null)
                  }
                  options={props.languageOptions}
                  path="language"
                  showError={Boolean(model.languageProblem)}
                  value={language ?? ''}
                />
              </div>
            ) : null}
            <div className={styles.urlField}>
              <TextInput
                Description={
                  <FieldDescription
                    description={regionHelp(props.regionName, activeTrack.classAddresses !== false)}
                    path="region"
                  />
                }
                label="Region"
                path="region"
                readOnly
                value={props.regionName ?? 'Worldwide'}
              />
            </div>
            {hints.length > 0 ? (
              <div className={styles.banners}>
                {hints.map((hint) => (
                  <NoticeBanner key={hint.title} notice={hint} onSwitch={switchTo} />
                ))}
              </div>
            ) : null}
          </section>
        ) : null}

        {ready ? (
          <section className={styles.section}>
            <h3 className={styles.heading}>3. Get the atlas on your site</h3>
            {activeTrack.requires ? (
              <NoticeBanner notice={activeTrack.requires} onSwitch={switchTo} />
            ) : null}
            <ol className={styles.steps}>
              {activeTrack.steps.map((step, index) =>
                stepCard(step, activeTrack.steps.length === 1 ? null : index + 1, false),
              )}
            </ol>
            {sectionConfirmed(activeTrack.steps, model.stepStatus) ? null : (
              <CheckButton busy={busy} onClick={() => void recheck('section3')} />
            )}
            {result?.from === 'section3' ? <ResultBanner banner={result.banner} /> : null}
          </section>
        ) : null}

        {ready && working && activeTrack.more ? (
          <section className={styles.section}>
            <h3 className={styles.heading}>4. {activeTrack.more.title}</h3>
            <p className={styles.intro}>{activeTrack.more.intro}</p>
            <ol className={styles.steps}>
              {activeTrack.more.steps.map((step) =>
                stepCard(step, null, Boolean(activeTrack.more?.optional)),
              )}
              {model.mapPages.length > 0 ? (
                <MapPagesCard
                  onPick={(locale, mount) => {
                    const next = { ...pageChoices, [locale]: mount }
                    setPageChoices(next)
                    // A group saved in part keeps its other fields: Payload fills them from the row.
                    save({ site: { languagePages: next } })
                  }}
                  onPickDefault={(page) => {
                    // The default language's page is the Atlas address: step 2's field follows.
                    const domain = address.host ?? saved?.domain
                    if (!domain) return
                    setAddressInput(`https://${domain}${page}`)
                    saveSite({ domain, page })
                  }}
                  onRemove={async (option) => {
                    report('saving')
                    const dropped = await post(`/api/clients/${clientId}/forget-page`, {
                      page: option.key,
                    })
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
                  }}
                  rows={model.mapPages}
                  state={model.mapPagesVerdict.state}
                />
              ) : null}
            </ol>
            {activeTrack.more.optional ||
            sectionConfirmed(activeTrack.more.steps, model.stepStatus) ? null : (
              <CheckButton busy={busy} onClick={() => void recheck('section4')} />
            )}
            {result?.from === 'section4' ? <ResultBanner banner={result.banner} /> : null}
          </section>
        ) : null}

        {ready ? (
          <section className={styles.section}>
            <h3 className={styles.heading}>{nextSection}. Make it yours</h3>
            <p className={styles.intro}>
              This is how your map and the emails people get after registering look right now.
              Anything you haven’t chosen yet uses a default.
            </p>
            <AppearancePreview appearance={props.appearance} />
            <div>
              <Button buttonStyle="secondary" el="link" margin={false} url={editUrl}>
                Customize Atlas appearance
              </Button>
            </div>
          </section>
        ) : null}

        {/* Last, and only while the widget reported a box too small to browse in: it is a
            problem to fix rather than a step in the install, so it carries no number. */}
        {model.problems.includes('room') ? (
          <section className={styles.section} id={SIZING_HELP.anchor}>
            <h3 className={styles.heading}>{SIZING_HELP.title}</h3>
            <p className={styles.intro}>
              <Inline text={SIZING_HELP.intro} />
            </p>
            <ol className={styles.actions}>
              {SIZING_HELP.steps.map((step) => (
                <li key={step}>
                  <Inline text={step} />
                </li>
              ))}
            </ol>
          </section>
        ) : null}
      </div>

      <aside className={styles.sidebar}>
        <h3 className={styles.heading}>Where this install stands</h3>
        <InstallProgress milestones={milestones} />
        <Button
          buttonStyle="secondary"
          disabled={busy}
          margin={false}
          onClick={() => void recheck('sidebar')}
        >
          {busy ? 'Checking…' : 'Check again'}
        </Button>
        {result?.from === 'sidebar' ? <ResultBanner banner={result.banner} /> : null}
      </aside>
    </div>
  )
}

/** POST to one of this service's endpoints; `null` for anything but a JSON 200. */
async function post<T>(url: string, body?: unknown): Promise<T | null> {
  try {
    const response = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      ...(body !== undefined && {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    })
    return response.ok ? ((await response.json()) as T) : null
  } catch {
    return null
  }
}

const ADDRESS_SAVE_DELAY_MS = 800

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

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
function useSiteSave(clientId: number) {
  const [state, setState] = useState<SaveStatus>('idle')
  const queue = useRef<Promise<void>>(Promise.resolve())
  const save = useMemo(() => {
    const run = (patch: Record<string, unknown>) => {
      setState('saving')
      queue.current = queue.current.then(async () => {
        try {
          const response = await fetch(`/api/clients/${clientId}?depth=0&select[id]=true`, {
            method: 'PATCH',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patch),
          })
          setState(response.ok ? 'saved' : 'error')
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

/** A quiet word beside a heading, saying whether the last change was kept. */
function SaveState({ state }: { state: SaveStatus }) {
  if (state === 'idle') return null
  return (
    <span className={state === 'error' ? styles.saveError : styles.saveState}>
      {state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : 'Could not save'}
    </span>
  )
}

/** What the read-only region means for this site. */
function regionHelp(regionName: string | null, classAddresses: boolean): string {
  if (regionName === null) {
    return 'The map opens on the whole world. Only an admin can change this.'
  }
  return classAddresses
    ? `The map opens on ${regionName}, and atlas links for ${regionName} lead to your site once it is confirmed. Only an admin can change this.`
    : `The map opens on ${regionName}. Only an admin can change this.`
}

/** What the address field asks for before anything is typed. */
function addressHelp(platform: PlatformId): string {
  if (platform === 'wix' || platform === 'squarespace') {
    return 'Choose the address your atlas page will have: your domain, then one lowercase word. You will create the page in step 3.'
  }
  if (platform === 'wordpress') {
    return 'Choose the address your atlas page will have. The plugin creates the page for you in step 3.'
  }
  return 'Open the page where the map should appear, and copy its address from your browser’s address bar. No page yet? Type the address it will have.'
}

/** A section's own Check button, the primary action at its foot. */
function CheckButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <div className={styles.checkRow}>
      <Button buttonStyle="primary" disabled={busy} margin={false} onClick={onClick} size="large">
        {busy ? 'Checking…' : 'Check my site'}
      </Button>
    </div>
  )
}

function ResultBanner({ banner }: { banner: BannerContent }) {
  return (
    <div className={styles.result} role="status">
      <InstallBanners banners={[banner]} />
    </div>
  )
}

/** What each map height does, in the volunteer's terms. */
const EMBED_HEIGHT_LABELS: Record<EmbedHeight, { label: string; description: string }> = {
  fixed: {
    label: '640 pixels',
    description: 'A fixed box between your header and footer. Fits any page.',
  },
  screen: {
    label: '80% of screen',
    description: 'Grows with the screen, leaving room for your header.',
  },
  window: {
    label: 'Whole window',
    description: 'Covers the browser window, your header included, like an app.',
  },
}

/** A step's or a track's notice, with a button where it offers another track. */
function NoticeBanner({ notice, onSwitch }: { notice: Notice; onSwitch: (to: TrackId) => void }) {
  const { action } = notice
  return (
    <InfoBanner
      action={action ? { label: action.label, onClick: () => onSwitch(action.to) } : undefined}
      title={notice.title}
      type={notice.tone ?? 'default'}
    >
      {notice.text}
    </InfoBanner>
  )
}

/** One step, its instructions, and what the checks say about it. */
function StepCard({
  number,
  step,
  status,
  quiet,
  embedHeight,
  onEmbedHeight,
  onSwitch,
}: {
  number: number | null
  step: Step
  status?: StepStatus
  /** A step nothing checks, in a section where saying so on each one is noise. */
  quiet: boolean
  embedHeight: EmbedHeight
  onEmbedHeight: (next: EmbedHeight) => void
  onSwitch: (to: TrackId) => void
}): React.ReactElement {
  const failed = status?.state === 'fail'
  const finished = status?.state === 'pass' || status?.state === 'done'
  const foldKey = useFoldKey(status?.state)
  return (
    <li data-step={step.id}>
      <Collapsible
        key={foldKey}
        actions={quiet ? null : <StepState status={status} unobservable={step.unobservable} />}
        collapsibleStyle={failed ? 'error' : 'default'}
        header={
          <span className={styles.stepTitle}>
            {number === null ? step.title : `${number}. ${step.title}`}
          </span>
        }
        initCollapsed={finished}
      >
        {step.notice ? (
          <div className={styles.stepNotice}>
            <NoticeBanner notice={step.notice} onSwitch={onSwitch} />
          </div>
        ) : null}
        <ol className={styles.actions}>
          {/* By position: a step's actions are a fixed list, and the custom snippet's
              text changes with the height chosen inside it. */}
          {step.actions.map((action, index) => (
            <ActionItem
              action={action}
              embedHeight={embedHeight}
              key={index}
              onEmbedHeight={onEmbedHeight}
            />
          ))}
        </ol>

        {failed && status.messages.length > 0 ? (
          <ul className={styles.stepMessages}>
            {status.messages.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        ) : null}
      </Collapsible>
    </li>
  )
}

/**
 * The key a step card remounts on, which is when `initCollapsed` is read again: a check that
 * confirms the step folds it, and one that fails it opens it. An edit that only returns it to
 * unchecked keeps the key, so changing an answer leaves every card as it was.
 */
function useFoldKey(state: StepStatus['state'] | undefined): string {
  const [key, setKey] = useState<string>(state ?? 'none')
  if (state && state !== 'unknown' && state !== key) setKey(state)
  return state && state !== 'unknown' ? state : key
}

/** Step 4's "Your map pages" card: a step like the others, its state read from the pages picked. */
function MapPagesCard({
  rows,
  state,
  onPick,
  onPickDefault,
  onRemove,
}: {
  rows: MapPageRow[]
  state: 'pass' | 'fail' | 'unknown'
  onPick: (locale: string, mount: string) => void
  onPickDefault: (mount: string) => void
  onRemove: (option: PageOption) => Promise<void>
}): React.ReactElement {
  const foldKey = useFoldKey(state)
  return (
    <li data-step="map-pages">
      <Collapsible
        key={foldKey}
        actions={<StepState status={{ state, messages: [] }} />}
        collapsibleStyle={state === 'fail' ? 'error' : 'default'}
        header={<span className={styles.stepTitle}>Your map pages</span>}
        initCollapsed={state === 'pass'}
      >
        {/* No list of problems under the table: its Status column already names each one. */}
        <MapPages onPick={onPick} onPickDefault={onPickDefault} onRemove={onRemove} rows={rows} />
      </Collapsible>
    </li>
  )
}

/**
 * One instruction, with what it needs right under it: a value to copy, or a file
 * to download.
 */
function ActionItem({
  action,
  embedHeight,
  onEmbedHeight,
}: {
  action: Action
  embedHeight: EmbedHeight
  onEmbedHeight: (next: EmbedHeight) => void
}) {
  if (typeof action === 'string') {
    return (
      <li>
        <Inline text={action} />
      </li>
    )
  }
  const { text, snippet, download, choice, items } = action
  return (
    <li>
      <Inline text={text} />
      {items ? (
        <ul className={styles.subItems}>
          {items.map((item) => (
            <li key={item}>
              <Inline text={item} />
            </li>
          ))}
        </ul>
      ) : null}
      {choice === 'embed-height' ? (
        <div className={styles.inlineChoice}>
          <ToggleGroup
            aria-label="Map height"
            onChange={(next) => onEmbedHeight(next as EmbedHeight)}
            options={(Object.keys(EMBED_HEIGHT_LABELS) as EmbedHeight[]).map((id) => ({
              label: EMBED_HEIGHT_LABELS[id].label,
              value: id,
            }))}
            value={embedHeight}
          />
          <FieldDescription
            description={EMBED_HEIGHT_LABELS[embedHeight].description}
            path="embedHeight"
          />
        </div>
      ) : null}
      {download ? (
        <div className={styles.inlineValue}>
          <Button buttonStyle="primary" el="anchor" margin={false} size="small" url={download.url}>
            {download.label}
          </Button>
        </div>
      ) : null}
      {snippet ? <CopyBlock snippet={snippet} /> : null}
    </li>
  )
}

/**
 * Step text, with the two marks a step may carry: `**bold**` for a button the
 * volunteer has to find, and `` `code` `` for a name a developer types.
 */
function Inline({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, index) =>
        part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
          <strong key={index}>{part.slice(2, -2)}</strong>
        ) : part.startsWith('`') && part.endsWith('`') && part.length > 2 ? (
          <code className={styles.inlineMark} key={index}>
            {part.slice(1, -1)}
          </code>
        ) : (
          part
        ),
      )}
    </>
  )
}

/** The step's check result, quiet unless there is one. */
function StepState({ status, unobservable }: { status?: StepStatus; unobservable?: boolean }) {
  if (status?.state === 'done') {
    return (
      <span className={styles.statePass} title="A later step is confirmed, so this one was done.">
        <StatusIcon passed title="Done" />
        Done
      </span>
    )
  }
  if (status && status.state !== 'unknown') {
    const passed = status.state === 'pass'
    return (
      <span className={passed ? styles.statePass : styles.stateFail}>
        <StatusIcon passed={passed} />
        {passed ? 'Confirmed' : 'Check this step'}
      </span>
    )
  }
  return unobservable ? <span className={styles.stateQuiet}>Not checked automatically</span> : null
}
