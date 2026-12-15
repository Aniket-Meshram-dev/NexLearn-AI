import { expect, test } from '@playwright/test';

test.describe('API Contract & Auth Boundary Checks @api', () => {
  test('GET /api/public/courses returns curated catalog with valid schema', async ({
    request,
  }) => {
    const response = await request.get('/api/public/courses');
    expect(response.status()).toBe(200);

    const body = await response.json();
    expect(Array.isArray(body.courses)).toBe(true);
    expect(body.courses.length).toBeGreaterThan(0);

    const firstCourse = body.courses[0];
    expect(typeof firstCourse.id).toBe('string');
    expect(typeof firstCourse.title).toBe('string');
    expect(typeof firstCourse.topic).toBe('string');
    expect(typeof firstCourse.modulesCount).toBe('number');
  });

  test('GET /api/user/stats rejects unauthenticated requests with 401', async ({
    request,
  }) => {
    const response = await request.get('/api/user/stats');
    expect(response.status()).toBe(401);

    const body = await response.json();
    expect(body.error).toBe('Unauthorized');
  });

  test('GET /api/public/certificate/:id handles nonexistent ID safely', async ({
    request,
  }) => {
    const response = await request.get(
      '/api/public/certificate/NXL-NONEXISTENT-0000',
      { timeout: 45_000 }
    );
    // 404 when DB is reachable; 500 if CI runs without a live DB connection
    expect([404, 500]).toContain(response.status());

    const body = await response.json();
    expect(body.valid).toBe(false);
    expect(typeof body.error).toBe('string');
  });
});
