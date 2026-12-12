/**
 * The sign-in mail the login plugin generates for every collection it serves
 * (#847).
 *
 * The property under test is that it brands itself from the document rather
 * than from a constant — a silent failure, since an unbranded send still
 * arrives.
 */
import { describe, expect, it } from 'vitest'

import { managersLogin } from '@/collections/Managers/login'
import { emailFrom, SIGNIN_SUBJECT } from '@/plugins/login/mail'

describe('the sign-in mail', () => {
  it('brands the sender from the project it is given', () => {
    expect(emailFrom('sahaj-atlas')).toMatch(/^Sahaj Atlas </)
    // The subject names what the link opens, so it carries no project.
    expect(SIGNIN_SUBJECT).toContain('SahajCloud')
  })

  it('falls back to the default brand when no project is resolved', () => {
    // `currentProject` is null for the admin "All Content" view, so this is the
    // live path, not a defensive branch.
    expect(emailFrom(undefined)).toMatch(/^WeMeditate Web </)
  })

  it('sends as the person who asked, on our own sender', () => {
    expect(emailFrom('sahaj-atlas', 'Anna Schmidt')).toBe(
      'Anna Schmidt via Sahaj Atlas <contact@sydevelopers.com>',
    )
  })

  it('sends the envelope From at the manager address, not the public one', () => {
    expect(emailFrom(undefined)).toContain('contact@sydevelopers.com')
  })
})

describe('managersLogin', () => {
  it('resolves the project off the document, and selects the field it reads', () => {
    expect(managersLogin.project?.({ id: 1, currentProject: 'sahaj-atlas' })).toBe('sahaj-atlas')
    expect(managersLogin.select).toMatchObject({ currentProject: true })
  })
})
