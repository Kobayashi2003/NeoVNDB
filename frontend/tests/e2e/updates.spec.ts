import { expect, test } from './fixtures';

test('user menu, legacy redirects, and clean separation between Collections and Updates', async ({
  page,
  user,
}) => {
  const list = (await (
    await user.call('POST', '/collections', { type: 'p', name: 'Studios' })
  ).json()) as { id: number };
  await user.call('POST', `/collections/${list.id}/marks/add`, { items: ['p24'] });

  // Legacy /u -> /u/collections and /u/[id] -> /u/collections/[id] (preserving query).
  await page.goto('/u');
  await expect(page).toHaveURL(/\/u\/collections$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Collections' })).toBeVisible();
  // Collections stays clean without injected Updates links.
  await expect(page.locator('main a[href^="/u/updates"]')).toHaveCount(0);

  await page.goto(`/u/${list.id}?sort=added`);
  await expect(page).toHaveURL(new RegExp(`/u/collections/${list.id}\\?sort=added$`));
  await expect(page.locator('main a[href^="/u/updates"]')).toHaveCount(0);

  // Legacy /u/updates?list= and ?source= redirect to /u/updates/[scope].
  await page.goto(`/u/updates?list=${list.id}&view=recent`);
  await expect(page).toHaveURL(new RegExp(`/u/updates/${list.id}\\?view=recent$`));

  await page.goto('/u/updates?source=p&target=r');
  await expect(page).toHaveURL(/\/u\/updates\/p\?target=r$/);

  // User menu shows the renamed entries and the Updates link.
  await page.getByRole('button', { name: user.name }).click();
  await expect(page.locator('header a[href="/u/collections"]')).toHaveText('Collections');
  await expect(page.locator('header a[href="/u/ratings"]')).toHaveText('Ratings');
  await expect(page.locator('header a[href="/u/dashboard"]')).toHaveText('Dashboard');
  await expect(page.locator('header a[href="/u/updates"]')).toHaveText('Updates');
});

test('updates index page and dedicated feeds track producers, VNs, and traits without remounting the sidebar', async ({
  page,
  member: user,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });

  const prod = (await (
    await user.call('POST', '/collections', { type: 'p', name: 'Favorite studios' })
  ).json()) as { id: number };
  await user.call('POST', `/collections/${prod.id}/marks/add`, { items: ['p24'] });

  const vnCol = (await (
    await user.call('POST', '/collections', { type: 'v', name: 'Followed VNs' })
  ).json()) as { id: number };
  await user.call('POST', `/collections/${vnCol.id}/marks/add`, { items: ['v17'] });

  const traitCol = (await (
    await user.call('POST', '/collections', { type: 'i', name: 'Hair traits' })
  ).json()) as { id: number };
  await user.call('POST', `/collections/${traitCol.id}/marks/add`, { items: ['i4'] });

  // Open the /u/updates index page and navigate into a specific feed.
  await page.goto('/u/updates');
  await expect(page.getByRole('heading', { level: 1, name: 'Updates' })).toBeVisible();
  await expect(page.locator('main a[href="/u/updates/p"]')).toBeVisible();
  await page.locator(`main a[href="/u/updates/${prod.id}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/u/updates/${prod.id}$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Favorite studios' })).toBeVisible();
  await expect(page.getByRole('link', { name: /View collection/ })).toHaveAttribute(
    'href',
    `/u/collections/${prod.id}`,
  );

  // Stamp the sidebar DOM element so we prove switching feeds never remounts it.
  const nav = page.getByRole('navigation', { name: 'Update sources' });
  await nav.evaluate(el => el.setAttribute('data-same-sidebar', '1'));

  // Switch to Recent view -> shows month-grouped VNs with clickable producer attribution.
  await page.getByRole('radio', { name: 'Recent' }).click();
  await expect(page).toHaveURL(/view=recent/);
  await expect(page.locator('[data-virtual-timeline]')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Pages' })).toHaveCount(0);
  await expect(page.locator('[data-results] h2').first()).toBeVisible();
  await expect(page.locator('[data-results] a[href="/p24"]').first()).toBeVisible();

  // Switch to Releases target tab -> release rows link to both release and VN.
  await page.getByRole('tab', { name: 'Releases' }).click();
  await expect(page).toHaveURL(/target=r/);
  await expect(page.locator('[data-results] a[href^="/r"]').first()).toBeVisible();
  await expect(page.locator('[data-results] a[href^="/v"]').first()).toBeVisible();

  // Multi-year feed renders the right-edge Year Scrubber; jumping to the oldest
  // year fetches its chunk directly via offset and lands on that year's section.
  const scrubber = page.getByRole('navigation', { name: 'Jump to year' });
  await expect(scrubber).toBeVisible();
  const oldestBtn = scrubber.locator('button[data-bucket-key]').last();
  const oldestKey = (await oldestBtn.getAttribute('data-bucket-key'))!;
  expect(oldestKey).toMatch(/^\d{4}$/);

  const jumped = page.waitForResponse(res => {
    if (!res.url().includes('/vndbserve/updates') || res.request().method() !== 'POST')
      return false;
    try {
      const body = JSON.parse(res.request().postData() ?? '{}') as { offset?: number };
      return typeof body.offset === 'number' && body.offset > 0;
    } catch {
      return false;
    }
  });
  await oldestBtn.click();
  await jumped;
  await expect(oldestBtn).toHaveAttribute('aria-current', 'true');
  await expect(
    page.locator('[data-virtual-timeline] h2', { hasText: new RegExp(`^${oldestKey}`) }).first(),
  ).toBeVisible();

  // No horizontal overflow with the right-edge Year Scrubber mounted.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  // Switch via left sidebar to Followed VNs -> Related VNs.
  await nav.getByRole('link', { name: /Followed VNs/ }).click();
  await expect(page).toHaveURL(new RegExp(`/u/updates/${vnCol.id}$`));
  await expect(nav).toHaveAttribute('data-same-sidebar', '1');
  await page.getByRole('tab', { name: 'Related VNs' }).click();
  await page.getByRole('radio', { name: 'Recent' }).click();
  await expect(page.locator('[data-results] a[href="/v17"]').first()).toBeVisible();

  // Switch via left sidebar to Hair traits -> Characters (Newly added & Recent VN).
  await nav.getByRole('link', { name: /Hair traits/ }).click();
  await expect(page).toHaveURL(new RegExp(`/u/updates/${traitCol.id}$`));
  await expect(nav).toHaveAttribute('data-same-sidebar', '1');
  await expect(page.locator('[data-results] a[href^="/c"]').first()).toBeVisible();
  await page.getByRole('radio', { name: 'Recent VN' }).click();
  await expect(page).toHaveURL(/view=recent_vn/);
  await expect(page.locator('[data-results] a[href^="/c"]').first()).toBeVisible();
});

test('updates uses the toolbar Jump-to-Year menu on narrow phones without overflow', async ({
  page,
  member: user,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const prod = (await (
    await user.call('POST', '/collections', { type: 'p', name: 'Phone studios' })
  ).json()) as { id: number };
  await user.call('POST', `/collections/${prod.id}/marks/add`, { items: ['p24'] });

  await page.goto(`/u/updates/${prod.id}?target=r&view=recent`);
  await expect(page.locator('[data-virtual-timeline]')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Jump to year' })).toBeHidden();

  const yearPicker = page.getByRole('button', { name: /^Jump to year:/ });
  await expect(yearPicker).toBeVisible();
  await yearPicker.click();

  const targetOption = yearPicker.locator('..').locator('button[aria-pressed]').last();
  await expect(targetOption).toBeVisible();
  const chosenYear = ((await targetOption.locator('span.truncate').textContent()) ?? '').trim();
  expect(chosenYear).toMatch(/^\d{4}$/);

  await targetOption.click();
  await expect(
    page.locator('[data-virtual-timeline] h2', { hasText: new RegExp(`^${chosenYear}`) }).first(),
  ).toBeVisible();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});
