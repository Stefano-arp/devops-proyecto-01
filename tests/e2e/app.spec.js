const { test, expect } = require('@playwright/test');

test.describe('Flujo E2E Integral: Backend + Frontend (Register, Login, CRUD Users)', () => {
  test('verifica endpoints backend de salud y protección de rutas', async ({ request }) => {
    const health = await request.get('/api/health');
    expect(health.status()).toBe(200);
    const healthBody = await health.json();
    expect(healthBody.statusCode).toBe(200);
    expect(healthBody.data[0].message).toBe('API operativa');

    const unauth = await request.get('/api/users');
    expect(unauth.status()).toBe(401);
  });

  test('permite registrarse, cerrar sesión, validar login fallido, iniciar sesión y ejecutar CRUD de usuarios', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('auth-view')).toBeVisible();

    await page.getByTestId('tab-register').click();
    await page.getByTestId('register-username').fill('e2e_admin');
    await page.getByTestId('register-email').fill('e2e_admin@devops.test');
    await page.getByTestId('register-password').fill('Secret123!');
    await page.getByTestId('register-role').selectOption('admin');
    await page.getByTestId('register-submit').click();

    await expect(page.getByTestId('dashboard-view')).toBeVisible();
    await expect(page.getByTestId('current-user-name')).toContainText('e2e_admin');
    await expect(page.getByTestId('current-user-role')).toHaveText('admin');

    await page.getByTestId('logout-btn').click();
    await expect(page.getByTestId('auth-view')).toBeVisible();

    await page.getByTestId('login-identifier').fill('e2e_admin@devops.test');
    await page.getByTestId('login-password').fill('Incorrecta999');
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('auth-error')).toBeVisible();
    await expect(page.getByTestId('auth-error')).toContainText('Credenciales inválidas');

    await page.getByTestId('login-password').fill('Secret123!');
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('dashboard-view')).toBeVisible();

    await page.getByTestId('open-create-user-btn').click();
    await expect(page.getByTestId('user-modal')).toBeVisible();
    await page.getByTestId('user-username').fill('carlos_qa');
    await page.getByTestId('user-email').fill('carlos@devops.test');
    await page.getByTestId('user-password').fill('ClaveSegura123');
    await page.getByTestId('user-role').selectOption('user');
    await page.getByTestId('user-submit').click();

    await expect(page.getByTestId('user-modal')).toBeHidden();
    const row = page.locator('tbody tr', { hasText: 'carlos_qa' });
    await expect(row).toBeVisible();
    await expect(row).toContainText('carlos@devops.test');

    await page.reload();
    await expect(page.getByTestId('dashboard-view')).toBeVisible();
    await expect(page.locator('tbody tr', { hasText: 'carlos_qa' })).toBeVisible();

    await page.getByTestId('users-search').fill('carlos_qa');
    await expect(page.locator('tbody tr')).toHaveCount(1);
    await page.getByTestId('users-search').fill('');

    await page.locator('tbody tr', { hasText: 'carlos_qa' }).locator('button[data-action="edit"]').click();
    await expect(page.getByTestId('user-modal')).toBeVisible();
    await page.getByTestId('user-username').fill('carlos_actualizado');
    await page.getByTestId('user-email').fill('carlos.edit@devops.test');
    await page.getByTestId('user-role').selectOption('admin');
    await page.getByTestId('user-submit').click();

    const updatedRow = page.locator('tbody tr', { hasText: 'carlos_actualizado' });
    await expect(updatedRow).toBeVisible();
    await expect(updatedRow).toContainText('carlos.edit@devops.test');
    await expect(updatedRow).toContainText('admin');

    await updatedRow.locator('button[data-action="delete"]').click();
    await expect(page.locator('tbody tr', { hasText: 'carlos_actualizado' })).toHaveCount(0);
  });
});
