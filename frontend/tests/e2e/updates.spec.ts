import { expect, test } from './fixtures';

test('user menu order, legacy redirects, and bidirectional Collections <-> Updates links', async ({
  page,
  user,
}) => {
  const list = (await (
    await user.call('POST', '/collections', { type: 'p', name: 'Studios' })
  ).json()) as { id: number };
  await user.call('POST', `/collections/${list.id}/marks/add`, { items: ['p24'] });

  const charList = (await (
    await user.call('POST', '/collections', { type: 'c', name: 'Fav chars' })
  ).json()) as { id: number };

  // Legacy /u -> /u/collections and /u/[id] -> /u/collections/[id] (preserving query).
  await page.goto('/u');
  await expect(page).toHaveURL(/\/u\/collections$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Collections' })).toBeVisible();

  // Collections index links cleanly to Updates (header, trackable type, trackable row),
  // while non-trackable Character collections do not get an Updates link.
  await expect(page.locator('main a[href="/u/updates"]').first()).toBeVisible();
  await expect(page.locator('main a[href="/u/updates/p"]')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Track updates for Studios' })).toHaveAttribute(
    'href',
    `/u/updates/${list.id}`,
  );
  await expect(page.getByRole('link', { name: 'Track updates for Fav chars' })).toHaveCount(0);

  // Single trackable collection links directly to its Updates feed (and sidebar footer links to /u/updates).
  await page.goto(`/u/${list.id}?sort=added`);
  await expect(page).toHaveURL(new RegExp(`/u/collections/${list.id}\\?sort=added$`));
  await expect(page.getByRole('link', { name: 'View updates' })).toHaveAttribute(
    'href',
    `/u/updates/${list.id}`,
  );
  // Non-trackable collection hides "View updates".
  await page.goto(`/u/collections/${charList.id}`);
  await expect(page.getByRole('link', { name: 'View updates' })).toHaveCount(0);

  // Legacy /u/updates?list= and ?source= redirect to /u/updates/[scope],
  // and Updates links back to Collections on both single-list and all-type feeds.
  await page.goto(`/u/updates?list=${list.id}&view=recent`);
  await expect(page).toHaveURL(new RegExp(`/u/updates/${list.id}\\?view=recent$`));
  await expect(page.getByRole('link', { name: 'View collection' })).toHaveAttribute(
    'href',
    `/u/collections/${list.id}`,
  );

  await page.goto('/u/updates?source=p&target=r');
  await expect(page).toHaveURL(/\/u\/updates\/p\?target=r$/);
  await expect(page.getByRole('link', { name: 'Collections' }).first()).toHaveAttribute(
    'href',
    '/u/collections',
  );

  // Updates index links back to Collections in header and per-collection row.
  await page.goto('/u/updates');
  await expect(page.locator('main a[href="/u/collections"]').first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open collection Studios' })).toHaveAttribute(
    'href',
    `/u/collections/${list.id}`,
  );

  // User menu places Updates directly below Collections.
  await page.getByRole('button', { name: user.name }).click();
  const menuHrefs = await page
    .locator('header a[href^="/u/"]')
    .evaluateAll(els => els.map(el => [el.getAttribute('href'), el.textContent?.trim()]));
  expect(menuHrefs).toEqual([
    ['/u/collections', 'Collections'],
    ['/u/updates', 'Updates'],
    ['/u/ratings', 'Ratings'],
    ['/u/dashboard', 'Dashboard'],
  ]);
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

  // No horizontal overflow with the right-edge Year Scrubber mounted, Select
  // stays floating inside the stuck StickyBar island even after jumping far down,
  // and the Year Scrubber floats centered with generous vertical separation below Select.
  const stuckBar = page.locator('main div[data-stuck="true"]').first();
  await expect(stuckBar).toBeVisible();
  const selectIsland = stuckBar.locator('[data-island]').last();
  await expect(selectIsland.locator('button[data-select]')).toBeVisible();
  const selectBox = (await selectIsland.boundingBox())!;
  const scrubberBox = (await scrubber.boundingBox())!;
  expect(scrubberBox.y - (selectBox.y + selectBox.height)).toBeGreaterThanOrEqual(40);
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
  const landedHeading = page
    .locator('[data-virtual-timeline] h2', { hasText: new RegExp(`^${chosenYear}`) })
    .first();
  await expect(landedHeading).toBeVisible();
  // Landing heading must clear the sticky site header on window-scrolled phones.
  const headerBox = (await page.locator('header').first().boundingBox())!;
  const headingBox = (await landedHeading.boundingBox())!;
  expect(headingBox.y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height - 1);

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

test('scrolling across virtual timeline chunk boundaries neither remounts visible cards nor oscillates', async ({
  page,
  member: user,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });

  const prod = (await (
    await user.call('POST', '/collections', { type: 'p', name: 'Many studios' })
  ).json()) as { id: number };
  // Prolific producers spanning decades of releases so chunk 0 -> 1 -> 2 scroll
  // boundaries (with sparse 1-2 card months) are exercised on real data.
  await user.call('POST', `/collections/${prod.id}/marks/add`, {
    items: ['p24', 'p13', 'p4', 'p14', 'p20'],
  });

  await page.goto(`/u/updates/${prod.id}?view=recent`);
  await expect(page.locator('[data-virtual-timeline]')).toBeVisible();
  await expect(page.locator('[data-entry-index="0"]')).toBeVisible();

  // Scroll to the tail of chunk 0 so chunk 1 enters the mount window and merges.
  const tailOfChunk0 = page.locator('[data-entry-index="23"]');
  await tailOfChunk0.evaluate(el => el.scrollIntoView({ block: 'center' }));
  const chunk1Card = page.locator('[data-entry-index="26"]');
  await expect(chunk1Card).toBeVisible();

  // Stamp the live DOM element in chunk 1 before chunk 0 unmounts.
  await chunk1Card.evaluate(el => el.setAttribute('data-same-card', '1'));

  const scrollBy = (delta: number) =>
    page.evaluate(dy => {
      const box = document.querySelector<HTMLElement>('[data-scroll-top]');
      if (box && getComputedStyle(box).overflowY !== 'visible') box.scrollTop += dy;
      else window.scrollBy(0, dy);
    }, delta);

  const measureStability = () =>
    page.evaluate(
      () =>
        new Promise<{ minTop: number; maxTop: number; spacerFlips: number }>(resolve => {
          const box = document.querySelector<HTMLElement>('[data-scroll-top]');
          const useBox = !!box && getComputedStyle(box).overflowY !== 'visible';
          const readTop = () => (useBox ? box!.scrollTop : window.scrollY);
          let minTop = readTop();
          let maxTop = minTop;
          let lastSpacer = !!document.querySelector('[data-spacer="top"]');
          let spacerFlips = 0;
          let frames = 0;
          const step = () => {
            const top = readTop();
            if (top < minTop) minTop = top;
            if (top > maxTop) maxTop = top;
            const hasSpacer = !!document.querySelector('[data-spacer="top"]');
            if (hasSpacer !== lastSpacer) {
              spacerFlips++;
              lastSpacer = hasSpacer;
            }
            if (++frames >= 15) resolve({ minTop, maxTop, spacerFlips });
            else requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        }),
    );

  // Keep scrolling past the unmount overscan band until chunk 0 is replaced by
  // the top spacer while chunk 1 remains mounted.
  for (let i = 0; i < 20; i++) {
    if ((await page.locator('[data-spacer="top"]').count()) > 0) break;
    await scrollBy(350);
    await page.waitForTimeout(80);
  }
  await expect(page.locator('[data-spacer="top"]')).toBeVisible();
  // The stamped card in chunk 1 must stay mounted (same DOM node, no remount flash).
  await expect(page.locator('[data-entry-index="26"]')).toHaveAttribute('data-same-card', '1');

  // With hands off the mouse right after chunk 0 unmounts, verify zero oscillation.
  const downStability = await measureStability();
  expect(downStability.spacerFlips).toBe(0);
  expect(downStability.maxTop - downStability.minTop).toBeLessThanOrEqual(1);

  // Scroll back up until chunk 0 remounts: chunk 1's stamped card must STILL
  // stay mounted and show zero oscillation.
  for (let i = 0; i < 20; i++) {
    if ((await page.locator('[data-spacer="top"]').count()) === 0) break;
    await scrollBy(-350);
    await page.waitForTimeout(80);
  }
  await expect(page.locator('[data-spacer="top"]')).toHaveCount(0);
  await expect(page.locator('[data-entry-index="26"]')).toHaveAttribute('data-same-card', '1');

  const upStability = await measureStability();
  expect(upStability.spacerFlips).toBe(0);
  expect(upStability.maxTop - upStability.minTop).toBeLessThanOrEqual(1);
});
