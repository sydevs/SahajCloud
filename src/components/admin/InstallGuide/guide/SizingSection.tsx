'use client'

import React from 'react'

import styles from '../InstallGuide.module.css'
import { Section } from './parts'
import { Inline } from './StepCard'
import { SIZING_HELP } from '../steps/trackMeta'

/** What to do about a box the widget reported as too small to browse in. */
export function SizingSection() {
  return (
    <Section
      heading={SIZING_HELP.title}
      id={SIZING_HELP.anchor}
      intro={<Inline text={SIZING_HELP.intro} />}
    >
      <ol className={styles.actions}>
        {SIZING_HELP.steps.map((step) => (
          <li key={step}>
            <Inline text={step} />
          </li>
        ))}
      </ol>
    </Section>
  )
}
