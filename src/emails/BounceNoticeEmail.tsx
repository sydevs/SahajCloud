import { Link, Text } from 'react-email'

import type { ProjectSlug } from '@/payload-types'
import { getEmailBrand } from '@/plugins/email'

import { ActionList, brandLinkColor, type EmailAction, EmailLayout, styles } from './EmailLayout'

/** Something the undelivered email named, which the reader can open. */
export interface BouncedItem {
  kind: 'class' | 'page' | 'region' | 'website'
  title: string
  url: string
}

/** Why this reader is the one told. */
export type BounceNoticeReason =
  { kind: 'assigner' } | { kind: 'region'; regionName: string } | { kind: 'support' }

export interface BounceNoticeEmailProps {
  /** Recipient display name. */
  name: string
  project: ProjectSlug
  bounced: {
    email: string
    name: string
    /** Their account in SahajCloud, for a reader who can correct the address. */
    url: null | string
  }
  items: BouncedItem[]
  /** The email also named a role. */
  access: boolean
  reason: BounceNoticeReason
  /** Where a reply reaches someone who can correct the address. */
  supportEmail: string
}

const ITEM_NOTES: Record<BouncedItem['kind'], string> = {
  class: 'class',
  page: 'page on We Meditate',
  region: 'region',
  website: 'website',
}

/** "An email to Maria Rossi bounced". */
export const bounceNoticeSubject = ({ bounced }: Pick<BounceNoticeEmailProps, 'bounced'>) =>
  `An email to ${bounced.name} bounced`

/**
 * Tells someone who can fix it that a responsibility email could not be
 * delivered: the nearest region manager for Atlas work, the assigner for We
 * Meditate work, or support when there is nobody nearer.
 */
export function BounceNoticeEmail({
  access,
  bounced,
  items,
  name,
  project,
  reason,
  supportEmail,
}: BounceNoticeEmailProps) {
  const brand = getEmailBrand(project)
  const hasClass = items.some((item) => item.kind === 'class')
  const actions: EmailAction[] = items.map((item) => ({
    href: item.url,
    icon: item.kind === 'class' ? 'square-pen' : 'log-in',
    label: `Open ${item.title}`,
    note: `(${ITEM_NOTES[item.kind]})`,
  }))
  if (bounced.url) {
    actions.push({ href: bounced.url, icon: 'users', label: `Open ${bounced.name}’s account` })
  }

  return (
    <EmailLayout
      brand={brand}
      heading={bounceNoticeSubject({ bounced })}
      previewText={`We couldn’t reach ${bounced.name} at ${bounced.email}.`}
      footer={<Text style={styles.footer}>{footerFor(reason, bounced.name)}</Text>}
    >
      <Text style={styles.paragraph}>Hi {name},</Text>
      <Text style={styles.paragraph}>
        We emailed <strong>{bounced.name}</strong> at <strong>{bounced.email}</strong> to tell them
        what they now look after, and the email couldn’t be delivered. The address may have a typo,
        or may no longer be in use.
      </Text>
      <Text style={styles.paragraph}>
        {items.length === 0
          ? 'It was about their access to SahajCloud.'
          : access
            ? 'It was about these, and their access to SahajCloud:'
            : 'It was about:'}
      </Text>
      <ActionList actions={actions} brand={brand} project={project} />
      <Text style={styles.paragraph}>
        If you know their right address, reply to this email and we’ll correct it.
        {hasClass ? ' Or choose another contact person for the class.' : ''}
      </Text>
      <Text style={styles.hint}>
        Replies go to{' '}
        <Link href={`mailto:${supportEmail}`} style={{ color: brandLinkColor(brand.colors) }}>
          {supportEmail}
        </Link>
        .
      </Text>
    </EmailLayout>
  )
}

function footerFor(reason: BounceNoticeReason, bouncedName: string): string {
  switch (reason.kind) {
    case 'region':
      return `You’re getting this because you’re the region manager for ${reason.regionName}, the nearest one to this work.`
    case 'assigner':
      return `You’re getting this because you gave ${bouncedName} this work in SahajCloud.`
    case 'support':
      return 'Sent to support, because nobody nearer could be told.'
  }
}
