import { expect, test } from '@playwright/test';

test.describe('Landing Page & Navigation @smoke', () => {
  test('renders hero section, quick generator bar, and zero uncaught page errors', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/', { waitUntil: 'domcontentloaded' });

    await expect(
      page.getByRole('heading', { name: /Autonomous AI Course Engines/i })
    ).toBeVisible();

    const promptInput = page.getByPlaceholder(/What do you want to learn\?/i);
    await expect(promptInput).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Synthesize Course/i })
    ).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('unauthenticated course synthesis redirects to registration with callbackUrl', async ({
    page,
  }) => {
    await page.goto('/', { waitUntil: 'networkidle' });

    const promptInput = page.getByPlaceholder(/What do you want to learn\?/i);
    await promptInput.fill('Distributed Consensus Raft');
    await page.getByRole('button', { name: /Synthesize Course/i }).click();

    await expect(page).toHaveURL(/\/register\?callbackUrl=/, { timeout: 25_000 });
    const currentUrl = new URL(page.url());
    expect(currentUrl.pathname).toBe('/register');
    expect(currentUrl.searchParams.get('callbackUrl')).toBe(
      '/generate?topic=Distributed%20Consensus%20Raft'
    );
  });

  test('landing page has no horizontal overflow on mobile viewport @responsive', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    await expect(
      page.getByRole('heading', { name: /Autonomous AI Course Engines/i })
    ).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth + 2
    );
    expect(hasHorizontalOverflow).toBe(false);
  });
});
