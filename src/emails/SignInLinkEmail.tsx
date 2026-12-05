import { Link, Text } from 'react-email'

import type { ProjectSlug } from '@/payload-types'
import { getEmailBrand } from '@/plugins/email'

import { BrandButton, brandLinkColor, EmailLayout, styles } from './EmailLayout'

interface SignInLinkEmailProps {
  /** Recipient display name (falls back to email upstream). */
  name: string
  /** Absolute sign-in URL, carrying the signed token. */
  signInUrl: string
  /** How long the link stays valid, already rendered ("15 minutes"). */
  validFor: string
  /** Project to brand the email for. Defaults to `wemeditate-web`. */
  project?: ProjectSlug
}

/** What a manager of each project does in SahajCloud, in the opening line's words. */
const PURPOSE: Record<ProjectSlug, string> = {
  'sahaj-atlas': 'update your Sahaja Yoga classes',
  'wemeditate-web': 'update the We Meditate website',
  'wemeditate-app': 'update the We Meditate app',
}

/** The emailed sign-in link that trades an address for an admin session. */
export function SignInLinkEmail({
  name,
  signInUrl,
  validFor,
  project = 'wemeditate-web',
}: SignInLinkEmailProps) {
  const brand = getEmailBrand(project)

  return (
    <EmailLayout
      brand={brand}
      heading="Sign in to SahajCloud"
      previewText={`Your link to sign in to SahajCloud. It works for ${validFor}.`}
      footer={
        <>
          If you didn&apos;t ask for this link, you can ignore this email. It only works from this
          inbox.
        </>
      }
    >
      <Text style={styles.paragraph}>
        Hello <strong>{name}</strong>,
      </Text>
      <Text style={styles.paragraph}>
        Here&apos;s your link to sign in to SahajCloud, where you {PURPOSE[project]}. It works for{' '}
        {validFor}.
      </Text>
      <BrandButton href={signInUrl} brand={brand}>
        Sign in
      </BrandButton>
      <Text style={styles.hint}>
        If the button doesn&apos;t work, copy and paste this link into your browser:
        <br />
        <Link href={signInUrl} style={{ ...styles.link, color: brandLinkColor(brand.colors) }}>
          {signInUrl}
        </Link>
      </Text>
    </EmailLayout>
  )
}
