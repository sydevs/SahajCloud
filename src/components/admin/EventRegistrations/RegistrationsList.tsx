'use client'

import type { RegistrationFilter, RegistrationListData, RegistrationRow } from './data'
import type { PillProps } from '@payloadcms/ui/elements/Pill'
import type { ReactNode } from 'react'

import { Button, CalendarIcon, CheckIcon, Drawer, Pill, useModal, XIcon } from '@payloadcms/ui'
import { MessageSquareText } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'

import { STATUS_LABELS } from '@/collections/UserSubmissions/statuses'
import { registrationReplyHref } from '@/lib/registrations/replyHref'

import styles from './EventRegistrations.module.css'
import { CenteredNotice } from '../CenteredNotice'
import { FilterTabs, QueryPager } from '../helpers/listControls'
import { StackedTable } from '../helpers/stackedTable'

const FILTERS: Record<RegistrationFilter, { label: string; icon: ReactNode; empty: string }> = {
  accepted: { label: 'Accepted', icon: <CheckIcon />, empty: 'No accepted registrations yet' },
  pending: {
    label: 'Pending',
    icon: <CalendarIcon />,
    empty: 'Nothing is waiting to be confirmed',
  },
  withdrawn: { label: 'Withdrawn', icon: <XIcon />, empty: 'Nobody has withdrawn' },
}

/**
 * Green once confirmed, yellow while waiting, red once it no longer counts —
 * the three filters at a glance. The detail says which of the three withdrawn
 * statuses it is, because "Failed" alone does not tell a manager the
 * registrant was never told they are registered.
 */
const STATUS: Record<
  RegistrationRow['status'],
  { pillStyle: PillProps['pillStyle']; detail: string }
> = {
  accepted: { pillStyle: 'success', detail: 'Confirmation email sent' },
  pending: { pillStyle: 'warning', detail: 'Awaiting screening and confirmation' },
  failed: { pillStyle: 'error', detail: 'Confirmation email could not be sent' },
  spam: { pillStyle: 'error', detail: 'Flagged by spam screening' },
  confirmed_spam: { pillStyle: 'error', detail: 'Confirmed as spam by an admin' },
  rejected: { pillStyle: 'error', detail: 'Declined by an admin' },
}

const LIST_ID = 'registration-list'
const DRAWER_SLUG = 'registration-details'

const nameOf = (row: RegistrationRow) => row.name || 'Name not given'
const answerCount = (n: number) => `${n} answer${n === 1 ? '' : 's'}`

function Status({ status }: { status: RegistrationRow['status'] }) {
  return (
    <div className={styles.lines}>
      <Pill pillStyle={STATUS[status].pillStyle} size="small">
        {STATUS_LABELS[status]}
      </Pill>
      <small>{STATUS[status].detail}</small>
    </div>
  )
}

/**
 * Registrations as a filtered, paged table — an event's own tab, and a home's
 * across every event the reader runs, which names each row's event once there
 * is more than one. A row's answers open in a drawer, as each runs to 2000
 * characters.
 *
 * ⚠ The name and every answer are text a visitor typed: rendered as text, and
 * only ever percent-encoded into the reply link (`data.ts`).
 */
