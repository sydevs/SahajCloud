'use client'

import { LexicalComposer } from '@lexical/react/LexicalComposer'
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import { ContentEditable } from '@lexical/react/LexicalContentEditable'
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary'
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin'
import { OnChangePlugin } from '@lexical/react/LexicalOnChangePlugin'
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin'
import {
  $createLinkNode,
  $isLinkNode,
  LinkNode,
  TOGGLE_LINK_COMMAND,
} from '@payloadcms/richtext-lexical/client'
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
  type LexicalNode,
  type NodeKey,
  type SerializedEditorState,
} from 'lexical'
import React, { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Minimal controlled Lexical editor used inside TranslationsRow for richText
 * keys. Mirrors the features of `basicRichTextEditor` from `@/lib/richEditor`
 * (Bold, Italic, Link) without depending on Payload's RSC-bound Lexical
 * pipeline — that pipeline needs server-prepared `editorConfig`,
 * `clientFeatures`, etc., none of which are accessible to a client-only Field
 * replacement.
 *
 * Value is the standard Lexical SerializedEditorState shape Payload already
 * stores for richText fields. Links are stored in Payload's format:
 * `{ type: 'link', fields: { linkType: 'custom', url, newTab: false }, ... }`.
 * Importing LinkNode from @payloadcms/richtext-lexical/client avoids pulling
 * in the server-only pino/worker_threads dependencies.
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
  // eslint-disable-next-line no-console
  console.error('[TranslationLexicalEditor]', e)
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
      <PayloadLinkPlugin />
      <LinkClickPlugin />
      <OnChangePlugin
        ignoreSelectionChange
        onChange={(editorState: EditorState) => {
          onChange(editorState.toJSON())
        }}
      />
      <ExternalValueSync value={value} />
      <ReadOnlySync readOnly={!!readOnly} />
    </LexicalComposer>
  )
}

/**
 * When the field's value is updated from outside (e.g. locale switch) push
 * the new state into the editor. Skips updates that match the editor's
 * current serialized state to avoid feedback loops with OnChangePlugin.
 */
const ExternalValueSync: React.FC<{ value: TranslationLexicalValue }> = ({ value }) => {
  const [editor] = useLexicalComposerContext()

  useEffect(() => {
    if (!value) return
    const incoming = JSON.stringify(value)
    const current = JSON.stringify(editor.getEditorState().toJSON())
    if (incoming === current) return
    try {
      const parsed = editor.parseEditorState(incoming)
      editor.setEditorState(parsed)
    } catch (e) {
      onError(e as Error)
    }
  }, [editor, value])

  return null
}

const ReadOnlySync: React.FC<{ readOnly: boolean }> = ({ readOnly }) => {
  const [editor] = useLexicalComposerContext()
  useEffect(() => {
    editor.setEditable(!readOnly)
  }, [editor, readOnly])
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

/**
 * Handles Payload's TOGGLE_LINK_COMMAND so links are stored in Payload's
 * format: `fields: { linkType: 'custom', url, newTab }`.
 * $toggleLink is not exported from the client package so we implement
 * the minimal subset needed for this editor (single-selection links only).
 */
const PayloadLinkPlugin: React.FC = () => {
  const [editor] = useLexicalComposerContext()
  useEffect(() => {
    return editor.registerCommand(
      TOGGLE_LINK_COMMAND,
      (payload) => {
        const selection = $getSelection()
        if (!$isRangeSelection(selection)) return false

        if (payload === null) {
          selection.getNodes().forEach((node) => {
            const link = $linkOf(node)
            if (link?.isAttached()) $unlink(link)
          })
          return true
        }

        const fields = {
          linkType: 'custom' as const,
          url: payload.fields?.url ?? '',
          newTab: false,
        }
        const nodes = selection.getNodes()
        const firstNode = nodes[0]
        const parent = firstNode?.getParent()

        if ($isLinkNode(firstNode)) {
          firstNode.setFields(fields)
        } else if ($isLinkNode(parent)) {
          parent.setFields(fields)
        } else {
          const textContent = selection.getTextContent()
          const linkNode = $createLinkNode({ fields })
          linkNode.append($createTextNode(textContent))
          selection.insertNodes([linkNode])
        }
        return true
      },
      COMMAND_PRIORITY_EDITOR,
    )
  }, [editor])
  return null
}

/** The link panel: editing the link with this key, or making one from the selection. */
interface LinkPanel {
  key: NodeKey | null
  url: string
}

const Toolbar: React.FC<{ path: string; readOnly?: boolean }> = ({ path, readOnly }) => {
  const [editor] = useLexicalComposerContext()
  const [isBold, setIsBold] = useState(false)
  const [isItalic, setIsItalic] = useState(false)
  const [linkKey, setLinkKey] = useState<NodeKey | null>(null)
  const [panel, setPanel] = useState<LinkPanel | null>(null)
  const urlInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    return editor.registerUpdateListener(({ editorState }) => {
      editorState.read(() => {
        const selection = $getSelection()
        if (!$isRangeSelection(selection)) {
          setIsBold(false)
          setIsItalic(false)
          setLinkKey(null)
          return
        }
        setIsBold(selection.hasFormat('bold'))
        setIsItalic(selection.hasFormat('italic'))
        setLinkKey($linkOf(selection.getNodes()[0])?.getKey() ?? null)
      })
    })
  }, [editor])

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

  /** Applies the panel's URL; an emptied URL removes the link it edits. */
  const applyLink = useCallback(() => {
    if (!panel) return
    const url = panel.url.trim()
    const { key } = panel
    if (key) {
      editor.update(() => {
        const node = $getNodeByKey(key)
        if (!$isLinkNode(node)) return
        if (url) node.setFields({ ...node.getFields(), url })
        else $unlink(node)
      })
    } else if (url) {
      editor.dispatchCommand(TOGGLE_LINK_COMMAND, {
        fields: { linkType: 'custom', url, newTab: false },
        text: null,
      })
    }
    setPanel(null)
  }, [editor, panel])

  const removeLink = useCallback(() => {
    const key = panel?.key
    if (key) {
      editor.update(() => {
        const node = $getNodeByKey(key)
        if ($isLinkNode(node)) $unlink(node)
      })
    }
    setPanel(null)
  }, [editor, panel])

  const cancelLink = useCallback(() => setPanel(null), [])

  return (
    <>
      <div className="translations-row__lexical-toolbar">
        <Button
          buttonStyle={isBold ? 'subtle' : 'tab'}
          size="small"
          margin={false}
          disabled={readOnly}
          onMouseDown={(e) => {
            e.preventDefault()
            editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'bold')
          }}
          aria-label="Bold"
          extraButtonProps={{ 'aria-pressed': isBold }}
        >
          <strong>B</strong>
        </Button>
        <Button
          buttonStyle={isItalic ? 'subtle' : 'tab'}
          size="small"
          margin={false}
          disabled={readOnly}
          onMouseDown={(e) => {
            e.preventDefault()
            editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'italic')
          }}
          aria-label="Italic"
          extraButtonProps={{ 'aria-pressed': isItalic }}
        >
          <em>I</em>
        </Button>
        <Button
          buttonStyle={linkKey ? 'subtle' : 'tab'}
          size="small"
          margin={false}
          disabled={readOnly}
          icon={<LinkIcon />}
          iconPosition="left"
          onMouseDown={(e) => {
            e.preventDefault()
            openLink(linkKey)
          }}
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
