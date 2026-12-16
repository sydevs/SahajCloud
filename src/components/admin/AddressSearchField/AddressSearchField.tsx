'use client'

import type { TextFieldClientComponent } from 'payload'

import {
  Banner,
  FieldDescription,
  FieldError,
  FieldLabel,
  ReactSelect,
  type ReactSelectOption,
  useField,
  useForm,
  useLocale,
} from '@payloadcms/ui'
import dynamic from 'next/dynamic'
import React, { useEffect, useState } from 'react'

import { labelText } from '@/components/admin/helpers/labelText'
import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import { baseLanguageOrDefault } from '@/lib/locales'
import type { MapboxFeature } from '@/lib/mapbox/feature'
import { isManualMapboxId, makeManualMapboxId } from '@/lib/mapbox/manualLocation'

import { readPickedPlace } from './pickedPlace'

/**
 * The mount's props, from the library itself, so `permanent` is type-checked
 * (#893). A `typeof import(...)` in a type position is erased, so this costs no
 * eager import of a module that touches `window`.
 */
type GeocoderProps = React.ComponentProps<typeof import('@mapbox/search-js-react').Geocoder>

/**
 * `@mapbox/search-js-react` registers a custom element on import (it touches
 * `window`/`customElements`), so load it client-side only via `next/dynamic`.
 *
 * ⚠ The cast is `next/dynamic`'s alone: it infers no props from a
 * `ForwardRefExoticComponent`. Never widen it past `GeocoderProps`.
 */
const Geocoder = dynamic(async () => (await import('@mapbox/search-js-react')).Geocoder, {
  ssr: false,
}) as unknown as React.ComponentType<GeocoderProps>

/** Replace the last segment of a dotted path (e.g. `address.mapboxId` → `address.street`). */
function toSiblingPath(path: string, siblingName: string): string {
  const parts = path.split('.')
  parts[parts.length - 1] = siblingName
  return parts.join('.')
}

/**
 * Resolve a Payload theme CSS variable to a concrete `rgb()` color. Mapbox
 * *parses* its theme colors (to derive hover/active shades), so a raw
 * `var(--theme-…)` reference fails and falls back to its default dark text —
 * invisible on Payload's dark theme. Painting the var onto a throwaway element
 * and reading back the computed `color` yields a concrete value Mapbox accepts.
 */
function resolveColor(cssVar: string, fallback: string): string {
  const probe = document.createElement('span')
  probe.style.cssText = `color: var(${cssVar}, ${fallback}); position: absolute; visibility: hidden; pointer-events: none;`
  document.body.appendChild(probe)
  const color = getComputedStyle(probe).color || fallback
  probe.remove()
  return color
}

/** Mapbox theme built from Payload's resolved colors, refreshed on light/dark toggle. */
function usePayloadSearchTheme(): GeocoderProps['theme'] {
  const [theme, setTheme] = useState<GeocoderProps['theme']>(undefined)
  useEffect(() => {
    const read = () =>
      setTheme({
        variables: {
          fontFamily: getComputedStyle(document.body).fontFamily || 'inherit',
          colorText: resolveColor('--theme-elevation-800', '#202020'),
          colorBackground: resolveColor('--theme-input-bg', '#ffffff'),
          colorBackgroundHover: resolveColor('--theme-elevation-100', '#f0f0f0'),
          colorPrimary: resolveColor('--theme-elevation-1000', '#000000'),
          colorSecondary: resolveColor('--theme-elevation-400', '#9a9a9a'),
          borderRadius: '4px',
        },
      })
    read()
    // Payload toggles `data-theme` on <html>; re-read so the search box follows.
    const observer = new MutationObserver(read)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    return () => observer.disconnect()
  }, [])
  return theme
}

