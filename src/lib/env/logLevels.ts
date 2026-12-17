/**
 * The log levels `NEXT_PUBLIC_LOG_LEVEL` accepts, in order of verbosity. Zod-free
 * and outside the `@/lib/env` barrel, like `deploymentEnvironment.ts`:
 * `clientLogger` runs in the browser and needs only this vocabulary.
 * `ClientEnvSchema` builds its `z.enum` from this list, so a level the logger
 * honours and a level the server accepts at boot cannot diverge.
 *
 * The bundle half is an expectation, not a measurement: `./client` imports zod at
 * module scope, so taking `LOG_LEVELS` from there puts zod in the logger's graph.
 * Zod reaches the admin bundle by four other paths today; #770 cuts one.
 */
export const LOG_LEVELS = ['silent', 'error', 'warn', 'info', 'debug'] as const

export type LogLevel = (typeof LOG_LEVELS)[number]
