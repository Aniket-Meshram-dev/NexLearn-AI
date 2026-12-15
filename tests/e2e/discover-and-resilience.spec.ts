import { expect, test } from '@playwright/test';
import { DiscoverPage } from '../pages/DiscoverPage';

test.describe('Course Discovery & Network Resilience @regression', () => {
  test.beforeEach(async ({ page }) => {
    // Provide an authenticated NextAuth session stub so AppLayout renders /discover in isolated CI runs
    await page.route('**/api/auth/session*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            id: 'e2e-scholar-1',
            name: 'E2E Test Scholar',
            email: 'e2e@nexlearn.local',
          },
          expires: '2099-01-01T00:00:00.000Z',
        }),
      });
    });
  });

  test('renders curated catalog and filters courses via search', async ({
    page,
  }) => {
    const discoverPage = new DiscoverPage(page);
    await discoverPage.goto();

    // Wait for initial public catalog load
    await expect(
      page.getByText(/Generative AI & Transformer Architectures/i).first()
    ).toBeVisible();

    await discoverPage.searchFor('Rust');
    await expect(
      page.getByText(/Systems Programming in Rust & Memory Safety/i).first()
    ).toBeVisible();
  });

  test('handles upstream 500 API failure gracefully without crashing the UI', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/api/public/courses*', async (route) => {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Simulated upstream database outage' }),
      });
    });

    const discoverPage = new DiscoverPage(page);
    await discoverPage.goto();

    // Page shell & search controls stay interactive instead of crashing to an error boundary
    await expect(discoverPage.heroHeading).toBeVisible();
    await expect(discoverPage.searchInput).toBeEnabled();
    expect(pageErrors).toEqual([]);
  });
});
