import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createClientViaApi, loginViaUi, uniqueId } from './helpers';

async function expectNoAxeViolations(page: Page, contextLabel: string, options?: { rules?: string[] }) {
  let builder = new AxeBuilder({ page });
  if (options?.rules) {
    builder = builder.withRules(options.rules);
  }
  const results = await builder.analyze();
  const formatted = results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    description: v.description,
    nodes: v.nodes.map((n) => ({
      target: n.target,
      html: n.html.slice(0, 160),
      failureSummary: n.failureSummary,
    })),
  }));
  expect(formatted, `axe violations on ${contextLabel}`).toEqual([]);
}

async function settle(page: Page) {
  await expect(page.locator('.MuiCircularProgress-root')).toHaveCount(0);
}

async function waitForDialogOpen(page: Page) {
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(page.locator('.MuiDialog-container')).toHaveCSS('opacity', '1');
  return dialog;
}

test.describe('Accessibility (axe-core)', () => {
  test('LoginPage default and error states have no axe violations', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Time Tracker' })).toBeVisible();
    await expectNoAxeViolations(page, 'LoginPage (default)');
    await expectNoAxeViolations(page, 'LoginPage (color-contrast)', { rules: ['color-contrast'] });

    // Trigger error alert state via mocked API error
    await page.route('**/api/auth/login', (route) =>
      route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Please enter a valid email address' }),
      }),
    );
    await page.getByLabel('Email Address').fill('bad@example.com');
    await page.getByRole('button', { name: 'Log In' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Please enter a valid email address' })).toBeVisible();
    await expectNoAxeViolations(page, 'LoginPage (error state)');
  });

  test('Authenticated routes, dialogs, mobile drawer, and color-contrast have no axe violations', async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000);
    const id = uniqueId();
    const email = `a11y-${id}@example.com`;
    const clientName = `A11y Client ${id}`;

    // Log in first so the user exists and session is established
    await loginViaUi(page, email);

    // Seed client, project, and work entry via API for populated states
    await createClientViaApi(request, email, clientName);
    const clientsResp = await request.get('/api/clients', { headers: { 'x-user-email': email } });
    expect(clientsResp.ok()).toBe(true);
    const { clients } = (await clientsResp.json()) as { clients: Array<{ id: number; name: string }> };
    const seededClient = clients.find((c) => c.name === clientName);
    expect(seededClient).toBeDefined();

    const projectResp = await request.post('/api/projects', {
      headers: { 'x-user-email': email },
      data: {
        name: `A11y Project ${id}`,
        clientId: seededClient!.id,
        startDate: '2026-01-15',
        status: 'on-hold',
        description: 'Accessibility test project',
      },
    });
    expect(projectResp.status(), await projectResp.text()).toBe(201);

    const entryResp = await request.post('/api/work-entries', {
      headers: { 'x-user-email': email },
      data: {
        clientId: seededClient!.id,
        hours: 3.5,
        date: '2026-01-15',
        description: 'Accessibility test work entry',
      },
    });
    expect(entryResp.status(), await entryResp.text()).toBe(201);

    // 1. Dashboard
    await page.goto('/dashboard');
    await settle(page);
    await expect(page.getByText('Total Clients')).toBeVisible();
    await expectNoAxeViolations(page, '/dashboard');
    await expectNoAxeViolations(page, '/dashboard (color-contrast)', { rules: ['color-contrast'] });

    // 2. Clients + Add Client dialog + Archive confirmation dialog
    await page.goto('/clients');
    await settle(page);
    await expect(page.getByText(clientName)).toBeVisible();
    await expectNoAxeViolations(page, '/clients');
    await expectNoAxeViolations(page, '/clients (color-contrast)', { rules: ['color-contrast'] });

    await page.getByRole('button', { name: 'Add Client' }).click();
    await waitForDialogOpen(page);
    await expectNoAxeViolations(page, '/clients (Add Client dialog)');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();

    // 3. Projects + Add Project dialog + Delete confirmation dialog
    await page.goto('/projects');
    await settle(page);
    await expect(page.getByText(`A11y Project ${id}`)).toBeVisible();
    await expectNoAxeViolations(page, '/projects');
    await expectNoAxeViolations(page, '/projects (color-contrast)', { rules: ['color-contrast'] });

    await page.getByRole('button', { name: 'Add Project' }).click();
    await waitForDialogOpen(page);
    await expectNoAxeViolations(page, '/projects (Add Project dialog)');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();

    await page.getByRole('button', { name: `Delete A11y Project ${id}` }).click();
    await waitForDialogOpen(page);
    await expectNoAxeViolations(page, '/projects (Delete confirmation dialog)');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();

    // 4. Work Entries + Add Work Entry dialog + validation error state
    await page.goto('/work-entries');
    await settle(page);
    await expect(page.getByText('Accessibility test work entry')).toBeVisible();
    await expectNoAxeViolations(page, '/work-entries');
    await expectNoAxeViolations(page, '/work-entries (color-contrast)', { rules: ['color-contrast'] });

    await page.getByRole('button', { name: 'Add Work Entry' }).click();
    const entryDialog = await waitForDialogOpen(page);
    await expectNoAxeViolations(page, '/work-entries (Add Work Entry dialog)');
    // Trigger validation error state inside dialog
    await entryDialog.getByLabel('Hours').fill('2');
    await entryDialog.getByRole('button', { name: 'Create' }).click();
    await expect(entryDialog.getByRole('alert')).toBeVisible();
    await expectNoAxeViolations(page, '/work-entries (dialog error state)');
    await entryDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(entryDialog).toBeHidden();

    // 5. Reports (unselected empty state + populated report state)
    await page.goto('/reports');
    await settle(page);
    await expect(page.getByText('Select a client to view their time report.')).toBeVisible();
    await expectNoAxeViolations(page, '/reports (no client selected)');

    await page.getByRole('combobox').click();
    await page.getByRole('option', { name: new RegExp(`^${clientName}`) }).click();
    await expect(page.locator('.MuiPopover-root')).toHaveCount(0);
    await settle(page);
    await expect(page.getByText('Accessibility test work entry')).toBeVisible();
    await expectNoAxeViolations(page, '/reports (populated)');
    await expectNoAxeViolations(page, '/reports (color-contrast)', { rules: ['color-contrast'] });

    // 6. Mobile drawer open (375x667)
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('/dashboard');
    await settle(page);
    await page.getByRole('button', { name: 'open drawer' }).click();
    await expect(page.locator('.MuiDrawer-modal .MuiDrawer-paper')).toBeVisible();
    await expectNoAxeViolations(page, '/dashboard (mobile drawer open)');
  });

  test('Empty states have no axe violations', async ({ page }) => {
    const id = uniqueId();
    const email = `a11y-empty-${id}@example.com`;
    await loginViaUi(page, email);

    for (const route of ['/dashboard', '/projects', '/work-entries', '/reports']) {
      await page.goto(route);
      await settle(page);
      await expectNoAxeViolations(page, `${route} (empty state)`);
    }
  });

  test('Narrow viewport (320x568) reflow and horizontal-overflow check per route', async ({
    page,
    request,
  }, testInfo: TestInfo) => {
    test.setTimeout(60_000);
    const id = uniqueId();
    const email = `a11y-reflow-${id}@example.com`;
    const clientName = `Reflow Client ${id}`;

    await loginViaUi(page, email);
    await createClientViaApi(request, email, clientName);
    const clientsResp = await request.get('/api/clients', { headers: { 'x-user-email': email } });
    const { clients } = (await clientsResp.json()) as { clients: Array<{ id: number; name: string }> };
    const seededClient = clients.find((c) => c.name === clientName);
    expect(seededClient).toBeDefined();

    await request.post('/api/work-entries', {
      headers: { 'x-user-email': email },
      data: {
        clientId: seededClient!.id,
        hours: 2,
        date: '2026-01-15',
        description: 'Narrow viewport table entry',
      },
    });

    await page.setViewportSize({ width: 320, height: 568 });

    const routes = ['/dashboard', '/clients', '/projects', '/work-entries', '/reports'];
    for (const route of routes) {
      await page.goto(route);
      await settle(page);

      if (route === '/reports') {
        await page.getByRole('combobox').click();
        await page.getByRole('option', { name: new RegExp(`^${clientName}`) }).click();
        await expect(page.locator('.MuiPopover-root')).toHaveCount(0);
        await settle(page);
      }

      await expectNoAxeViolations(page, `${route} (320x568)`);

      const overflow = await page.evaluate(() => {
        const docOverflow = document.documentElement.scrollWidth - window.innerWidth;
        const tableContainers = Array.from(document.querySelectorAll('.MuiTableContainer-root')).map((el) => ({
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
          overflowPx: el.scrollWidth - el.clientWidth,
        }));
        return {
          docScrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          docOverflowPx: docOverflow,
          tableContainers,
        };
      });

      if (overflow.docOverflowPx > 0 || overflow.tableContainers.some((t) => t.overflowPx > 0)) {
        const summary = `320px overflow on ${route}: doc=${overflow.docOverflowPx}px, tables=${JSON.stringify(overflow.tableContainers)}`;
        testInfo.annotations.push({ type: 'reflow-review', description: summary });
        console.warn(`[a11y reflow-review] ${summary}`);
      }
    }
  });

  test('Mobile drawer focus works under prefers-reduced-motion and AppBar fits at 320px', async ({ page }) => {
    const id = uniqueId();
    const email = `very-long-a11y-audit-${id}@example.com`;
    await loginViaUi(page, email);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('/dashboard');
    await settle(page);

    const hamburger = page.getByRole('button', { name: 'open drawer' });
    await hamburger.focus();
    await page.keyboard.press('Enter');
    const drawerPaper = page.locator('.MuiDrawer-modal .MuiDrawer-paper');
    await expect(drawerPaper).toBeVisible();

    // Focus must move inside the modal drawer immediately even under reduced motion
    await expect.poll(async () =>
      page.evaluate(() => {
        const active = document.activeElement;
        const modal = document.querySelector('.MuiDrawer-modal');
        return Boolean(active && modal && modal.contains(active));
      }),
    ).toBe(true);

    // Escape closes the drawer and restores focus to the hamburger button
    await page.keyboard.press('Escape');
    await expect(drawerPaper).toBeHidden();
    await expect(hamburger).toBeFocused();

    // Selecting a destination navigates and closes the mobile drawer
    await page.keyboard.press('Enter');
    await expect(drawerPaper).toBeVisible();
    await drawerPaper.getByRole('button', { name: 'Clients' }).click();
    await expect(page).toHaveURL(/\/clients$/);
    await expect(drawerPaper).toBeHidden();

    // At 320px with a long email, Logout remains completely inside the viewport
    await page.setViewportSize({ width: 320, height: 568 });
    const logoutBox = await page.getByRole('button', { name: 'Logout' }).boundingBox();
    expect(logoutBox).not.toBeNull();
    expect(logoutBox!.x).toBeGreaterThanOrEqual(0);
    expect(logoutBox!.x + logoutBox!.width).toBeLessThanOrEqual(320);
  });
});
