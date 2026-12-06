import { expect, test } from '@playwright/test';

test("a voice actor's page opens on the works they voiced in", async ({ page }) => {
  // Maeda Konomi has no other credits, so there is no Credited on tab.
  await page.goto('/s1491');
  const tabs = page.getByRole('tab');
  await expect(tabs).toHaveText([/^Voiced in/, /^Voiced characters/]);
  await expect(page.locator('[data-results] a[href^="/v"]').first()).toBeVisible();
  await tabs.filter({ hasText: /^Voiced characters/ }).click();
  await expect(page.locator("[data-results] a[href='/c521']")).toBeVisible();
});

test("credits and voice work are both on a person's page", async ({ page }) => {
  // Tomonaga Akane sang for a few works and voiced in hundreds: the voice
  // work comes first, the credits after it.
  await page.goto('/s83');
  const tabs = page.getByRole('tab');
  await expect(tabs).toHaveText([/^Voiced in\s*[\d,]+/, /^Voiced characters/, /^Credited on/]);
  const works = Number((await tabs.first().textContent())!.replace(/\D/g, ''));
  const credited = Number((await tabs.last().textContent())!.replace(/\D/g, ''));
  expect(works).toBeGreaterThan(credited);
});

// A trait can itself be a spoiler for a character: Death is one for most who
// carry it. At the default spoiler level they are left off its list.
test("a trait's page leaves out those for whom it is a spoiler", async ({ page, request }) => {
  const count = async (q: string) =>
    (
      (await (await request.get(`/vndbserve/character?fields=id&limit=1&${q}`)).json()) as {
        count: number;
      }
    ).count;
  const capped = await count('trait=i415:0');
  const all = await count('trait=i415');
  expect(capped).toBeLessThan(all);

  await page.goto('/i415');
  // A tab, or the label one tab alone is drawn as.
  const first = page.locator('a, span', { hasText: /^Including child traits\s*[\d,]+$/ }).first();
  const shown = Number((await first.textContent())!.replace(/\D/g, ''));
  expect(shown).toBe(capped);
});

test("a producer's tabs leave out the empty and the redundant", async ({ page }) => {
  // Sekai Project only publishes: no Developed, and "Developed or published"
  // would be the Published list again.
  await page.goto('/p162');
  const tabs = page.getByRole('tab');
  await expect(tabs.filter({ hasText: /^Published/ })).toHaveCount(1);
  await expect(tabs.filter({ hasText: /^Developed/ })).toHaveCount(0);
  await expect(tabs.filter({ hasText: /^Releases/ })).toHaveCount(1);
});

test("the characters view's spoiler switch closes what was opened by hand", async ({ page }) => {
  await page.goto('/v17');
  await page
    .getByRole('button', { name: /^Characters/ })
    .first()
    .click();
  const main = page.locator('main');
  const toggle = main
    .getByRole('button', { name: /Show minor spoilers|Show major spoilers|Hide spoilers/ })
    .first();
  const hidden = main.getByRole('button', { name: 'Show spoiler' });

  const before = await hidden.count();
  expect(before).toBeGreaterThan(0);
  await hidden.first().click();
  await expect(hidden).toHaveCount(before - 1);
  await toggle.click();
  await expect(hidden).toHaveCount(before);
});

