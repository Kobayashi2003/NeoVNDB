import { expect, test } from '@playwright/test';
import { midway } from './transition';

const sections = (page: import('@playwright/test').Page) =>
  page.getByRole('navigation', { name: 'Sections' });

// The read API refuses these ids outright; the page is not found, not a 500.
test('an id that cannot name anything is not found', async ({ page }) => {
  for (const path of ['/v0', '/c99999999999', '/r2147483648', '/v0/rg']) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
    await expect(page.getByRole('heading', { name: 'Nothing here' })).toBeVisible();
  }
});

test('a detail page maps its sections and goes to one', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/v17');
  await expect(sections(page).getByRole('link')).toHaveText([
    'Description',
    /^Tags\s*\d+/,
    /^Characters\s*\d+/,
    /^Staff\s*\d+/,
    /^Releases\s*\d+/,
    /^Screenshots\s*\d+/,
    /^Similar\s*\d+/,
  ]);
  await sections(page)
    .getByRole('link', { name: /Releases/ })
    .click();
  await expect(sections(page).locator('[aria-current]')).toHaveText(/Releases/);
  // The heading arrives just under the row, which has stuck to the top.
  await expect
    .poll(async () => (await page.locator('#releases').boundingBox())?.y ?? 9999)
    .toBeLessThan(200);
  await expect(sections(page)).toBeInViewport();
});

test('the section row also works on a phone, under the site header', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/v17');
  await sections(page).getByRole('link', { name: /Staff/ }).click();
  await expect(sections(page).locator('[aria-current]')).toHaveText(/Staff/);
  const header = await page.locator('header').first().boundingBox();
  const row = await sections(page).boundingBox();
  expect(row!.y).toBeGreaterThanOrEqual(header!.y + header!.height - 1);
});

test('similar works scroll sideways, a page at a time', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/v17#similar');
  const more = page.getByRole('button', { name: 'More similar works' });
  const back = page.getByRole('button', { name: 'Earlier similar works' });
  await expect(back).toBeDisabled();
  await more.click();
  await expect(back).toBeEnabled();
  // One row, however many there are.
  const tops = await page
    .locator('#similar a[href^="/v"]')
    .evaluateAll(cards => new Set(cards.map(c => Math.round(c.getBoundingClientRect().top))).size);
  expect(tops).toBe(1);
});

test('a search with one match goes straight to it', async ({ page }) => {
  await page.goto('/q?q=mochizuki%20hisayo');
  await expect(page).toHaveURL(/\/s\d+$/);
});

test('release rows keep their titles in line', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/r');
  const lefts = await page
    .locator('[data-results] a[href^="/r"], main a[href^="/r"]')
    .evaluateAll(rows =>
      rows.slice(0, 20).map(row => {
        const title = row.querySelector('span.block');
        return title ? Math.round(title.getBoundingClientRect().left) : null;
      }),
    );
  expect(new Set(lefts.filter(x => x !== null)).size).toBe(1);
});

test('a filter menu says how many each choice would leave', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/v?length=3');
  await page.locator('button[aria-expanded]:visible', { hasText: 'Platform' }).click();
  const windows = page.getByRole('link', { name: /^Windows/ });
  await expect(windows).toHaveText(/Windows\s*[\d,]+/);
  // The number is the count the listing shows once that choice is made.
  const shown = (await windows.textContent())!.replace(/\D/g, '');
  await windows.click();
  await expect(page.locator('h1')).toContainText(Number(shown).toLocaleString('en-US'));
});

