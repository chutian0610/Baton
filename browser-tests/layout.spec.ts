import { create, expect, expectNoPageOverflow, test } from './fixture.js';

test('detail stays usable as a desktop window narrows and widens', async ({ daemon, page, request }) => {
  const id = await create(request, daemon.baseUrl, '/tasks', {
    title: 'Review the agent handoff and check the work',
    priority: 'H',
    due: new Date().toISOString(),
  });
  await page.goto(`${daemon.baseUrl}/ui`);
  await page.getByRole('button', { name: 'Today' }).click();
  await page.getByRole('button', { name: 'Review the agent handoff and check the work' }).click();
  await expect(page).toHaveURL(new RegExp(`/ui/tasks/${id}$`));
  await expect(page.locator('.detail-panel h1')).toHaveText('Review the agent handoff and check the work');

  for (const width of [2560, 1600, 1366]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator('.main')).toBeVisible();
    await expect(page.locator('.detail-panel')).toBeVisible();
    const regions = await page.locator('.sidebar, .main, .detail-panel').evaluateAll((elements) =>
      elements.map((element) => {
        const { x, width: regionWidth } = element.getBoundingClientRect();
        return { x, width: regionWidth };
      }),
    );
    expect(regions[0]!.x + regions[0]!.width).toBeLessThanOrEqual(regions[1]!.x + 1);
    expect(regions[1]!.width).toBeGreaterThan(480);
    expect(regions[1]!.width).toBeLessThan(1200);
    expect(regions[1]!.x + regions[1]!.width).toBeLessThanOrEqual(regions[2]!.x + 1);
    await expectNoPageOverflow(page);
  }

  for (const width of [1024, 800]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator('.main')).toBeHidden();
    await expect(page.locator('.sidebar')).toBeVisible();
    await expect(page.locator('.detail-panel')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Back to tasks' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Project' })).toBeVisible();
    await expect(page.locator('.detail-panel h1')).toHaveText('Review the agent handoff and check the work');
    await expectNoPageOverflow(page);
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('.main')).toBeVisible();
  await expect(page.locator('.detail-panel h1')).toHaveText('Review the agent handoff and check the work');
  await expectNoPageOverflow(page);
  await page.getByRole('button', { name: 'Close task detail' }).click();
  await expect(page.getByRole('button', { name: 'Today' })).toHaveClass(/active/);
});

test('returning from a narrow detail restores the list context and scroll', async ({ daemon, page, request }) => {
  const projectId = await create(request, daemon.baseUrl, '/projects', { name: 'Browser smoke', paths: ['/tmp/browser-smoke'] });
  const parentId = await create(request, daemon.baseUrl, '/tasks', {
    title: 'stack parent review',
    project: projectId,
  });
  await create(request, daemon.baseUrl, '/tasks', {
    title: 'stack child followup',
    project: projectId,
    parent: parentId,
  });
  for (let index = 0; index < 35; index++) {
    await create(request, daemon.baseUrl, '/tasks', {
      title: `stack work item ${String(index).padStart(2, '0')}`,
      project: projectId,
    });
  }
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto(`${daemon.baseUrl}/ui`);
  await expectNoPageOverflow(page);
  const titleFits = await page.getByRole('button', { name: 'stack parent review' }).evaluate((element) =>
    element.scrollWidth <= element.clientWidth,
  );
  expect(titleFits).toBe(true);
  await page.getByRole('button', { name: 'Browser smoke' }).click();
  await page.getByRole('button', { name: 'Status', exact: false }).click();
  await page.getByText('Show hidden', { exact: true }).click();
  await page.getByText('Active', { exact: true }).click();
  await page.getByText('Waiting', { exact: true }).click();
  await page.getByRole('button', { name: 'Status', exact: false }).click();
  await page.getByRole('searchbox', { name: 'Search tasks' }).fill('stack');
  await page.getByRole('button', { name: 'Expand subtasks' }).first().click();
  await expect(page.getByRole('button', { name: 'stack child followup' })).toBeVisible();
  const target = page.getByRole('button', { name: 'stack work item 20' });
  await target.scrollIntoViewIfNeeded();
  const scrollBefore = await page.locator('.main').evaluate((element) => element.scrollTop);
  expect(scrollBefore).toBeGreaterThan(0);
  await target.click();
  await expect(page.locator('.detail-panel h1')).toHaveText('stack work item 20');
  await expectNoPageOverflow(page);
  await page.getByRole('button', { name: 'Back to tasks' }).click();

  expect(await page.locator('.main').evaluate((element) => element.scrollTop)).toBe(scrollBefore);
  await expect(page.getByRole('searchbox', { name: 'Search tasks' })).toHaveValue('stack');
  await expect(page.getByRole('button', { name: 'Browser smoke' })).toHaveClass(/active/);
  await expect(page.getByRole('button', { name: 'Open', exact: false }).first()).toHaveClass(/active/);
  await expect(page.getByRole('button', { name: 'Collapse subtasks' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'stack child followup' })).toBeVisible();
  await page.getByRole('button', { name: 'Status', exact: false }).click();
  await expect(page.locator('.filter-option').filter({ hasText: 'Show hidden' }).locator('input')).toBeChecked();
  await expect(page.locator('.filter-option').filter({ hasText: 'Pending' }).locator('input')).toBeChecked();
  await expect(page.locator('.filter-option').filter({ hasText: 'Active' }).locator('input')).not.toBeChecked();
  await expectNoPageOverflow(page);
});