/**
 * Mapbox Geocoding v6 field component, bound to a `mapboxId` text field — used
 * by the Event address (`addressFields`) and the Regions location. Selecting a
 * result stores the Mapbox feature id (this field's value).
 *
 * ⚠ **The search is asked for as permanent, because its answer is stored.**
 * Search Box, which this replaced, takes no such parameter at all, so nothing
 * it returns may be kept (#893). Two `admin.custom` options tune it:
 *  - `searchTypes` — the Mapbox `types` filter (default `address,street`).
 *  - `searchTypesField` + `searchTypesByValue` — scope `types` to a sibling
 *    field's value (Regions narrow the search by `level`); read reactively, with
 *    `searchTypes` as the fallback.
 *  - `populateAddress` — when set, also fills the sibling address fields
 *    (street/city/region/country/postCode/lat/long) from the result. Off for
 *    id-only use (Regions store just the id).
 *  - `populateName` — when set, fills the sibling `name` field from the result
 *    (used by Regions to name a node after the place picked).
 *  - `populateCountrySlug` — when set, writes a picked country's ISO code to the
 *    sibling `slug`, over any value there (Regions), so a new country's address
 *    reads like every other's (`/gb`). The atlas reads the code from `isoCode`.
 *  - `populateIsoCode` — when set, writes a picked country's or state's ISO code
 *    to the sibling `isoCode`, over any value there (Regions).
 *
 * Every sibling write but those last two is skip-if-already-populated, so a
 * selection never clobbers values already entered.
 *
 * Dependent fields reveal off this field's value (the address siblings in
 * `addressFields`; the manual-coordinates row in Regions), so writing it via
 * `useField().setValue` is what reveals them. "Enter manually" stores the
 * `manual` sentinel — also the fallback when no `NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN`
 * is configured.
 */
