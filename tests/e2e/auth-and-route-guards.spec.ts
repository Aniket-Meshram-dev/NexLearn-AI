import { expect, test } from '@playwright/test';
import { LoginPage } from '../pages/LoginPage';

test.describe('Authentication & Route Protection @smoke', () => {
  const loginGuardedRoutes = ['/dashboard', '/reports', '/settings'];

  for (const route of loginGuardedRoutes) {
    test(`redirects unauthenticated visitor from ${route} to /login`, async ({
      page,
    }) => {
      await page.goto(route, { waitUntil: 'domcontentloaded' });

      await expect(page).toHaveURL(/\/login/, { timeout: 30_000 });
      const currentUrl = new URL(page.url());
      expect(currentUrl.pathname).toBe('/login');
      expect(currentUrl.searchParams.get('callbackUrl')).toContain(route);
    });
  }

  test('redirects unauthenticated visitor from /generate to auth gate with callbackUrl', async ({
    page,
  }) => {
    await page.goto('/generate', { waitUntil: 'domcontentloaded' });

    // In production builds, NextAuth middleware redirects to /login; in dev fallback, AppLayout routes to /register
    await expect(page).toHaveURL(/\/(login|register)\?callbackUrl=/, {
      timeout: 30_000,
    });
    const currentUrl = new URL(page.url());
    expect(['/login', '/register']).toContain(currentUrl.pathname);
    expect(currentUrl.searchParams.get('callbackUrl')).toContain('/generate');
  });

  test('displays error banner when credentials authentication fails', async ({
    page,
  }) => {
    // Stub NextAuth providers, CSRF, and credentials callback so negative-path UI testing stays deterministic without DB state
    await page.route('**/api/auth/providers*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          credentials: {
            id: 'credentials',
            name: 'credentials',
            type: 'credentials',
            signinUrl: 'http://localhost:3000/api/auth/signin/credentials',
            callbackUrl: 'http://localhost:3000/api/auth/callback/credentials',
          },
        }),
      });
    });

    await page.route('**/api/auth/csrf*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ csrfToken: 'test-csrf-token' }),
      });
    });

    await page.route('**/api/auth/callback/credentials*', async (route) => {
      const origin = new URL(route.request().url()).origin;
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({
          url: `${origin}/login?error=Invalid%20email%20or%20password`,
        }),
      });
    });

    const loginPage = new LoginPage(page);
    await loginPage.goto('/dashboard');

    await expect(loginPage.googleButton).toBeVisible();
    await expect(loginPage.forgotPasswordLink).toBeVisible();

    await loginPage.loginWithCredentials('invalid-user@example.com', 'WrongPass123!');

    await expect(loginPage.errorAlert).toBeVisible();
    await expect(loginPage.errorAlert).toContainText(/Invalid email or password/i);
  });

  test('authenticates real demo user when CI credentials are provided', async ({
    page,
  }) => {
    const email = process.env.TEST_USER_EMAIL;
    const password = process.env.TEST_USER_PASSWORD;

    test.skip(
      !email || !password,
      'Set TEST_USER_EMAIL and TEST_USER_PASSWORD to run live authenticated dashboard flow'
    );

    const loginPage = new LoginPage(page);
    await loginPage.goto('/dashboard');
    await loginPage.loginWithCredentials(email!, password!);

    await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });
  });
});
