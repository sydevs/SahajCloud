import { Section, Text } from 'react-email'

import type { EmailBrand } from '@/plugins/email'

import { BrandButtonRow, DetailRow, EmailLayout, SectionHeading, styles } from './EmailLayout'

/** One centre the report names, by its SYCenters id. */
interface SyncedCentreLine {
  id: number
  name: string
  reason?: string
}

interface SyCentersSyncEmailProps {
  brand: EmailBrand
  dryRun: boolean
  created: number
  updated: number
  restored: number
  trashed: number
  unchanged: number
  adopted: number
  deletedByHand: number
  managedState: number
  /** States this run created (or would), by name. */
  newStates: string[]
  newCities: number
  failed: SyncedCentreLine[]
  noLocation: SyncedCentreLine[]
  classesUrl: string
}

const classes = (count: number) => `${count} ${count === 1 ? 'class' : 'classes'}`
const centres = (count: number) => `${count} ${count === 1 ? 'centre' : 'centres'}`

/** The monthly SYCenters sync's outcome, for the support inbox: counts, then every centre needing a person. */
export function SyCentersSyncEmail(props: SyCentersSyncEmailProps) {
  const { brand, dryRun, failed, noLocation, newStates, newCities } = props
  const label = (done: string, todo: string) => (dryRun ? todo : done)
  return (
    <EmailLayout
      brand={brand}
      heading={dryRun ? 'SYCenters sync: dry run' : 'SYCenters sync finished'}
      previewText={`${classes(props.created)} ${dryRun ? 'would be ' : ''}added, ${props.updated} updated, ${props.trashed} removed`}
      footer={
        <>
          You’re receiving this because this address is the support contact for {brand.productName}.
        </>
      }
    >
      <Text style={styles.paragraph}>
        {dryRun
          ? 'A dry run read SYCenters and wrote nothing. These are the changes a real run would make to India’s classes.'
          : 'This month’s SYCenters sync has updated India’s classes. Imported classes are unverified, with no manager, until someone adopts them.'}
      </Text>

      <Section>
        <DetailRow label={label('Added', 'To add')}>{classes(props.created)}</DetailRow>
        <DetailRow label={label('Updated', 'To update')}>{classes(props.updated)}</DetailRow>
        {props.restored ? (
          <DetailRow label={label('Back on the map', 'To bring back')}>
            {classes(props.restored)}
          </DetailRow>
        ) : null}
        <DetailRow label={label('Removed', 'To remove')}>{classes(props.trashed)}</DetailRow>
        <DetailRow label="Unchanged">{classes(props.unchanged)}</DetailRow>
        <DetailRow label="Adopted, left alone">{classes(props.adopted)}</DetailRow>
        {props.deletedByHand ? (
          <DetailRow label="Deleted by hand, left in the trash">
            {classes(props.deletedByHand)}
          </DetailRow>
        ) : null}
        <DetailRow label="In a state with a manager">{centres(props.managedState)}</DetailRow>
        {newStates.length ? (
          <DetailRow label={label('New states', 'States to create')}>
            {newStates.join(', ')}
          </DetailRow>
        ) : null}
        {newCities ? (
          <DetailRow label={label('New cities', 'Cities to create')}>
            {`${newCities} ${newCities === 1 ? 'city' : 'cities'}`}
          </DetailRow>
        ) : null}
      </Section>

      {noLocation.length ? (
        <>
          <SectionHeading>No location on SYCenters</SectionHeading>
          <Text style={styles.paragraph}>
            {`${centres(noLocation.length)} with no pin, skipped until SYCenters adds one:`}
          </Text>
          <CentreLines lines={noLocation} />
        </>
      ) : null}

      {failed.length ? (
        <>
          <SectionHeading>Could not be imported</SectionHeading>
          <CentreLines lines={failed} />
        </>
      ) : null}

      <BrandButtonRow
        brand={brand}
        buttons={[{ href: props.classesUrl, label: 'View synced classes' }]}
      />
    </EmailLayout>
  )
}

function CentreLines({ lines }: { lines: SyncedCentreLine[] }) {
  return (
    <Section>
      {lines.map(({ id, name, reason }) => (
        <DetailRow key={id} label={`#${id}`}>
          {reason ? `${name} — ${reason}` : name}
        </DetailRow>
      ))}
    </Section>
  )
}
