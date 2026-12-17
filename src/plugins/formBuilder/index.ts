import type { Plugin } from 'payload'

import { formBuilderPlugin } from '@payloadcms/plugin-form-builder'

import { formFields } from '@/collections/Forms/fields'
import { validateFormAction } from '@/collections/Forms/hooks/validateFormAction'
import { userSubmissionFields } from '@/collections/UserSubmissions/fields'
import { applyReviewDecision } from '@/collections/UserSubmissions/hooks/applyReviewDecision'
import {
  gateEventFeedback,
  syncCommunityFeedback,
} from '@/collections/UserSubmissions/hooks/eventFeedback'
import { gateRegistration } from '@/collections/UserSubmissions/hooks/gateRegistration'
import { mergeRepeatRegistration } from '@/collections/UserSubmissions/hooks/mergeRepeatRegistration'
import { prepareUserSubmission } from '@/collections/UserSubmissions/hooks/prepareUserSubmission'
import { queueScreening } from '@/collections/UserSubmissions/hooks/queueScreening'
import { resolveProposalRegion } from '@/collections/UserSubmissions/hooks/resolveProposalRegion'
import { spawnSubscribeFromRegistration } from '@/collections/UserSubmissions/hooks/spawnSubscribeFromRegistration'
import {
  syncFullnessAfterChange,
  syncFullnessAfterDelete,
} from '@/collections/UserSubmissions/hooks/syncFullness'
import { validateProposal } from '@/collections/UserSubmissions/hooks/validateProposal'
import { RESEND_FROM, reviewableFrom } from '@/collections/UserSubmissions/machine'
import { orphanedUserHooks } from '@/collections/UserSubmissions/orphanedUsers'
import type { SpamReviewStatus } from '@/collections/UserSubmissions/statuses'
import type {
  WorkflowButton,
  WorkflowButtonsProps,
  WorkflowRule,
} from '@/components/admin/WorkflowButtons/stages'
import { stagesFor, WORKFLOW_BUTTONS } from '@/components/admin/WorkflowButtons/stages'
import { CONTACT_EMAIL } from '@/lib/contact'
import { serverEnv } from '@/lib/env/server'
import { livePreviewUrl } from '@/lib/livePreview/url'
import type { UserSubmission } from '@/payload-types'
import type { PurgeWindow, RetentionConfig } from '@/types/retention'

/**
 * How long a **delivered contact message** is kept. Short on purpose: the row
 * persists only so screening has history to compare against.
 *
 * ⚠ **Lower bound**: must stay comfortably above `HISTORY_WINDOW_HOURS`, or
 * sender history counts against deleted rows and silently passes everything.
 * `tests/unit/submission-retention.spec.ts` pins it.
 */
export const CONTACT_ACCEPTED_DAYS = 7

/**
 * How long a **machine-refused** (`spam`, or `confirmed_spam` once an admin
 * agrees) row is kept, whatever its type.
 * Longer, because a sender's history is the evidence a pattern is visible in.
 * Bounded, because abuse tracking has a shelf life.
 */
export const MACHINE_SPAM_DAYS = 90

/**
 * How long a proposal is kept once a manager has decided it, either way.
 *
 * ⚠ **An undecided proposal is in no window**, so one nobody reviews keeps its
 * sender's address and phone number until somebody decides. Delivery leaves a
 * proposal `pending` for exactly that reviewer
 * (`DeliverSubmissions/deliverers.ts`); before #909 it settled as `accepted`
 * the moment the review email sent, and this window swept it under a label no
 * manager had chosen.
 */
export const PROPOSAL_DAYS = 30

/**
 * The sweeps, in the order they run. **Machine-spam first**, so the windows are
 * disjoint by construction rather than by reading two `status` clauses together.
 *
 * ⚠ **A machine refusal is `spam` and a manager's decline is `rejected`**, so each
 * reaches exactly one window — and a declined proposal goes at 30 days with the
 * rest of its type instead of waiting out the spam window.
 *
 * ⚠ **`failed` is deliberately in no window**: we accepted a submission, told
 * nobody, and delivered nothing. It stays until a manager resolves it.
 */