const AddressSearchField: TextFieldClientComponent = ({ field, path, readOnly }) => {
  const { label, localized, required, admin } = field
  const description = admin?.description
  const config = (admin?.custom ?? {}) as {
    searchTypes?: string
    populateAddress?: boolean
    populateName?: boolean
    populateCountrySlug?: boolean
    populateIsoCode?: boolean
    searchTypesField?: string
    searchTypesByValue?: Record<string, string>
    placeholder?: string
    allowManual?: boolean
    allowManualByValue?: Record<string, boolean>
  }

  const { value, setValue, showError } = useField<string>({ path })
  // A street lands in the editing locale, so it is searched in that locale's
  // language and reads back unchanged once Events names the address in every
  // locale (`queueAddressLocalization`). A field adopting the place's own name
  // (Regions) keeps English.
  const locale = useLocale()
  const language = config.populateAddress ? baseLanguageOrDefault(locale?.code) : 'en'
  const { dispatchFields, getDataByPath } = useForm()
  const theme = usePayloadSearchTheme()
  const token = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN

  // Controlled search-box text. The box stays mounted (just hidden) while a
  // value is selected, so clearing the pill returns to it without a remount
  // flicker; resetting this empties the input on clear.
  const [query, setQuery] = useState('')

  // Scope the Mapbox `types` filter to a sibling field's value when configured
  // (Regions narrow the search by `level`); read it reactively via useField so
  // the search re-scopes live as that field changes. Falls back to a static
  // `searchTypes`, then to a street number and its street — nothing coarser,
  // since `populateAddress` reads the picked feature into the sibling `street`.
  // (Functions can't be passed through `admin.custom` — it's serialized to the
  // client — so the mapping is data.)
  const scopePath = config.searchTypesField ? toSiblingPath(path, config.searchTypesField) : path
  const { value: scopeValue } = useField<string>({ path: scopePath })
  const searchTypes =
    (config.searchTypesField ? config.searchTypesByValue?.[scopeValue ?? ''] : undefined) ??
    config.searchTypes ??
    'address,street'

  // Whether "Enter manually" is offered, resolved the same data-driven way as
  // `searchTypes`: a per-scope override (e.g. Regions disallow it at `country`
  // level) wins, then the static `allowManual`, then off. (Functions can't be
  // passed through `admin.custom` — it's serialized to the client — so this is
  // data, not a condition function.)
  const manualAllowed =
    (config.searchTypesField ? config.allowManualByValue?.[scopeValue ?? ''] : undefined) ??
    config.allowManual ??
    false

  // Only fill a sibling that isn't already populated, so a chosen result never
  // clobbers a value the user (or a prior selection) already set.
  const setSibling = (siblingName: string, siblingValue: number | string | null | undefined) => {
    if (siblingValue === undefined || siblingValue === null || siblingValue === '') return
    const targetPath = toSiblingPath(path, siblingName)
    const existing = getDataByPath(targetPath)
    if (existing !== undefined && existing !== null && existing !== '') return
    dispatchFields({ type: 'UPDATE', path: targetPath, value: siblingValue })
  }

  // ⚠ One feature, not the `{ features }` envelope Search Box answered with.
  const handleRetrieve = (feature: MapboxFeature) => {
    if (!feature) return
    const picked = readPickedPlace(feature)
    if (config.populateAddress) {
      for (const [name, value] of Object.entries(picked.address)) setSibling(name, value)
    }
    // Regions: adopt the selected place's name (only if not already filled).
    if (config.populateName) {
      setSibling('name', picked.name)
    }
    // Overwritten, not skip-if-populated: a re-picked country must not keep the
    // previous country's code. A state's code carries a hyphen, so only a bare
    // alpha-2 is a country's own.
    if (config.populateCountrySlug && picked.isoCode && !picked.isoCode.includes('-')) {
      dispatchFields({
        type: 'UPDATE',
        path: toSiblingPath(path, 'slug'),
        value: picked.isoCode.toLowerCase(),
      })
    }
    // Overwritten for the same reason. The field's own hook upper-cases and
    // judges the shape, so the code goes over as Mapbox spelled it.
    if (config.populateIsoCode && picked.isoCode) {
      dispatchFields({
        type: 'UPDATE',
        path: toSiblingPath(path, 'isoCode'),
        value: picked.isoCode,
      })
    }
    // Overwritten for the same reason. The field's own hook upper-cases and
    // judges the shape, so the code goes over as Mapbox spelled it.
    if (config.populateIsoCode && picked.isoCode) {
      dispatchFields({
        type: 'UPDATE',
        path: toSiblingPath(path, 'isoCode'),
        value: picked.isoCode,
      })
    }
    // Set our own value last: this triggers the form's condition recompute, which
    // reveals dependent fields (the address siblings, or the manual-coordinates row).
    setValue(picked.mapboxId ?? makeManualMapboxId())
  }

  const fieldClasses = [
    'field-type',
    'address-search',
    showError && 'error',
    readOnly && 'read-only',
  ]
    .filter(Boolean)
    .join(' ')

  // Empty-state affordances (the pill replaces these once a value is set).
  const showManualButton = !value && manualAllowed && !readOnly
  // Dead end: nothing can fill the field — no search box and no manual entry.
  const showNoInputBanner = !value && !token && !manualAllowed && !readOnly

  const ariaLabel = labelText(label, path)

  return (
    <div className={fieldClasses} style={mergeFieldStyles(admin)}>
      <FieldLabel label={label} localized={localized} required={required} />
      {/* The label claims no control: which one is mounted depends on whether
          a value is stored, and Mapbox's `Geocoder` takes neither an `id` nor
          an aria prop, so no single element can hold `field-<path>`. Naming
          the group is what a screen reader reads on entering it instead. */}
      <div aria-label={ariaLabel} className="field-type__wrap" role="group">
        <FieldError path={path} showError={showError} />
        {/* Selected: the stored id (or the `manual` sentinel) shown as a single
            pill inside an input-styled control — the same chip ReactSelect
            renders, so it matches the rest of the admin. The dropdown chevron
            and clear-all indicator are removed (no menu here); the pill's own ✕
            clears it, which resets the value, re-reveals the search box, and
            re-hides the dependent fields. */}
        {value ? (
          <ReactSelect
            aria-label={ariaLabel}
            className="address-search__selected"
            isMulti
            isClearable={false}
            isSearchable={false}
            menuIsOpen={false}
            disabled={readOnly}
            options={[]}
            value={
              [
                { label: isManualMapboxId(value) ? 'Custom location' : value, value },
              ] as unknown as ReactSelectOption[]
            }
            onChange={() => {
              setQuery('')
              setValue('')
            }}
            components={{
              DropdownIndicator: () => null,
              IndicatorSeparator: () => null,
            }}
          />
        ) : null}
        {/* Kept mounted (just hidden) while a value is selected so clearing the
            pill returns to it without a remount flicker. Remounts only on
            light/dark toggle or a search-scope change (key), so it always
            paints with concrete colors rather than Mapbox's default dark text. */}
        {token && theme && !readOnly ? (
          <div style={value ? { display: 'none' } : undefined}>
            <Geocoder
              key={`${theme.variables?.colorText}:${searchTypes}:${language}`}
              accessToken={token}
              onRetrieve={handleRetrieve}
              value={query}
              onChange={setQuery}
              placeholder={config.placeholder ?? 'Search for your address…'}
              options={{ types: searchTypes, language, permanent: true }}
              theme={theme}
            />
          </div>
        ) : null}
        {showManualButton ? (
          <button
            type="button"
            className="address-search__toggle"
            onClick={() => setValue(makeManualMapboxId())}
          >
            Enter manually
          </button>
        ) : null}
        {showNoInputBanner ? (
          <Banner type="error">
            Address search needs a Mapbox access token, and manual entry isn’t available here.
          </Banner>
        ) : null}
        <FieldDescription description={description} path={path} />
      </div>
    </div>
  )
}

export default AddressSearchField
