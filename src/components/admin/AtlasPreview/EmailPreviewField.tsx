'use client'

import type { UIFieldClientComponent } from 'payload'

import { Collapsible, useDocumentInfo, useFormFields } from '@payloadcms/ui'
import React, { useEffect, useState } from 'react'

import './AtlasPreview.scss'

import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import { sendJson } from '@/components/admin/helpers/payloadApi'
import { isRecord } from '@/lib/utilities/isRecord'

/** How long typing must pause before the sample is re-rendered. */
const SETTLE_MS = 500

/**
 * A rendered sample registration email, under the colours.
 *
 * The branding reaches exactly one thing a visitor receives, and until now a
 * manager could only find out by registering for one of their own classes. It
 * renders through the real template, server-side, so what it shows is what a
 * send produces.
 */
export const EmailPreviewField: UIFieldClientComponent = ({ field }) => {
  const { id } = useDocumentInfo()
  // Only what the template draws.
  const values = useFormFields(([fields]) => ({
    color1: fields['color1']?.value,
    color2: fields['color2']?.value,
    logo: fields['logo']?.value,
    name: fields['title']?.value,
  }))
  const [html, setHtml] = useState<null | string>(null)
  // The collapsible starts closed, and a render is a full server-side template
  // render, so an ungated effect spends one on every Atlas-tab visit for a
  // sample nobody opened.
  const [open, setOpen] = useState(false)
  const body = JSON.stringify(values)

  useEffect(() => {
    if (id == null || !open) return

    // One render per pause in typing, not per keystroke: each is a full
    // server-side template render. The abort is what keeps an older render from
    // landing after a newer one and showing colours nobody is looking at.
    //
    // ⚠ Not `useDebouncedEffect`: it discards the effect's return value, so
    // there is nowhere to hang the abort, and a stale render wins the race.
    const abort = new AbortController()
    const timer = setTimeout(async () => {
      const {
        body: answer,
        ok,
        status,
      } = await sendJson(`/api/clients/${id}/email-preview`, {
        // ⚠ Parsed back from the dependency rather than read off `values`,
        // which is a fresh object on every render and would re-run this effect
        // on each one. The serialized form is what can be compared.
        body: JSON.parse(body) as unknown,
        signal: abort.signal,
      })
      // An abort answers `status: 0`, as a network failure does, and both leave
      // the last rendering on screen rather than an empty frame.
      if (status === 0) return
      // ⚠ A 200 whose body did not parse answers `null`, so the rendering is
      // read off the answer rather than asserted: a proxy's HTML error page
      // would otherwise throw out of this timer with nobody catching it.
      const html = isRecord(answer) && typeof answer.html === 'string' ? answer.html : null
      setHtml(ok ? html : null)
    }, SETTLE_MS)

    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [body, id, open])

  if (id == null) return null

  return (
    <div className="field-type email-preview-field" style={mergeFieldStyles(field.admin)}>
      <Collapsible
        header="Preview registration email"
        initCollapsed
        onToggle={(collapsed) => setOpen(!collapsed)}
      >
        {html ? (
          // `sandbox` with nothing enabled: the markup is our own template, but it
          // carries a service's logo and title, and a preview has no reason to run
          // anything or reach anywhere.
          <iframe
            className="email-preview-field__frame"
            sandbox=""
            srcDoc={html}
            title="Preview registration email"
          />
        ) : (
          <p className="field-description email-preview-field__pending">Rendering a sample…</p>
        )}
      </Collapsible>
    </div>
  )
}

export default EmailPreviewField