test('the relation graph lists only the steps worth taking', async ({ page }) => {
  // v5390's graph ends five steps out, so asking for eight shows the fifth.
  // Eight, the deepest a deployment allows; a checkout allows any.
  await page.goto('/v5390/rg?depth=8', { waitUntil: 'networkidle' });
  const steps = page.getByRole('navigation', { name: 'Steps out' });
  await expect(steps.getByRole('link')).toHaveCount(5);
  await expect(steps.locator('[aria-current=page]')).toHaveText('5');
  await expect(page.getByText(/nothing further out/)).toBeVisible();
  await expect(page.getByLabel('Deepest, 5 steps out')).toHaveAttribute('aria-disabled');

  // Official-only by default; toggling Unofficial updates the URL and re-walks
  // the graph from the API so counts, steps, and drawn cards stay in sync.
  const unofficial = page.getByRole('switch', { name: 'Unofficial' });
  await expect(unofficial).toHaveAttribute('aria-checked', 'false');
  const officialCount = await page.locator('.react-flow__node').count();
  await expect(page.getByText(new RegExp(`^${officialCount} titles;`))).toBeVisible();
  await unofficial.click();
  await expect(page).toHaveURL(/unofficial=1/);
  await expect(unofficial).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => page.locator('.react-flow__node').count()).toBeGreaterThan(officialCount);
  await unofficial.click();
  await expect(page).not.toHaveURL(/unofficial=/);
  await expect(page.locator('.react-flow__node')).toHaveCount(officialCount);

  // v84's ends three steps out: at the default two, three are offered, not a
  // stock five, and Deepest goes straight to the third.
  await page.goto('/v84/rg', { waitUntil: 'networkidle' });
  await expect(steps.getByRole('link')).toHaveCount(3);
  await expect(steps.locator('[aria-current=page]')).toHaveText('2');
  await page.getByRole('link', { name: 'Deepest, 3 steps out' }).click();
  await expect(page).toHaveURL(/depth=3/);
  await expect(steps.locator('[aria-current=page]')).toHaveText('3');

  // Non-decimal / overflowing depth strings fall back to the default depth
  // instead of forwarding a value the read API rejects with 400.
  await page.goto('/v84/rg?depth=1e25', { waitUntil: 'networkidle' });
  await expect(steps.locator('[aria-current=page]')).toHaveText('2');
});

test('the graph keeps every card mounted, and steps out without a warning', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/v66374/rg', { waitUntil: 'networkidle' });
  const cards = page.locator('.react-flow__node');
  const all = await cards.count();
  // Culled, cards off screen were dropped, and a new layout that moved one
  // off for a moment loaded its cover again.
  for (let i = 0; i < 4; i++) await page.getByLabel('Zoom in').click();
  await page.getByLabel('Show this title').click();
  // Past its 400ms move: a count read during it would pass either way.
  await page.waitForTimeout(600);
  await expect(cards).toHaveCount(all);

  await page.getByRole('link', { name: '3 steps out', exact: true }).click();
  await expect(page).toHaveURL(/depth=3/);
  await page.waitForLoadState('networkidle');
  expect(errors).toEqual([]);
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true });

  // jsdom cannot show this: only a real touch lets React's effects run before
  // the touch reaches the window, where the tooltip used to close itself.
  test('a tap opens a tooltip and leaves it open', async ({ page }) => {
    await page.goto('/v17', { waitUntil: 'networkidle' });
    const heart = page.locator('span[aria-hidden]', { hasText: '♥' }).first();
    await heart.scrollIntoViewIfNeeded();
    await heart.tap();
    await expect(page.getByRole('tooltip')).toHaveText(/erotic scenes/);
    await page.locator('h1').first().tap();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
  });
});

test('a click on the empty graph lets go of a half-picked path', async ({ page }) => {
  await page.goto('/v84/rg', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Find a path' }).click();
  await page.locator('.react-flow__node').first().click();
  const note = page.getByRole('status').filter({ hasText: 'Now pick where it ends.' });
  await expect(note).toBeVisible();
  // A corner of the pane, clear of every card and panel.
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 300 } });
  await expect(note).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Find a path' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
});