test('empty search recovers without losing the current project', async ({ daemon, page, request }) => {
  const projectId = await create(request, daemon.baseUrl, '/projects', { name: 'Recovery project' });
  await create(request, daemon.baseUrl, '/tasks', { title: 'Check the release', project: projectId });
  await page.setViewportSize({ width: 800, height: 700 });
  await page.goto(`${daemon.baseUrl}/ui`);
  await page.getByRole('button', { name: 'Recovery project' }).click();
  await page.getByRole('searchbox', { name: 'Search tasks' }).fill('no-such-release');
  await expect(page.getByText('No matching tasks')).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(page.getByRole('button', { name: 'Check the release' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Recovery project' })).toHaveClass(/active/);
  await expectNoPageOverflow(page);
});

test('empty Project offers capture, with keyboard focus and reduced motion', async ({ daemon, page, request }) => {
  await create(request, daemon.baseUrl, '/projects', { name: 'Fresh project' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 800, height: 700 });
  await page.goto(`${daemon.baseUrl}/ui`);
  await page.keyboard.press('Tab');
  const tasks = page.getByRole('button', { name: /^Tasks/ });
  await expect(tasks).toBeFocused();
  expect(await tasks.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe('solid');
  expect(await page.locator('.brand-cursor').evaluate((element) => getComputedStyle(element).animationName)).toBe('none');
  await page.getByRole('button', { name: 'Fresh project' }).click();
  await expect(page.getByText('No tasks here yet')).toBeVisible();
  await page.getByRole('button', { name: 'Add a task' }).click();
  await expect(page.getByRole('textbox', { name: 'New task title' })).toBeFocused();
});

test('empty status filter can be reset without changing the view', async ({ daemon, page, request }) => {
  await create(request, daemon.baseUrl, '/tasks', { title: 'Pending review' });
  await page.goto(`${daemon.baseUrl}/ui`);
  await page.locator('.filter-button').click();
  await page.getByText('Pending', { exact: true }).click();
  await page.getByText('Waiting', { exact: true }).click();
  await page.locator('.filter-button').click();
  await expect(page.getByText('No tasks with these statuses')).toBeVisible();
  await page.getByRole('button', { name: 'Reset status' }).click();
  await expect(page.getByRole('button', { name: 'Pending review' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Tasks/ })).toHaveClass(/active/);
});

test('detail shows local English dates and current Project context beside stored audit IDs', async ({ daemon, page, request }) => {
  const projectId = await create(request, daemon.baseUrl, '/projects', { name: 'Release planning' });
  const due = '2026-12-15T10:30:00.000Z';
  const id = await create(request, daemon.baseUrl, '/tasks', {
    title: 'Audit the release handoff',
    project: projectId,
    due,
  });
  const response = await request.patch(`${daemon.baseUrl}/tasks/${id}`, { data: { project: null } });
  expect(response.ok()).toBe(true);
  await page.setViewportSize({ width: 800, height: 700 });
  await page.goto(`${daemon.baseUrl}/ui/tasks/${id}`);
  await expect(page.locator('.detail-panel h1')).toHaveText('Audit the release handoff');
  await expect(page.locator('.prop-row').filter({ hasText: 'Due' }).getByRole('button')).toHaveAttribute('title', due);
  await expect(page.locator('.prop-row').filter({ hasText: 'Due' })).toContainText('Dec');
  await expect(page.locator('.changes')).toContainText(`Release planning (current) #${projectId}`);
  await expect(page.locator('.diff-entry').filter({ hasText: 'project' }).first().locator('.diff-before')).toHaveAttribute('title', String(projectId));
  await page.locator('.changes').getByText('Stored values').first().click();
  await expect(page.locator('.audit-raw[open]').first()).toContainText(`"before": ${projectId}`);
  await expectNoPageOverflow(page);
});
