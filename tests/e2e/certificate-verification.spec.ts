import { expect, test } from '@playwright/test';
import { VerifyPage } from '../pages/VerifyPage';

test.describe('Credential Verification Flow @regression', () => {
  test('displays verified credential details for a valid certificate ID', async ({
    page,
  }) => {
    await page.route('**/api/public/certificate/NXL-DEMO-2026*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          valid: true,
          certificate: {
            id: 'demo-course-id',
            certificateId: 'NXL-DEMO-2026',
            courseTitle: 'Automated Quality Engineering & Playwright CI/CD',
            recipientName: 'Aniket Meshram',
            grade: 'A+',
            masteryPercentage: 98.4,
            issueDate: '2026-12-01T00:00:00.000Z',
            level: 'Advanced',
            duration: '4 Weeks',
            topic: 'Software Testing',
            registryUrl: 'https://nexlearn.ai/certificate/demo-course-id',
          },
        }),
      });
    });

    const verifyPage = new VerifyPage(page);
    await verifyPage.goto();
    await verifyPage.verifyCertificate('NXL-DEMO-2026');

    await expect(
      page.getByText(/OFFICIAL ACADEMIC CREDENTIAL VERIFIED/i)
    ).toBeVisible();
    await expect(page.getByText('STATUS: VALID')).toBeVisible();
    await expect(page.getByText('Aniket Meshram')).toBeVisible();
    await expect(page.getByText('NXL-DEMO-2026')).toBeVisible();
    await expect(
      page.getByRole('link', { name: /View Official Certificate/i })
    ).toHaveAttribute('href', '/certificate/demo-course-id');
  });

  test('shows clear error notification for an unknown certificate ID', async ({
    page,
  }) => {
    await page.route('**/api/public/certificate/NXL-INVALID-9999*', async (route) => {
      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({
          valid: false,
          error: 'Certificate record not found or course requirement not yet satisfied.',
        }),
      });
    });

    const verifyPage = new VerifyPage(page);
    await verifyPage.goto();
    await verifyPage.verifyCertificate('NXL-INVALID-9999');

    await expect(
      page.getByText(/Certificate record not found/i)
    ).toBeVisible();
  });
});