test('a focused relation line keeps its label above the stroke', async ({ page }) => {
  await page.goto('/v84/rg', { waitUntil: 'networkidle' });
  const label = page.locator('.react-flow__edgelabel-renderer > span').first();
  await expect(label).toBeVisible();

  // Default stacking inside .react-flow__viewport: edges (0) < labels (1) < cards (2).
  const before = await page.evaluate(() => {
    const z = (el: Element | null) => Number(el ? getComputedStyle(el).zIndex : NaN);
    return {
      edge: z(document.querySelector('.react-flow__edges > svg:has(.react-flow__edge)')),
      label: z(document.querySelector('.react-flow__edgelabel-renderer > span')),
      card: z(document.querySelector('.react-flow__node')),
    };
  });
  expect(before.label).toBeGreaterThan(before.edge);
  expect(before.card).toBeGreaterThan(before.label);

  // Clicking right on the label passes through pointer-events-none to the line.
  const box = (await label.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByRole('status')).toBeVisible();

  // Focused stacking: focused edge (1) < lit card (2) < focused label (3).
  const after = await page.evaluate(() => {
    const z = (el: Element | null) => Number(el ? getComputedStyle(el).zIndex : NaN);
    const edges = [
      ...document.querySelectorAll('.react-flow__edges > svg:has(.react-flow__edge)'),
    ].map(z);
    const labels = [...document.querySelectorAll('.react-flow__edgelabel-renderer > span')].map(z);
    const cards = [...document.querySelectorAll('.react-flow__node')].map(z);
    return {
      focusedEdge: Math.max(...edges),
      focusedLabel: Math.min(...labels),
      litCard: Math.max(...cards),
    };
  });
  expect(after.focusedEdge).toBeGreaterThan(0);
  expect(after.litCard).toBeGreaterThan(after.focusedEdge);
  expect(after.focusedLabel).toBeGreaterThan(after.focusedEdge);
  expect(after.focusedLabel).toBeGreaterThan(after.litCard);
});

test('the keys page through a list and move about a page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  // The keys are the page's once it is live.
  await page.goto('/v', { waitUntil: 'networkidle' });
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL(/page=2/);
  await page.keyboard.press('ArrowLeft');
  await expect(page).not.toHaveURL(/page=/);

  await page.keyboard.press('/');
  await expect(page.locator('main input[type="search"]')).toBeFocused();
  // Typing in it is typing, not paging.
  await page.keyboard.press('ArrowRight');
  await expect(page).not.toHaveURL(/page=/);

  await page.goto('/v17', { waitUntil: 'networkidle' });
  await page.keyboard.press('j');
  await expect(sections(page).locator('[aria-current]')).toHaveText(/Tags/);
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a page left scrolled down fades where it was, under the header', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/v', { waitUntil: 'networkidle' });
  await page.mouse.move(700, 500);
  await page.mouse.wheel(0, 1500);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(500);
  const { before, held } = await midway(page, () =>
    page.locator('header a[href="/c"]').first().click(),
  );
  // Not jumped to the top of the old page as the new one scrolls up.
  expect(held.page).toEqual(before);
  expect(held.header).toBeGreaterThan(0);
});

test('a button takes a page scrolled down back to the top', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const toTop = page.getByRole('button', { name: 'Back to the top' });

  // A list scrolls the window.
  await page.goto('/v', { waitUntil: 'networkidle' });
  await expect(toTop).not.toBeVisible();
  await page.mouse.move(700, 500);
  await page.mouse.wheel(0, 1500);
  await expect(toTop).toBeVisible();
  await toTop.click();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  await expect(toTop).not.toBeVisible();

  // A detail page scrolls its own column.
  await page.goto('/v17', { waitUntil: 'networkidle' });
  const column = page.locator('[data-scroll-top]');
  await page.mouse.move(900, 500);
  await page.mouse.wheel(0, 2500);
  await expect(toTop).toBeVisible();
  await toTop.click();
  await expect.poll(() => column.evaluate(c => c.scrollTop)).toBe(0);
  await expect(page.locator('main h1')).toBeFocused();

  // Leaving with the column scrolled down: it goes with the page, and nothing
  // scrolls on the way to the next one, which is at its top.
  await page.mouse.move(900, 500);
  await page.mouse.wheel(0, 2500);
  await expect(toTop).toBeVisible();
  await page.locator('header a[href="/c"]').first().click();
  await expect(page).toHaveURL(/\/c$/);
  await expect(toTop).not.toBeVisible();
});

