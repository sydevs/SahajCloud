import { Link, Text } from 'react-email'

import type { ProjectSlug } from '@/payload-types'
import { getEmailBrand } from '@/plugins/email'

import { ActionList, type EmailAction, EmailLayout, styles } from './EmailLayout'

/** Something the undelivered email named, which the reader can open. */
export interface BouncedItem {
  collection: 'clients' | 'events' | 'pages' | 'regions'
  title: string
  url: string
}

/** What the reader calls each one. */
const ITEM_NOUNS: Record<BouncedItem['collection'], string> = {
  clients: 'website or app',
  events: 'class',
  pages: 'page on We Meditate',
  regions: 'region',
}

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
  /** What they look after; empty when they hold access alone. */
  items: BouncedItem[]
  /** The region that makes this reader the nearest one, or `null` for support. */
  region: null | string
  /** Where a reply reaches someone who can correct the address. */
  supportEmail: string
}

/** "An email to Maria Rossi bounced". */
export const bounceNoticeSubject = ({ bounced }: Pick<BounceNoticeEmailProps, 'bounced'>) =>
  `An email to ${bounced.name} bounced`

/**
 * Tells someone who can fix it that an email to a manager could not be
 * delivered: the nearest region manager for Atlas work, or support when there
 * is nobody nearer.
 */
export function BounceNoticeEmail({
  bounced,
  items,
  name,
  project,
  region,
  supportEmail,
}: BounceNoticeEmailProps) {
  const brand = getEmailBrand(project)
  const hasClass = items.some((item) => item.collection === 'events')
  const actions: EmailAction[] = items.map((item) => ({
    href: item.url,
    icon: item.collection === 'events' ? 'square-pen' : 'log-in',
    label: `Open ${item.title}`,
    note: `(${ITEM_NOUNS[item.collection]})`,
  }))
  if (bounced.url) {
    actions.push({ href: bounced.url, icon: 'users', label: `Open ${bounced.name}’s account` })
  }

  return (
    <EmailLayout
      brand={brand}
      heading={bounceNoticeSubject({ bounced })}
      previewText={`We couldn’t reach ${bounced.name} at ${bounced.email}.`}
      footer={
        region
          ? `You’re getting this because you’re the region manager for ${region}, the nearest one to this work.`
          : 'Sent to support, because nobody nearer could be told.'
      }
    >
      <Text style={styles.paragraph}>Hi {name},</Text>
      <Text style={styles.paragraph}>
        An email to <strong>{bounced.name}</strong> at <strong>{bounced.email}</strong> couldn’t be
        delivered. The address may have a typo, or may no longer be in use.
      </Text>
      <Text style={styles.paragraph}>
        {items.length === 0
          ? 'They have access to SahajCloud, but look after nothing in it yet.'
          : 'Until it is fixed, we can’t reach them about:'}
      </Text>
      <ActionList actions={actions} brand={brand} />
      <Text style={styles.paragraph}>
        If you know their right address, reply to this email and we’ll correct it.
        {hasClass ? ' Or choose another contact person for the class.' : ''}
      </Text>
      <Text style={styles.hint}>
        Replies go to{' '}
        <Link href={`mailto:${supportEmail}`} style={{ color: brand.linkColor }}>
          {supportEmail}
        </Link>
        .
      </Text>
    </EmailLayout>
  )
}