test("a voice actor's voiced characters can be filtered by role", async ({ page }) => {
  await page.goto('/s83?tab=voiced');
  const roles = page.getByRole('group', { name: 'Character role' });
  await expect(roles).toBeVisible();
  await expect(roles.getByRole('link', { name: /^All/ })).toHaveAttribute('aria-current', 'page');

  const mainRole = roles.getByRole('link', { name: /^Main Character/ });
  await expect(mainRole).toBeVisible();
  const mainCount = Number((await mainRole.textContent())!.replace(/\D/g, ''));
  expect(mainCount).toBeGreaterThan(0);

  await mainRole.click();
  await expect(page).toHaveURL(
    /\/s83\?.*tab=voiced.*role=primary|\/s83\?.*role=primary.*tab=voiced/,
  );
  await expect(roles.getByRole('link', { name: /^Main Character/ })).toHaveAttribute(
    'aria-current',
    'page',
  );

  // Refine in Characters carries both the voice actor and the chosen role.
  const refine = page.getByRole('link', { name: 'Refine in Characters' });
  const refineHref = await refine.getAttribute('href');
  expect(decodeURIComponent(refineHref ?? '')).toContain('seiyuu=s83');
  expect(decodeURIComponent(refineHref ?? '')).toContain('role=primary');

  // Switching back to All clears role; switching tabs also clears role.
  await roles.getByRole('link', { name: /^All/ }).click();
  await expect(page).not.toHaveURL(/role=/);

  await roles.getByRole('link', { name: /^Main Character/ }).click();
  await expect(page).toHaveURL(/role=primary/);
  // Role pills wrap cleanly on narrow phone screens without horizontal overflow.
  await page.setViewportSize({ width: 320, height: 640 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('tab', { name: /^Voiced in/ }).click();
  await expect(page).not.toHaveURL(/role=/);
});

test('card associations link directly while keeping primary card clicks working', async ({
  page,
}) => {
  // Click the visible centre of an element covered by a stretched primary link
  // (after:inset-0), just as a reader clicking the portrait or trailing count does.
  const clickCovered = async (target: import('@playwright/test').Locator) => {
    const info = await target.evaluate(el => {
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      return {
        x,
        y,
        cardLink: hit?.getAttribute('data-card-link') ?? null,
        tag: hit?.tagName ?? null,
        href: hit?.getAttribute('href') ?? null,
      };
    });
    expect(info.cardLink, JSON.stringify(info)).toBe('true');
    await page.mouse.click(info.x, info.y);
  };

  // VN overview: character tile CV link, character portrait click, and release producer link.
  await page.goto('/v17', { waitUntil: 'networkidle' });
  await expect(page.locator('a a')).toHaveCount(0);

  const cast = page.locator('section[data-section="Characters"]');
  const cvLink = cast.locator('a[href^="/s"]').first();
  const cvHref = await cvLink.getAttribute('href');
  expect(cvHref).toMatch(/^\/s\d+$/);
  await cvLink.click();
  await expect(page).toHaveURL(new RegExp(`${cvHref}$`));

  await page.goto('/v17', { waitUntil: 'networkidle' });
  await clickCovered(page.locator('section[data-section="Characters"] img').first());
  await expect(page).toHaveURL(/\/c\d+$/);

  await page.goto('/v17', { waitUntil: 'networkidle' });
  const producerLink = page.locator('section[data-section="Releases"] a[href^="/p"]').first();
  const producerHref = await producerLink.getAttribute('href');
  expect(producerHref).toMatch(/^\/p\d+$/);
  await producerLink.click();
  await expect(page).toHaveURL(new RegExp(`${producerHref}$`));

  // Character listing: main work link and portrait click.
  await page.goto('/c', { waitUntil: 'networkidle' });
  await expect(page.locator('[data-results] a a')).toHaveCount(0);
  const workLink = page.locator('[data-results] a[href^="/v"]').first();
  const workHref = await workLink.getAttribute('href');
  expect(workHref).toMatch(/^\/v\d+$/);
  await workLink.click();
  await expect(page).toHaveURL(new RegExp(`${workHref}$`));

  await page.goto('/c', { waitUntil: 'networkidle' });
  await clickCovered(page.locator('[data-results] img').first());
  await expect(page).toHaveURL(/\/c\d+$/);

  // Trait listing: trait group link navigates to the group trait, while clicking the row opens the trait.
  await page.goto('/i', { waitUntil: 'networkidle' });
  await expect(page.locator('[data-results] a a')).toHaveCount(0);
  const groupedRow = page
    .locator('[data-results] .group')
    .filter({ has: page.locator('a[href^="/i"]:not([data-card-link])') })
    .first();
  const groupLink = groupedRow.locator('a[href^="/i"]:not([data-card-link])');
  const groupHref = await groupLink.getAttribute('href');
  const traitHref = await groupedRow.locator('a[data-card-link]').getAttribute('href');
  expect(groupHref).toMatch(/^\/i\d+$/);
  expect(traitHref).toMatch(/^\/i\d+$/);
  expect(groupHref).not.toBe(traitHref);
  await groupLink.click();
  await expect(page).toHaveURL(new RegExp(`${groupHref}$`));

  await page.goto('/i', { waitUntil: 'networkidle' });
  const rowCountCell = page
    .locator('[data-results] .group')
    .filter({ has: page.locator(`a[data-card-link][href="${traitHref}"]`) })
    .locator('.tabular-nums')
    .last();
  await clickCovered(rowCountCell);
  await expect(page).toHaveURL(new RegExp(`${traitHref}$`));
});