test('leaving a page drops the images still loading on it', async ({ page }) => {
  // Covers the mirror has not fetched yet, held open. Over HTTP/1.1 six of these
  // used to hold every connection, and the next page waited behind them.
  await page.route('**/imgserve/img/**', () => new Promise(() => {}));
  // Neither load nor network idle comes while they hang. The click is only
  // seen once the progress bar (components/layout/Navigation.tsx) is hydrated.
  await page.goto('/v', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const bar = document.querySelector('[class*="z-[70]"]');
    return !!bar && Object.keys(bar).some(k => k.startsWith('__reactFiber'));
  });
  const loading = await page.evaluate(() => {
    const held = [...document.images].filter(i => !i.complete && i.getAttribute('src'));
    (window as unknown as { held: HTMLImageElement[] }).held = held;
    return held.length;
  });
  expect(loading).toBeGreaterThan(0);

  await page.locator('header a[href="/p"]').first().click();
  await expect(page.locator('h1')).toContainText('Producers');
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { held: HTMLImageElement[] }).held.filter(i => i.hasAttribute('src'))
          .length,
    ),
  ).toBe(0);
});

test('moving to another page fades one into the next', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { transitions: number };
    w.transitions = 0;
    const start = document.startViewTransition?.bind(document);
    if (start)
      document.startViewTransition = ((...a: Parameters<typeof start>) => {
        w.transitions++;
        return start(...a);
      }) as typeof start;
  });
  await page.goto('/v');
  const before = await page.evaluate(
    () => (window as unknown as { transitions: number }).transitions,
  );
  await page.locator('nav[aria-label="Pages"] a[aria-label="Next"]').click();
  await expect(page).toHaveURL(/page=2/);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { transitions: number }).transitions))
    .toBeGreaterThan(before);
});

test('page transition group step-end sits in the blank gap between page-out and page-in', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/v', { waitUntil: 'networkidle' });
  await page.evaluate(() => {
    const w = window as unknown as {
      timings?: { outEnd: number; groupEnd: number; inDelay: number } | null;
    };
    w.timings = null;
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = ((...args: Parameters<typeof start>) => {
      const t = start(...args);
      void t.ready.then(() => {
        const anims = document
          .getAnimations()
          .filter(a => (a.effect as KeyframeEffect | null)?.pseudoElement);
        const byName = (name: string) =>
          anims.find(a => (a as CSSAnimation).animationName === name)?.effect?.getComputedTiming();
        const group = anims
          .find(a => {
            const p = (a.effect as KeyframeEffect).pseudoElement!;
            return (
              p.startsWith('::view-transition-group(') &&
              !/\((root|site-header|shelf-lists|still-[\w-]+)\)$/.test(p)
            );
          })
          ?.effect?.getComputedTiming();
        const out = byName('page-out');
        const enter = byName('page-in');
        if (out && group && enter) {
          w.timings = {
            outEnd: Number(out.endTime),
            groupEnd: Number(group.endTime),
            inDelay: Number(enter.delay),
          };
        }
      });
      return t;
    }) as typeof document.startViewTransition;
  });

  await page.locator('header a[href="/c"]').first().click();
  await expect(page).toHaveURL(/\/c$/);
  await page.waitForFunction(() => !!(window as unknown as { timings?: unknown }).timings);
  const timings = await page.evaluate(
    () =>
      (window as unknown as { timings: { outEnd: number; groupEnd: number; inDelay: number } })
        .timings,
  );
  expect(timings.outEnd).toBeLessThan(timings.groupEnd);
  expect(timings.groupEnd).toBeLessThan(timings.inDelay);

  // Without `data-moving`, `.still:only-child` layers must not run `page-out`/`page-in`.
  const nonNavStillAnims = await page.evaluate(async () => {
    document.documentElement.removeAttribute('data-moving');
    const tr = document.startViewTransition(() => {
      document.querySelector('[style*="view-transition-name"]')?.remove();
    });
    await tr.ready;
    const names = document
      .getAnimations()
      .filter(a => (a.effect as KeyframeEffect | null)?.pseudoElement?.includes('still-'))
      .map(a => (a as CSSAnimation).animationName);
    await tr.finished;
    return names;
  });
  expect(nonNavStillAnims).not.toContain('page-out');
  expect(nonNavStillAnims).not.toContain('page-in');
});
