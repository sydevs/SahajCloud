import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter'

/**
 * Fails the smoke run when a spec skipped itself against a real preview.
 *
 * A skip is invisible in a green job: Playwright's `github` reporter prints `3 skipped` and
 * exits 0, which is how three specs went a long time without asserting anything (#704).
 *
 * The gate is `PREVIEW_URL`: with one set, a deployed environment answered, so nothing is
 * legitimately skippable. Without one, the two `error-disclosure` specs skip on purpose —
 * `debug` is on by design in a development server — and an absent preview is the CI job's
 * `::warning` to report, not this reporter's.
 *
 * Driven by `tests/unit/fail-on-skip-reporter.spec.ts`, since the failure it guards is silence.
 */
export default class FailOnSkipReporter implements Reporter {
  private readonly skipped = new Set<TestCase>()

  onTestEnd(test: TestCase, result: TestResult): void {
    // TestCase identity is stable across attempts, so a retry that finally ran
    // clears the entry its skipped attempt added.
    if (result.status === 'skipped') this.skipped.add(test)
    else this.skipped.delete(test)
  }

  async onEnd(result: FullResult): Promise<{ status?: FullResult['status'] } | void> {
    if (this.skipped.size === 0 || !process.env.PREVIEW_URL) return

    const list = [...this.skipped]
      .map((test) => `  - ${test.titlePath().filter(Boolean).join(' › ')}`)
      .join('\n')
    console.error(
      `\n${this.skipped.size} smoke spec(s) skipped while PREVIEW_URL was set:\n${list}\n\n` +
        'A preview answered, so nothing here is skippable. CI waits for its fixture to load ' +
        '(src/fixture/), and a spec that writes builds its own records (tests/e2e/_helpers/fixtures.ts). ' +
        'Failing the run rather than reporting it green.\n',
    )

    // Only promote a pass. A run that already failed, timed out or was
    // interrupted keeps the status that says which.
    if (result.status === 'passed') return { status: 'failed' }
  }
}
