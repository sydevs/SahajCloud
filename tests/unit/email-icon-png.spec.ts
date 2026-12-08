import { describe, expect, it } from 'vitest'

import { emailIconColours, emailIconPng } from '@/plugins/email/iconPng'
import { EMAIL_ICONS, emailIconFile } from '@/plugins/email/icons'

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47]

describe('emailIconPng', () => {
  it('draws every icon an email can address, in every colour', async () => {
    for (const icon of EMAIL_ICONS) {
      for (const colour of emailIconColours()) {
        const png = await emailIconPng(emailIconFile(icon, colour))
        expect([...png!.subarray(0, 4)], `${icon}-${colour}`).toEqual(PNG_SIGNATURE)
      }
    }
  })

  it('serves nothing for a name no email uses', () => {
    expect(emailIconPng('map-pin-elsewhere.png')).toBeNull()
    expect(emailIconPng('../secret.png')).toBeNull()
  })
})
