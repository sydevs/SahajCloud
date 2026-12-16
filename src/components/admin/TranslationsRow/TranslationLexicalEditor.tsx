'use client'

import { LexicalComposer } from '@lexical/react/LexicalComposer'
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import { ContentEditable } from '@lexical/react/LexicalContentEditable'
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary'
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin'
import { OnChangePlugin } from '@lexical/react/LexicalOnChangePlugin'
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin'
import { $createLinkNode, $isLinkNode, LinkNode } from '@payloadcms/richtext-lexical/client'
import { Button, LinkIcon, TextInput } from '@payloadcms/ui'
import {
  $createTextNode,
  $getNearestNodeFromDOMNode,
  $getNodeByKey,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_EDITOR,
  createCommand,
  type EditorState,
  FORMAT_TEXT_COMMAND,
  HISTORY_MERGE_TAG,
  type LexicalNode,
  type NodeKey,
  type SerializedEditorState,
  type TextFormatType,
} from 'lexical'
import React, { useCallback, useEffect, useRef, useState } from 'react'

import { clientLogger } from '@/lib/logger/clientLogger'

/**
 * A minimal controlled Lexical editor for a richText translation key, with
 * `basicRichTextEditor`'s Bold, Italic and Link. Payload's own Lexical pipeline
 * needs a server-built `editorConfig`, which a client-only field cannot reach.
 * Links are stored in Payload's shape, `fields: { linkType: 'custom', url,
 * newTab }`; `LinkNode` comes from the package's client entry, which keeps its
 * server-only dependencies out.
 */

export type TranslationLexicalValue = SerializedEditorState | null | undefined

export interface TranslationLexicalEditorProps {
  /** The field's form path; the link panel's input is named under it. */
  path: string
  value: TranslationLexicalValue
  onChange: (next: SerializedEditorState) => void
  readOnly?: boolean
  ariaLabel?: string
  /** Shows code's text rather than the editor's own, drawn apart (styles.css). */
  machine?: boolean
  onBlur?: React.FocusEventHandler<HTMLDivElement>
}

const emptyEditorState =
  '{"root":{"children":[{"children":[],"direction":null,"format":"","indent":0,"type":"paragraph","version":1}],"direction":null,"format":"","indent":0,"type":"root","version":1}}'

const onError = (e: Error) => {
  clientLogger.error('[TranslationLexicalEditor]', e)
}

export const TranslationLexicalEditor: React.FC<TranslationLexicalEditorProps> = ({
  path,
  value,
  onChange,
  readOnly,
  ariaLabel,
  machine,
  onBlur,
}) => {
  const initialEditorState = value ? JSON.stringify(value) : emptyEditorState

  return (
    <LexicalComposer
      initialConfig={{
        namespace: 'TranslationLexicalEditor',
        nodes: [LinkNode],
        onError,
        editorState: initialEditorState,
        editable: !readOnly,
      }}
    >
      <Toolbar path={path} readOnly={readOnly} />
      <div className="translations-row__lexical-shell" data-machine={machine || undefined}>
        <RichTextPlugin
          contentEditable={
            <ContentEditable
              className="translations-row__lexical-content"
              aria-label={ariaLabel}
              onBlur={onBlur}
            />
          }
          placeholder={
            <div className="translations-row__lexical-placeholder">Enter translation...</div>
          }
          ErrorBoundary={LexicalErrorBoundary}
        />
      </div>
      <HistoryPlugin />
      <LinkClickPlugin />
      <OnChangePlugin
        ignoreSelectionChange
        onChange={(editorState: EditorState) => onChange(editorState.toJSON())}
      />
      <EditorSync value={value} readOnly={!!readOnly} />
    </LexicalComposer>
  )
}

/**
 * Pushes a value set from outside (a locale switch, the fill arriving or coming
 * back) into the editor, and follows `readOnly`. The push is tagged as a history
 * merge, which `OnChangePlugin` skips, so `onChange` reports only the editor's
 * own edits.
 */
const EditorSync: React.FC<{ value: TranslationLexicalValue; readOnly: boolean }> = ({
  value,
  readOnly,
}) => {
  const [editor] = useLexicalComposerContext()

  useEffect(() => {
    if (!value) return
    const incoming = JSON.stringify(value)
    const current = JSON.stringify(editor.getEditorState().toJSON())
    if (incoming === current) return
    try {
      const parsed = editor.parseEditorState(incoming)
      editor.setEditorState(parsed, { tag: HISTORY_MERGE_TAG })
    } catch (e) {
      onError(e as Error)
    }
  }, [editor, value])

  useEffect(() => editor.setEditable(!readOnly), [editor, readOnly])

  return null
}

/** Opens the toolbar's link panel on the link with this key. */
const EDIT_LINK_COMMAND = createCommand<NodeKey>('EDIT_LINK_COMMAND')

/** The link a node sits in, or the node itself when it is one. */
function $linkOf(node: LexicalNode | null | undefined): LinkNode | null {
  for (let n = node ?? null; n; n = n.getParent()) if ($isLinkNode(n)) return n
  return null
}

/** Replaces a link with its text. */
function $unlink(link: LinkNode): void {
  link.getChildren().forEach((child) => link.insertBefore(child))
  link.remove()
}

/**
 * A click on a link opens it for editing instead of following it. Payload's
 * leave-without-saving guard listens on `document` in the capture phase and
 * treats any `<a>` as leaving the page, so this listens on `window`, which
 * the event reaches first.
 */
