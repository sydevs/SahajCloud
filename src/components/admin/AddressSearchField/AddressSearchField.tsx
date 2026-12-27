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
 * *parses* its theme colors to derive hover/active shades, so a raw
 * `var(--theme-…)` falls back to its default dark text — invisible on Payload's
 * dark theme. Painting the var onto a throwaway element reads a concrete one back.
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
 * Mapbox Geocoding v6 field component, bound to a `mapboxId` text field — the
 * Event address (`addressFields`) and the Regions location. ⚠ **The search is
 * asked for as permanent, because its answer is stored.** Search Box, which this
 * replaced, takes no such parameter, so nothing it returns may be kept (#893).
 */
const AddressSearchField: TextFieldClientComponent = ({ field, path, readOnly }) => {
  const { label, localized, required, admin } = field
  const description = admin?.description
  const config = (admin?.custom ?? {}) as {
    searchTypes?: string
    /** Also fill the sibling address fields from the result; off for id-only use. */
    populateAddress?: boolean
    /** Also fill the sibling `label` field with the place picked. */
    populateLabel?: boolean
    /**
     * Write a picked country's ISO code to the sibling `slug`, over any value there,
     * so a new country's address reads like every other's (`/gb`).
     */
    populateCountrySlug?: boolean
    /** Write a picked country's or state's ISO code to `isoCode`, over any value there. */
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

  // Scope the Mapbox `types` filter to a sibling field's value (Regions narrow
  // by `level`), read reactively so the search re-scopes as that field changes.
  // Falls back to `searchTypes`, then to a street number and its street — nothing
  // coarser, since `populateAddress` reads the feature into the sibling `street`.
  const scopePath = config.searchTypesField ? toSiblingPath(path, config.searchTypesField) : path
  const { value: scopeValue } = useField<string>({ path: scopePath })
  const searchTypes =
    (config.searchTypesField ? config.searchTypesByValue?.[scopeValue ?? ''] : undefined) ??
    config.searchTypes ??
    'address,street'

  // Whether "Enter manually" is offered, resolved like `searchTypes`: a
  // per-scope override (Regions disallow it at `country` level) wins, then the
  // static `allowManual`, then off. `admin.custom` is serialized to the client,
  // so each of these mappings is data, never a condition function.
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
    // Regions: adopt the selected place's name as the label (only if not already filled).
    if (config.populateLabel) {
      setSibling('label', picked.name)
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
        {/* Selected: the stored id (or the `manual` sentinel) as a single pill
            inside an input-styled control — the chip ReactSelect renders, so it
            matches the admin. No menu here, so the chevron and clear-all go; the
            pill's own ✕ resets the value, which re-reveals the search box. */}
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
