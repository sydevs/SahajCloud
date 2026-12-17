'use client'

import type { UIFieldClientComponent } from 'payload'

import { Banner, Button, useField, useLivePreviewContext } from '@payloadcms/ui'
import React, { useEffect, useState } from 'react'

import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import { BRAND_COLOR_LABELS, type BrandColorColumn, isBrandColor } from '@/lib/clients/appearance'

import {
  isFromPreviewFrame,
  PALETTE_REPORT_MESSAGE,
  readSwatch,
  type Swatch,
} from './paletteReport'

import './AtlasPreview.scss'

const COLUMNS = Object.keys(BRAND_COLOR_LABELS) as BrandColorColumn[]

/**
 * What the atlas preview reports it rendered for the three colours, shown once
 * it adjusted any of them: each colour's light and dark swatch, why it moved,
 * and one action that takes every suggestion. Under it, the way back to the
 * defaults while any colour is the client's own.
 */
const AdjustedColors: UIFieldClientComponent = ({ field }) => {
  const report = useLatestPaletteReport()
  const fields = {
    color1: useField<null | string>({ path: 'color1' }),
    color2: useField<null | string>({ path: 'color2' }),
    color3: useField<null | string>({ path: 'color3' }),
  }

  const read = COLUMNS.map((column) => {
    const swatch = readSwatch(report, column, fields[column].value)

    return swatch ? { column, ...swatch } : null
  })
  // All three or none: a missing row would read as a colour visitors do not see.
  // ⚠ Between a pick and the atlas's report on it, the last report stays up:
  // hiding the banner for that round trip made it flicker on every pick.
  const swatches = read.every((swatch) => swatch !== null) ? read : null

  const shifted = swatches?.some((swatch) => swatch.adjusted) ? swatches : null
  const custom = COLUMNS.some((column) => isBrandColor(fields[column].value))
  if (!shifted && !custom) return null

  return (
    <div className="field-type" style={mergeFieldStyles(field.admin)}>
      {shifted ? (
        <ShiftedColors
          onAccept={(column, color) => fields[column].setValue(color)}
          swatches={shifted}
        />
      ) : null}
      {custom ? (
        <Button
          buttonStyle="none"
          className="atlas-preview__reset"
          margin={false}
          // Cleared, not set to the defaults: an unset colour follows a later change to them.
          onClick={() => COLUMNS.forEach((column) => fields[column].setValue(null))}
        >
          Reset colors
        </Button>
      ) : null}
    </div>
  )
}

type ReportedSwatch = Swatch & { column: BrandColorColumn }

/** Each colour as the atlas shows it, and one action that takes every suggestion. */
function ShiftedColors({
  onAccept,
  swatches,
}: {
  onAccept: (column: BrandColorColumn, color: null | string) => void
  swatches: ReportedSwatch[]
}) {
  const suggestions = swatches.filter((swatch) => swatch.suggested)

  return (
    <Banner className="atlas-preview__banner" type="info">
      <strong>Colors are being adjusted for visibility</strong>
      <table className="atlas-preview__table">
        <tbody>
          {swatches.map((item) => (
            <tr key={item.column}>
              <td>
                <SwatchTile adjusted={item.lightAdjusted} color={item.light} mode="light" />
              </td>
              <td>
                <SwatchTile adjusted={item.darkAdjusted} color={item.dark} mode="dark" />
              </td>
              <td>
                <strong>{BRAND_COLOR_LABELS[item.column]}</strong> —{' '}
                {item.adjusted ? reasonText(item) : 'This color is safe to use.'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {suggestions.length > 0 ? (
        <div className="atlas-preview__banner-actions">
          <Button
            buttonStyle="secondary"
            margin={false}
            // ⚠ Never disabled while a report is pending: toggling it flickered on every
            // pick. A press in that window applies nothing rather than a suggestion
            // for a colour the field no longer holds.
            onClick={() => {
              if (swatches.every((item) => item.current)) {
                suggestions.forEach((item) => onAccept(item.column, item.suggested))
              }
            }}
            size="small"
          >
            Use adjusted colors
          </Button>
        </div>
      ) : null}
    </Banner>
  )
}

/**
 * The preview's latest palette report, or `null` before one arrives.
 *
 * ⚠ **The sender is checked as each message arrives**, against the preview
 * iframe as it is then, so a panel that opens after this field, reloads or is
 * repointed needs no re-subscribe. Any other message the atlas sends leaves the
 * report in place.
 */
function useLatestPaletteReport(): unknown {
  const { iframeRef } = useLivePreviewContext()
  const [report, setReport] = useState<unknown>(null)

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isFromPreviewFrame(event, iframeRef?.current)) return
      if ((event.data as { type?: unknown } | null)?.type !== PALETTE_REPORT_MESSAGE) return

      setReport(event.data)
    }

    window.addEventListener('message', onMessage)

    return () => window.removeEventListener('message', onMessage)
  }, [iframeRef])

  return report
}

const reasonText = ({ reasons }: Swatch) =>
  reasons.length > 0 ? `${reasons.join('; ')}.` : 'adjusted by the atlas.'

function SwatchTile({
  adjusted,
  color,
  mode,
}: {
  adjusted: boolean
  color: string
  mode: 'dark' | 'light'
}) {
  return (
    <span className="atlas-preview__swatch" style={{ backgroundColor: color }} title={color}>
      <span aria-hidden className={`atlas-preview__mark atlas-preview__mark--${mode}`}>
        {adjusted ? '!' : '✓'}
      </span>
    </span>
  )
}

export default AdjustedColors