export const PURGE_WINDOWS: PurgeWindow[] = [
  {
    days: MACHINE_SPAM_DAYS,
    name: 'machineSpam',
    // ⚠ The one window that names no type, and the only one that may. A
    // registration is an attendance record and a subscribe row a consent record,
    // kept for ever — but a `spam` one of either is neither, because nobody came and
    // nobody subscribed. `confirmed_spam` is an admin agreeing, so it ages out on the same clock.
    where: (cutoff) => ({
      status: { in: ['spam', 'confirmed_spam'] },
      createdAt: { less_than: cutoff },
    }),
  },
  {
    days: CONTACT_ACCEPTED_DAYS,
    name: 'contactAccepted',
    where: (cutoff) => ({
      type: { equals: 'contact' },
      status: { equals: 'accepted' },
      createdAt: { less_than: cutoff },
    }),
  },
  {
    days: PROPOSAL_DAYS,
    name: 'proposals',
    where: (cutoff) => ({
      type: { equals: 'proposal' },
      status: { in: ['accepted', 'rejected'] },
      createdAt: { less_than: cutoff },
    }),
  },
]

/**
 * ⚠ **The users sweep is the half that makes retention mean anything**, and why a
 * collection's retention may carry hooks at all. A contact row's promise is about
 * the person who sent it, and every submission upserts its sender into `users`, so
 * deleting the message while keeping the address leaves the personal data behind.
 */
const USER_SUBMISSIONS_RETENTION: RetentionConfig = {
  // ⚠ So the task reports a collection that declares no retention of its own.
  // `users` is swept from here: an orphan ages nothing, going when its last
  // referencing submission goes, and retention windows are all the sweep reads.
  hooks: orphanedUserHooks,
  windows: PURGE_WINDOWS,
}

const REVIEW_BUTTONS: WorkflowButton[] = [
  {
    label: 'Reject',
    overrides: { status: 'rejected' },
    buttonStyle: 'secondary',
    confirm: 'Reject this submission?',
  },
  { label: 'Accept', overrides: { status: 'accepted' } },
]

const REOPEN_BUTTONS: WorkflowButton[] = [{ label: 'Reopen', overrides: { status: 'pending' } }]

/**
 * Sending a delivery that failed (#1120 decision 2).
 *
 * `failed` means the decision was fine and the email was not, so this is not a
 * review — it re-queues the delivery job. Admin-only on both sides of the wire,
 * as the spam rule is.
 */
const RESEND_BUTTONS: WorkflowButton[] = [
  {
    label: 'Send again',
    overrides: { status: 'pending' },
    confirm: 'Send this submission again?',
  },
]

const NOT_SPAM: WorkflowButton = {
  label: 'Not spam',
  overrides: { status: 'pending' },
  buttonStyle: 'secondary',
}

const RESEND_STAGES: WorkflowRule<UserSubmission['status']>['stages'] = stagesFor(
  RESEND_FROM,
  RESEND_BUTTONS,
)

/**
 * What an admin may do with a row the spam check refused, on every intake.
 *
 * Keyed on `SpamReviewStatus` rather than the whole vocabulary, so a third spam
 * status is a compile error here instead of one nobody can settle. The two members
 * are offered different decisions: nothing is left to confirm once an admin has.
 */
const SPAM_STAGES: Record<SpamReviewStatus, WorkflowButton[]> = {
  spam: [
    NOT_SPAM,
    {
      label: 'Confirm spam',
      overrides: { status: 'confirmed_spam' },
      confirm: 'Confirm this as spam?',
    },
  ],
  confirmed_spam: [NOT_SPAM],
}

/**
 * Which buttons a reviewer is offered at which status.
 *
 * ⚠ **Built from the move table, never from a list of its own** (#1121): a
 * hand-written map could offer a button whose transition `SUBMISSION_MACHINE`
 * then refuses, or leave a newly-open status with no button at all.
 */
