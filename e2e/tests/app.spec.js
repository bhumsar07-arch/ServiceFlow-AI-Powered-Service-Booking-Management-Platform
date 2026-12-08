import { expect, request, test } from '@playwright/test';

const PASSWORD = process.env.E2E_PASSWORD;
const ACCOUNTS = {
  customer: 'customer@serviceflow.demo',
  provider: 'provider@serviceflow.demo',
  admin: 'admin@serviceflow.demo',
};

test.beforeAll(() => {
  if (!PASSWORD) throw new Error('Set SEED_DEMO_PASSWORD in backend/.env or E2E_PASSWORD');
});

async function login(page, who) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(ACCOUNTS[who]);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  // Login redirects away from /login once the session cookie is set.
  await expect(page).not.toHaveURL(/\/login$/);
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();
}

/** An API client logged in as one of the demo users (cookies + CSRF header, like the browser). */
async function apiAs(who, baseURL) {
  const ctx = await request.newContext({ baseURL });
  const res = await ctx.post('/api/v1/auth/login', { data: { email: ACCOUNTS[who], password: PASSWORD } });
  expect(res.status()).toBe(200);
  const { cookies } = await ctx.storageState();
  const csrf = decodeURIComponent(cookies.find((c) => c.name === 'sf_csrf').value);
  return { ctx, csrf };
}

test('public visitor can search providers and see a profile', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Trusted home services/ })).toBeVisible();
  await page.getByRole('link', { name: 'Find a pro' }).first().click();
  await expect(page.getByRole('heading', { name: 'Find a professional' })).toBeVisible();
  const firstProvider = page.locator('a[href^="/providers/"]').first();
  await expect(firstProvider).toBeVisible();
  await firstProvider.click();
  await expect(page.getByRole('heading', { name: 'Book this provider' })).toBeVisible();
  await expect(page.getByText('Log in').first()).toBeVisible();
});

test('customer books a slot, sees it pending, then cancels it', async ({ page }) => {
  await login(page, 'customer');
  await page.goto('/providers');
  await page.locator('a[href^="/providers/"]').first().click();

  await page.locator('input[type="radio"]').first().check();
  const slot = page.locator('button', { hasText: /\d{1,2}:\d{2}/ }).first();
  await expect(slot).toBeVisible();
  await slot.click();
  await page.getByPlaceholder('What needs doing?').fill('Playwright test booking');
  await page.getByRole('button', { name: /Request booking/ }).click();

  await expect(page.getByText('Booking requested.')).toBeVisible();
  await expect(page.getByText('Pending', { exact: true }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Cancel request' }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('Testing cancellation');
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText('Cancelled', { exact: true }).first()).toBeVisible();
});

test('provider sees a live notification when a customer books', async ({ page, baseURL }) => {
  await login(page, 'provider');
  await page.goto('/provider');
  await expect(page.getByRole('heading', { name: /Welcome,/ })).toBeVisible();

  // The customer books through the API while the provider's browser is open.
  const { ctx, csrf } = await apiAs('customer', baseURL);
  const providerProfile = await page.evaluate(() => fetch('/api/v1/providers/profile').then((r) => r.json()));
  const providerId = providerProfile.data.id;
  const services = (await (await ctx.get(`/api/v1/providers/${providerId}/services`)).json()).data;
  const slots = (await (await ctx.get(`/api/v1/providers/${providerId}/slots`)).json()).data;
  const booked = await ctx.post('/api/v1/bookings', {
    headers: { 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
    data: { slotId: slots[0].id, serviceId: services[0].service.id },
  });
  expect(booked.status()).toBe(201);
  const bookingId = (await booked.json()).data.id;

  // The toast arrives over Server-Sent Events, without reloading the page.
  await expect(page.getByText('New booking request').first()).toBeVisible({ timeout: 10_000 });

  // Provider accepts from the booking page.
  await page.goto(`/bookings/${bookingId}`);
  await page.getByRole('button', { name: 'Accept' }).click();
  await expect(page.getByText('Confirmed', { exact: true }).first()).toBeVisible();

  // Clean up so the slot is free for the next run.
  const cancel = await ctx.post(`/api/v1/bookings/${bookingId}/cancel`, { headers: { 'X-CSRF-Token': csrf }, data: { reason: 'e2e cleanup' } });
  expect(cancel.status()).toBe(200);
  await ctx.dispose();
});

test('admin dashboard loads and customers cannot open admin pages', async ({ page }) => {
  await login(page, 'admin');
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Platform overview' })).toBeVisible();
  await expect(page.getByText('New bookings, last 30 days')).toBeVisible();
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('link', { name: 'Sign up' })).toBeVisible(); // logged out

  await login(page, 'customer');
  await page.goto('/admin');
  await expect(page.getByText('You do not have access to this page')).toBeVisible();
});
