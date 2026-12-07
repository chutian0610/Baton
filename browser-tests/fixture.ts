import { test as base, expect, type APIRequestContext, type Page } from '@playwright/test';
import { startDaemon, type DaemonHandle } from '../tests/helpers/daemon.js';

export const test = base.extend<{ daemon: DaemonHandle }>({
  daemon: async ({}, use) => {
    const daemon = await startDaemon();
    try {
      await use(daemon);
    } finally {
      await daemon.stop();
    }
  },
});

export { expect };

export async function create(
  request: APIRequestContext,
  baseUrl: string,
  path: '/projects' | '/tasks',
  body: Record<string, unknown>,
): Promise<number> {
  const response = await request.post(`${baseUrl}${path}`, { data: body });
  expect(response.status()).toBe(201);
  const payload = await response.json();
  return (path === '/projects' ? payload.project : payload.task).id as number;
}

export async function expectNoPageOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}
