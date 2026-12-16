/**
 * @deprecated Workaround component for virtual join fields — will be removed
 * when PayloadCMS fixes the docWithFilenameExists locale bug and we can use
 * native join fields instead. See https://github.com/sydevs/SahajCloud/issues/249
 */
'use client'

import type { JSONFieldClientComponent } from 'payload'

import { FieldLabel, useField } from '@payloadcms/ui'
import Link from 'next/link'

import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import type { TagAssignments } from '@/payload-types'

import { ExternalLinkIcon } from './ExternalLinkIcon'
import { useDrawerLink } from './helpers/useDrawerLink'

const TagAssignmentField: JSONFieldClientComponent = ({ field }) => {
  const { label } = field
  const { value } = useField<TagAssignments>()
  const { Drawer, open } = useDrawerLink('user-choices')

  const tags = Array.isArray(value) ? value : []

  return (
    <div
      className="field-type json"
      style={{ ...mergeFieldStyles(field.admin), marginBottom: 'calc(var(--base) * 1.25)' }}
    >
      <FieldLabel label={label} />

      <div style={{ marginTop: 'calc(var(--base) * 0.25)' }}>
        {tags.length === 0 ? (
          <span style={{ color: 'var(--theme-elevation-400)' }}>
            None assigned —{' '}
            <Link
              href="/admin/collections/user-choices"
              target="_blank"
              style={{ color: 'var(--theme-elevation-500)', textDecoration: 'underline' }}
            >
              manage categories
            </Link>
          </span>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'calc(var(--base) * 0.3)' }}>
            {tags.map((tag) => (
              <button
                key={tag.id}
                onClick={() => open(tag.id)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  padding: 'calc(var(--base) * 0.15) calc(var(--base) * 0.5)',
                  backgroundColor: 'var(--theme-elevation-100)',
                  borderRadius: 'var(--style-radius-s)',
                  color: 'var(--theme-text)',
                  fontSize: 'var(--admin-body-size)',
                  border: 'none',
                  cursor: 'pointer',
                }}
                type="button"
              >
                {tag.title}
                <ExternalLinkIcon style={{ marginLeft: '4px', opacity: 0.5 }} />
              </button>
            ))}
          </div>
        )}
      </div>
      <Drawer />
    </div>
  )
}

export default TagAssignmentField
