/**
 * The committed machine translations, by global and locale — the layer every
 * reader sees under an editor's override (`./resolve.ts`).
 */

import type { MachineFile } from './machineFiles'

import { MACHINE_FILES } from './machine'
import { isEnglish } from './machineFiles'

export function machineFileFor(slug: string, locale: string): MachineFile | undefined {
  return MACHINE_FILES[slug]?.[locale]
}

/**
 * Whether a global serves a locale without a word typed by an editor: English
 * always, any other locale once its machine file exists. The unit check holds
 * every file complete, so presence is coverage.
 */
export function hasMachineTranslations(slug: string, locale: string): boolean {
  return isEnglish(locale) || machineFileFor(slug, locale) !== undefined
}
