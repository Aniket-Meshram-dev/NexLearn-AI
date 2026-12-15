import { expect, type Locator, type Page } from '@playwright/test';

export class DiscoverPage {
  readonly page: Page;
  readonly heroHeading: Locator;
  readonly searchInput: Locator;
  readonly searchSubmitButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.heroHeading = page.getByRole('heading', {
      name: /Explore Pathways or/i,
    });
    this.searchInput = page.getByPlaceholder(
      /Search curricula or type any skill to synthesize/i
    );
    this.searchSubmitButton = page.locator('form button[type="submit"]');
  }

  async goto() {
    await this.page.goto('/discover', { waitUntil: 'networkidle' });
    await expect(this.heroHeading).toBeVisible();
  }

  async searchFor(query: string) {
    await this.searchInput.fill(query);
  }

  async selectCategory(label: string) {
    await this.page.getByRole('button', { name: new RegExp(label, 'i') }).first().click();
  }
}
