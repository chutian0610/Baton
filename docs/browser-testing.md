# Browser smoke

The Playwright suite checks the built Web UI in Chromium against a real Baton
daemon. Each test starts its own daemon on an OS-assigned port with a fresh
temporary data directory, seeds through the HTTP API, and stops the daemon
and removes the directory afterward. It never uses the default Baton data
directory. The suite is separate from Vitest.

## First run

Use Node.js 22 or later:

```sh
npm ci
npx playwright install chromium
npm run test:browser
```

`test:browser` builds the daemon and UI before running the tests. Later runs
need only `npm run test:browser`. Chromium installation is per machine. On
Linux CI, `npx playwright install --with-deps chromium` also installs system
libraries; the CI workflow runs it after `npm ci`.

To focus on a scenario, run `npm run build` and then
`npx playwright test browser-tests/layout.spec.ts -g "returning"`.

## Failures and CI

Playwright writes screenshots and traces on failure under `test-results/`.
Open a trace with `npx playwright show-trace <path-to-trace.zip>`; use the
screenshots to inspect the actual viewport. In CI, the failed run also uploads
`test-results/` and the HTML report as the `browser-failures` artifact.
Both output directories are ignored by Git.

## Adding a scenario

Add a `*.spec.ts` file under `browser-tests/` and import `test`, `expect`,
and the seed helpers from `fixture.ts`. The fixture uses `startDaemon()` from
`tests/helpers/daemon.ts` to own the random port, temporary store, readiness
check, and teardown. Seed Projects and Tasks through the daemon's HTTP API,
then navigate to `${daemon.baseUrl}/ui` in a Playwright page. Keep assertions
on visible behavior and reachable controls. Resize the page for layout
checks; avoid fixed screenshots and CSS hash or pixel equality assertions.
Use each test's isolated store rather than a running developer daemon.
