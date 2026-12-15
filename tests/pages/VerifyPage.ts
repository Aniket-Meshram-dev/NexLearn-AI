import { expect, type Locator, type Page } from '@playwright/test';

export class VerifyPage {
  readonly page: Page;
  readonly searchInput: Locator;
  readonly verifyButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.searchInput = page.getByPlaceholder(/Enter Registry ID/i);
    this.verifyButton = page.getByRole('button', { name: /Verify/i }).first();
  }

  async goto(certId?: string) {
    const path = certId ? `/verify?id=${encodeURIComponent(certId)}` : '/verify';
    await this.page.goto(path, { waitUntil: 'networkidle' });
    await expect(this.searchInput).toBeVisible();
  }

  async verifyCertificate(certId: string) {
    await this.searchInput.fill(certId);
    await expect(this.verifyButton).toBeEnabled();
    await this.verifyButton.click();
  }
}
