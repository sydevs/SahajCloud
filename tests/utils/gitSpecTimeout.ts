/**
 * The wall-clock budget for a unit case that spawns `git`.
 *
 * The unit lane's 5 s `testTimeout` and 10 s `hookTimeout` bound elapsed time,
 * not work. `doc-citations` and `conflict-markers` each run several `git`
 * subprocesses, and the lane forks a worker per spec file — so cases measured
 * at about 200 ms on their own have overrun both defaults on a loaded CI
 * runner, failing a green tree. This absorbs that spread while still letting a
 * subprocess that never returns fail the run.
 */
export const GIT_SPEC_TIMEOUT_MS = 30_000
