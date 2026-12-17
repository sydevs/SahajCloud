'use client'

import { CodeEditor, CopyToClipboard } from '@payloadcms/ui'
import React, { useState } from 'react'

import styles from './CopyBlock.module.css'

/** A value with a Copy button beside it. */
export interface Snippet {
  label: string
  value: string
  /** `text` is a single value, like a key or a tag name. The rest name the code's language. */
  kind: 'html' | 'javascript' | 'kotlin' | 'swift' | 'text' | 'xml'
}

/** Languages a whole file is written in, rather than a few lines to add to one. */
const FILE_KINDS: Snippet['kind'][] = ['javascript', 'kotlin', 'swift']

/** Past this, a whole file scrolls inside its box rather than pushing the content off the page. */
const FILE_MAX_HEIGHT = 384

/**
 * One value someone has to get into another system, with a Copy button.
 *
 * ⚠ **Read-only, never an editable field.** The router code has to agree with
 * the endpoint and the key is the key, so a field that accepts typing invites a
 * correction that breaks the install with no error anywhere. `CopyToClipboard`
 * is Payload's own, so it reads as the Reveal button beside an API key does.
 */
export function CopyBlock({ snippet }: { snippet: Snippet }): React.ReactElement {
  // ⚠ **Sized from the editor's own content height.** `CodeEditor` counts lines
  // at 18px but wraps them too, so a two-line snippet with a long `<script>` tag
  // wraps to four and scrolls inside a two-line box. Monaco reports the wrapped
  // height, and every change of it — a narrower window re-wraps — is fed back.
  const [fit, setFit] = useState<{ height: number; at: number } | null>(null)
  if (snippet.kind === 'text') {
    return (
      // Named on the group: a `<code>` element's role takes no accessible name.
      <div aria-label={snippet.label} className={styles.value} role="group">
        <code className={styles.code}>{snippet.value}</code>
        <CopyToClipboard value={snippet.value} />
      </div>
    )
  }
  // ⚠ **That measured height reaches only CodeEditor's outer wrapper.** Payload's
  // `.code-editor` container inside it keeps its content height, so the stylesheet
  // makes it fill the wrapper — without that rule the box grows and the editor in
  // it does not.
  return (
    <div className={styles.block}>
      <div className={styles.header}>
        <span className="field-label">{snippet.label}</span>
        <CopyToClipboard value={snippet.value} />
      </div>
      <CodeEditor
        language={snippet.kind}
        maxHeight={FILE_KINDS.includes(snippet.kind) ? FILE_MAX_HEIGHT : undefined}
        minHeight={fit?.height}
        onMount={(editor) => {
          // +2 for the container's border, as CodeEditor's own line count adds.
          const measure = () => setFit({ height: editor.getContentHeight() + 2, at: Date.now() })
          editor.onDidContentSizeChange(measure)
          measure()
        }}
        readOnly
        // Starts at 0, not undefined: the editor applies a new height only
        // when this grows past the value it mounted with.
        recalculatedHeightAt={fit?.at ?? 0}
        value={snippet.value}
      />
    </div>
  )
}