const REVIEW_STAGES: WorkflowRule<UserSubmission['status']>['stages'] = {
  ...stagesFor(reviewableFrom('review', 'accepted'), REVIEW_BUTTONS),
  // The two spam statuses are in `REOPENABLE_REVIEW_STATUSES` too, so they get a
  // Reopen here. An admin sees `SPAM_STAGES` instead, since that rule comes first;
  // a region manager reviewing a refused **proposal** sees this Reopen — the
  // admin-only gate covers settling a refusal, not re-opening a proposal.
  ...stagesFor(reviewableFrom('review', 'pending'), REOPEN_BUTTONS),
  // A stage with no action, not a missing one: Payload's own ⋯ menu carries this
  // row's Delete, for whoever holds the grant.
  accepted: [],
}

/**
 * The form-builder plugin, configured once, plus the two things its options
 * cannot express: clearing the plugin's `access` block and dropping its
 * `sendEmail` hook. Both are stated here and nowhere else.
 *
 * **One definition, shared with the test harness**, which builds its own Payload
 * config (`tests/utils/testHelpers.ts`) — a plugin configured in only one of the
 * two behaves differently under test than in production.
 *
 * ⚠ Register it **before** `accessPlugin`, which must be last so it sees the
 * collections this creates.
 */
export const formsPlugin = (): Plugin => async (config) => {
  const withForms = await formBuilder(config)

  return {
    ...withForms,
    // ⚠ Both the clear and the hook removal key on the literal slug
    // `user-submissions`. Renaming the collection without changing them silently
    // restores the plugin's anonymous create.
    collections: withForms.collections?.map((collection) =>
      collection.slug === 'user-submissions'
        ? {
            // `accessPlugin` composes `{ ...createAccessConfig(slug, …), ...collection.access }`,
            // so a collection's own `access` wins by design and the plugin's block below has
            // to be cleared rather than overridden — `tests/int/user-submissions-access.int.spec.ts`
            // reads rows back through `overrideAccess: false`, which is what catches it.
            ...collection,
            // ⚠ **Without this, every access rule this repo writes for `user-submissions`
            // is decorative.** The plugin supplies an anonymous, captcha-free
            // `create: () => true` and a `read` for any authenticated user, every API client
            // included; clearing `update: () => false` is why `type` and `status` carry field access.
            access: {},
            // This repo's own afterChange hooks have to be listed *here*, not in
            // `formSubmissionOverrides`: replacing the array is what drops the plugin's
            // `sendEmail`, and it would discard these too. Order matters — the subscribe
            // row is spawned inside the registration's transaction, before the queue kick.
            hooks: {
              ...collection.hooks,
              // ⚠ The plugin's `sendEmail` goes with the array it sat in, and stripping the
              // `emails` field is not enough: it loads `data.form` and spreads
              // `data.submissionData` on every create, absent on a registration or proposal,
              // so it threw once per submission. No `emails` field means no email to send.
              afterChange: [
                // First: it may swap in an existing registration as `doc`,
                // which every hook below must act on (the hook says why).
                mergeRepeatRegistration,
                spawnSubscribeFromRegistration,
                syncFullnessAfterChange,
                syncCommunityFeedback,
                queueScreening,
                applyReviewDecision,
              ],
            },
          }
        : collection,
    ),
  }
}

/**
 * The plugin's own options — everything expressible as configuration.
 *
 * **The submissions collection is renamed `user-submissions`** (#723): it is the one
 * intake for every public write, and not every one of those comes from an authored
 * form, so the plugin's own name no longer fits (`src/collections/UserSubmissions/`).
 */