const LinkClickPlugin: React.FC = () => {
  const [editor] = useLexicalComposerContext()
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const root = editor.getRootElement()
      const anchor = event.target instanceof Element ? event.target.closest('a') : null
      if (!root || !anchor || !root.contains(anchor)) return
      event.preventDefault()
      event.stopPropagation()
      if (!editor.isEditable()) return
      const key = editor.read(() => $linkOf($getNearestNodeFromDOMNode(anchor))?.getKey())
      if (key) editor.dispatchCommand(EDIT_LINK_COMMAND, key)
    }
    window.addEventListener('click', onClick, true)
    return () => window.removeEventListener('click', onClick, true)
  }, [editor])
  return null
}

/** A toolbar press that leaves focus, and so the selection, in the editor. */
const keepSelection = (event: React.MouseEvent) => event.preventDefault()

/** The link panel: editing the link with this key, or making one from the selection. */
interface LinkPanel {
  key: NodeKey | null
  url: string
}

const FORMATS: { format: TextFormatType; label: string; glyph: React.ReactNode }[] = [
  { format: 'bold', label: 'Bold', glyph: <strong>B</strong> },
  { format: 'italic', label: 'Italic', glyph: <em>I</em> },
]

const Toolbar: React.FC<{ path: string; readOnly?: boolean }> = ({ path, readOnly }) => {
  const [editor] = useLexicalComposerContext()
  const [active, setActive] = useState<{ formats: TextFormatType[]; linkKey: NodeKey | null }>({
    formats: [],
    linkKey: null,
  })
  const [panel, setPanel] = useState<LinkPanel | null>(null)
  const urlInputRef = useRef<HTMLInputElement>(null)
  const { linkKey } = active

  useEffect(
    () =>
      editor.registerUpdateListener(({ editorState }) =>
        editorState.read(() => {
          const selection = $getSelection()
          setActive(
            $isRangeSelection(selection)
              ? {
                  formats: FORMATS.map((f) => f.format).filter((f) => selection.hasFormat(f)),
                  linkKey: $linkOf(selection.getNodes()[0])?.getKey() ?? null,
                }
              : { formats: [], linkKey: null },
          )
        }),
      ),
    [editor],
  )

  const openLink = useCallback(
    (key: NodeKey | null) => {
      const url = key
        ? editor.read(() => {
            const node = $getNodeByKey(key)
            return $isLinkNode(node) ? (node.getFields().url ?? '') : ''
          })
        : ''
      setPanel({ key, url })
      setTimeout(() => urlInputRef.current?.focus(), 0)
    },
    [editor],
  )

  useEffect(
    () =>
      editor.registerCommand(
        EDIT_LINK_COMMAND,
        (key) => {
          openLink(key)
          return true
        },
        COMMAND_PRIORITY_EDITOR,
      ),
    [editor, openLink],
  )

  /** Sets `url` on the panel's link, or makes one from the selection; an empty `url` removes the link. */
  const commitLink = (url: string) => {
    const key = panel?.key
    editor.update(() => {
      if (key) {
        const node = $getNodeByKey(key)
        if (!$isLinkNode(node)) return
        if (url) node.setFields({ ...node.getFields(), url })
        else $unlink(node)
        return
      }
      const selection = $getSelection()
      if (!url || !$isRangeSelection(selection)) return
      const link = $createLinkNode({ fields: { linkType: 'custom', url, newTab: false } })
      link.append($createTextNode(selection.getTextContent()))
      selection.insertNodes([link])
    })
    setPanel(null)
  }

  const applyLink = () => commitLink(panel?.url.trim() ?? '')
  const removeLink = () => commitLink('')

  const cancelLink = () => setPanel(null)

  return (
    <>
      <div className="translations-row__lexical-toolbar">
        {FORMATS.map(({ format, label, glyph }) => {
          const on = active.formats.includes(format)
          return (
            <Button
              key={format}
              buttonStyle={on ? 'subtle' : 'tab'}
              size="small"
              margin={false}
              disabled={readOnly}
              onMouseDown={keepSelection}
              onClick={() => editor.dispatchCommand(FORMAT_TEXT_COMMAND, format)}
              aria-label={label}
              extraButtonProps={{ 'aria-pressed': on }}
            >
              {glyph}
            </Button>
          )
        })}
        <Button
          buttonStyle={linkKey ? 'subtle' : 'tab'}
          size="small"
          margin={false}
          disabled={readOnly}
          icon={<LinkIcon />}
          iconPosition="left"
          onMouseDown={keepSelection}
          onClick={() => openLink(linkKey)}
          aria-label={linkKey ? 'Edit link' : 'Insert link'}
          extraButtonProps={{ 'aria-pressed': linkKey !== null }}
        >
          Link
        </Button>
      </div>
      {panel && !readOnly && (
        <div className="translations-row__lexical-link-input">
          <TextInput
            path={`${path}.link`}
            label="Link URL"
            inputRef={urlInputRef as React.RefObject<HTMLInputElement>}
            value={panel.url}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              setPanel({ ...panel, url: e.target.value })
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                applyLink()
              } else if (e.key === 'Escape') {
                cancelLink()
              }
            }}
            placeholder="https://..."
            style={{ flex: 1 }}
          />
          <Button buttonStyle="primary" size="medium" margin={false} onClick={applyLink}>
            Apply
          </Button>
          {panel.key && (
            <Button buttonStyle="secondary" size="medium" margin={false} onClick={removeLink}>
              Remove link
            </Button>
          )}
          <Button buttonStyle="secondary" size="medium" margin={false} onClick={cancelLink}>
            Cancel
          </Button>
        </div>
      )}
    </>
  )
}