export function RegistrationsList({
  children,
  data,
}: {
  /** Sits at the filter row's far end. */
  children?: ReactNode
  data: RegistrationListData
}) {
  const { counts, eventCount, filter, registrations } = data
  const rows = registrations.docs
  const { closeModal, openModal } = useModal()
  const [selected, setSelected] = useState<null | RegistrationRow>(null)

  // A filter with nothing under it is a tab that only ever opens an empty
  // notice, so it is left out — unless it is the one the URL already chose,
  // which must stay visible so the visitor can see where they are. Accepted
  // alone is no choice at all.
  const visibleFilters = (Object.keys(FILTERS) as RegistrationFilter[]).filter(
    (value) => counts[value] > 0 || value === filter,
  )
  const showFilters = visibleFilters.length > 1 || filter !== 'accepted'

  return (
    <>
      <FilterTabs
        active={filter}
        controls={LIST_ID}
        label="Filter registrations"
        tabs={
          showFilters
            ? visibleFilters.map((value) => ({
                count: counts[value],
                label: FILTERS[value].label,
                value,
              }))
            : []
        }
      >
        {children}
      </FilterTabs>
      <div id={LIST_ID}>
        {/* On `totalDocs`, not this page's rows: a hand-typed page past the end
            has none, and the pager that gets you back must still render. */}
        {registrations.totalDocs > 0 ? (
          <>
            <StackedTable
              rows={rows}
              columns={[
                {
                  accessor: 'registrant',
                  cells: rows.map((row) => (
                    <span key={row.id} className={styles.name}>
                      {nameOf(row)}
                    </span>
                  )),
                  heading: 'Name',
                },
                {
                  accessor: 'email',
                  cells: rows.map((row) => <span key={row.id}>{row.email}</span>),
                  heading: 'Email',
                },
                {
                  accessor: 'answers',
                  cells: rows.map((row) =>
                    row.answers.length === 0 ? (
                      <span key={row.id} className={styles.muted}>
                        No answers
                      </span>
                    ) : (
                      <button
                        key={row.id}
                        aria-label={`${answerCount(row.answers.length)} from ${nameOf(row)}`}
                        className={styles.answersLink}
                        onClick={() => {
                          setSelected(row)
                          openModal(DRAWER_SLUG)
                        }}
                        type="button"
                      >
                        <MessageSquareText aria-hidden size={16} />
                        {answerCount(row.answers.length)}
                      </button>
                    ),
                  ),
                  heading: 'Answers',
                },
                {
                  accessor: 'registered',
                  cells: rows.map((row) => (
                    <div key={row.id} className={styles.lines}>
                      {row.registeredOn}
                      {row.attending && <small>Attending {row.attending}</small>}
                    </div>
                  )),
                  heading: 'Registered on',
                },
                ...(eventCount > 1
                  ? [
                      {
                        accessor: 'event',
                        cells: rows.map((row) => (
                          <Link key={row.id} href={row.event.href} prefetch={false}>
                            {row.event.title}
                          </Link>
                        )),
                        heading: 'Event',
                      },
                    ]
                  : []),
                {
                  accessor: 'status',
                  cells: rows.map((row) => <Status key={row.id} status={row.status} />),
                  heading: 'Status',
                },
              ]}
            />
            <QueryPager docs={registrations} />
          </>
        ) : (
          <CenteredNotice icon={FILTERS[filter].icon} title={FILTERS[filter].empty} />
        )}
      </div>
      {/* Mounted whatever is selected, or it opens without its slide (docs/rules/admin-ui.md). */}
      <Drawer
        className={styles.drawer}
        Header={
          // Payload's own header markup, with the email under the name.
          <div className="drawer__header">
            <div className={styles.headerTitle}>
              <h2 className="drawer__header__title">{selected ? nameOf(selected) : ''}</h2>
              {selected?.email && <p className={styles.subheading}>{selected.email}</p>}
            </div>
            <button
              aria-label="Close"
              className="drawer__header__close"
              onClick={() => closeModal(DRAWER_SLUG)}
              type="button"
            >
              <XIcon />
            </button>
          </div>
        }
        slug={DRAWER_SLUG}
      >
        {selected === null ? null : <RegistrationDetails row={selected} />}
      </Drawer>
    </>
  )
}

function RegistrationDetails({ row }: { row: RegistrationRow }) {
  const replyHref = registrationReplyHref({
    email: row.email,
    registrantName: row.name || 'there',
    eventTitle: row.event.title,
    startDate: row.attending,
    answers: row.answers,
  })
  return (
    <div className={styles.details}>
      {row.answers.map(({ label, value }) => (
        <figure key={label} className={styles.answer}>
          <figcaption>{label}</figcaption>
          <blockquote>{value}</blockquote>
        </figure>
      ))}
      {row.email && (
        <Button buttonStyle="primary" el="anchor" margin={false} size="medium" url={replyHref}>
          Reply by email
        </Button>
      )}
    </div>
  )
}