const formBuilder = (config: Parameters<Plugin>[0]) =>
  formBuilderPlugin({
    defaultToEmail: CONTACT_EMAIL,
    formOverrides: {
      admin: { group: 'Content', enableRichTextRelationship: true },
      // This strips the plugin's `emails` array. Why, and what that does and does not
      // buy, is stated once in `src/collections/Forms/fields.ts`, which owns the list —
      // it is **not** what disables `sendEmail`; `formsPlugin` above removes the hook.
      fields: formFields,
      hooks: { beforeValidate: [validateFormAction] },
    },
    formSubmissionOverrides: {
      slug: 'user-submissions',
      labels: { singular: 'User Submission', plural: 'User Submissions' },
      admin: {
        group: 'System',
        useAsTitle: 'subject',
        defaultColumns: ['subject', 'type', 'status', 'user', 'createdAt'],
        components: {
          edit: {
            // Beside Save rather than in it: `SaveButton` is the review buttons'
            // slot. Serves all four intakes, and hides itself on an anonymous row.
            beforeDocumentControls: [
              { path: '@/components/admin/BlockUserButton', clientProps: { source: 'submission' } },
            ],
            // No `skipValidation` on any button: the no-region refusal reaches
            // the form as a field error on `region`, which validation is what
            // delivers.
            SaveButton: {
              path: WORKFLOW_BUTTONS,
              clientProps: {
                fallback: 'save',
                rules: [
                  // First, because settling a refusal is one decision on every intake and
                  // outranks re-opening one: a reader looking at a refused proposal is asked
                  // whether it is spam, not whether to review it. Admin-only on both sides of
                  // the wire — only an admin holds the move (`SUBMISSION_MACHINE`).
                  { stages: SPAM_STAGES, when: { userType: 'admin' } },
                  { stages: REVIEW_STAGES, when: { equals: 'proposal', field: 'type' } },
                  // Last, and after the review rule on purpose: a *proposal*
                  // that failed to deliver is still open for review, and that
                  // rule names `failed`, so it claims the stage first. On the
                  // three intakes nobody reviews, this is what `failed` reaches.
                  { stages: RESEND_STAGES, when: { userType: 'admin' } },
                ],
                statusField: 'status',
              } satisfies WorkflowButtonsProps<UserSubmission['status']>,
            },
          },
        },
        // Live Preview renders the event **as an accepted proposal would leave it**. The
        // widget cannot fetch the row back — a new-event proposal has no Event id, and API
        // clients hold create-only here — so Payload's own postMessage carries the merged
        // event in `previewEvent` instead. ⚠ The one preview that keeps a dedicated route.
        livePreview: {
          url: ({ data, locale }) =>
            livePreviewUrl({
              base: serverEnv.SAHAJATLAS_URL,
              // ⚠ `null` does **not** close the panel — `livePreviewUrl` never returns a
              // falsy URL, because Payload would persist that as the editor's preference for
              // the whole collection. The other three intakes land on the explanation page,
              // which is why they need a `reason`: `no-path` tells a reader to fill in a slug.
              path: data?.type === 'proposal' && typeof data?.id === 'number' ? 'preview' : null,
              params: {
                collection: 'user-submissions',
                id: String(data?.id ?? ''),
                locale: locale.code,
              },
              reason: 'not-reviewable',
            }),
          breakpoints: [{ label: 'Mobile', name: 'mobile', width: 390, height: 844 }],
        },
      },
      // Retention is declared beside the windows' own reasons, and read by
      // `cleanupCollections` off the built config.
      custom: { retention: USER_SUBMISSIONS_RETENTION },
      // `openByDefault` is deliberately absent: it is collection-wide and cannot branch on
      // `type`, so it would greet every contact, subscribe and registration row with the
      // explanation page. `proposalPreviewTargetField` opens the panel for `proposal` alone
      // and `closedPreviewTargetField` closes it for the other three (`UserSubmissions/fields.ts`).
      fields: userSubmissionFields,
      // `proposed` is a patch of real Events fields, so an ungated public POST stores what
      // the accept path later applies with a manager's authority behind it — a submitter
      // setting `verificationStage` or `registrationMode` would mint a verified listing. The
      // gate's allowlist comes from the live Events config — nothing here to keep in step.
      hooks: {
        // `gateRegistration` before `prepareUserSubmission` — both are `beforeValidate`, and
        // Payload runs every one of those ahead of every `beforeChange`, so a refusal has to
        // live in this array to come first: the reach check refuses a forbidden target before
        // a `users` row is upserted for its sender. The hook says why that is about cost.
        beforeValidate: [
          validateProposal,
          gateRegistration,
          prepareUserSubmission,
          resolveProposalRegion,
        ],
        // The vote gate is a `beforeChange`, and `afterDelete` is not one of the
        // arrays the wrapper above replaces — so both belong here. Their
        // `afterChange` siblings do not: listing them here would have the
        // wrapper's whole-array replacement discard them.
        beforeChange: [gateEventFeedback],
        afterDelete: [syncFullnessAfterDelete],
      },
    },
  })(config)
