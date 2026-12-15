import { expect, type Locator, type Page } from '@playwright/test';

export class LoginPage {
  readonly page: Page;
  readonly heading: Locator;
  readonly emailInput: Locator;
  readonly passwordInput: Locator;
  readonly submitButton: Locator;
  readonly googleButton: Locator;
  readonly errorAlert: Locator;
  readonly forgotPasswordLink: Locator;
  readonly registerLink: Locator;

  constructor(page: Page) {
    this.page = page;
    this.heading = page.getByRole('heading', { name: /Welcome Back/i });
    this.emailInput = page.locator('input[type="email"]');
    this.passwordInput = page.locator('input[type="password"]');
    this.submitButton = page.locator('button[type="submit"]');
    this.googleButton = page.getByRole('button', { name: /Continue with Google/i });
    this.errorAlert = page.locator('.alert-danger');
    this.forgotPasswordLink = page.getByRole('link', { name: /Forgot password\?/i });
    this.registerLink = page.getByRole('link', { name: /Create one/i });
  }

  async goto(callbackUrl?: string) {
    const path = callbackUrl
      ? `/login?callbackUrl=${encodeURIComponent(callbackUrl)}`
      : '/login';
    await this.page.goto(path, { waitUntil: 'networkidle' });
    await expect(this.heading).toBeVisible();
  }

  async loginWithCredentials(email: string, password: string) {
    await this.emailInput.fill(email);
    await this.passwordInput.fill(password);
    await this.submitButton.click();
  }
}
