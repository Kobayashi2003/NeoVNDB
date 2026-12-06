/** @vitest-environment jsdom */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { StickyBar } from '@/components/ui/StickyBar';
import { Pagination } from '@/components/results/Pagination';

function rect(top: number, height: number): DOMRect {
  return {
    top,
    bottom: top + height,
    left: 0,
    right: 200,
    width: 200,
    height,
    x: 0,
    y: top,
    toJSON: () => ({}),
  };
}

afterEach(() => {
  document.documentElement.removeAttribute('data-paged');
  document.documentElement.removeAttribute('data-selecting');
});

describe('StickyBar & floating Pagination', () => {
  it('marks StickyBar as stuck once its flow sentinel scrolls above the pinned bar', () => {
    const { container } = render(
      <div className="flex flex-col gap-4">
        <StickyBar>
          <span>Toolbar</span>
        </StickyBar>
      </div>,
    );

    const [spot, bar] = container.firstElementChild!.children as unknown as [
      HTMLElement,
      HTMLElement,
    ];
    let spotTop = 60;
    const barTop = 60;
    spot.getBoundingClientRect = () => rect(spotTop, 0);
    bar.getBoundingClientRect = () => rect(barTop, 36);

    act(() => {
      fireEvent.scroll(window);
    });
    expect(bar).not.toHaveAttribute('data-stuck');

    spotTop = 10;
    act(() => {
      fireEvent.scroll(window);
    });
    expect(bar).toHaveAttribute('data-stuck', 'true');
  });

  it('toggles data-paged on <html> while Pagination floats, and clears it when settled or unmounted', () => {
    const { container, rerender } = render(
      <div className="flex flex-col gap-4">
        <Pagination path="/v" params={{}} page={1} count={100} pageSize={24} />
      </div>,
    );

    const nav = screen.getByRole('navigation', { name: 'Pages' });
    const parent = container.firstElementChild as HTMLElement;
    let parentBottom = 900;
    nav.getBoundingClientRect = () => rect(700, 40);
    parent.getBoundingClientRect = () => rect(0, parentBottom);

    act(() => {
      fireEvent.scroll(window);
    });
    expect(nav).toHaveAttribute('data-stuck', 'true');
    expect(document.documentElement).toHaveAttribute('data-paged');

    // Settled at the end of the page -> no longer floating, clears data-paged.
    parentBottom = 740;
    act(() => {
      fireEvent.scroll(window);
    });
    expect(nav).not.toHaveAttribute('data-stuck');
    expect(document.documentElement).not.toHaveAttribute('data-paged');

    // Floating again, then narrowed down to 1 page -> unmounts cleanly and clears data-paged.
    parentBottom = 900;
    act(() => {
      fireEvent.scroll(window);
    });
    expect(document.documentElement).toHaveAttribute('data-paged');

    rerender(
      <div className="flex flex-col gap-4">
        <Pagination path="/v" params={{}} page={1} count={10} pageSize={24} />
      </div>,
    );
    expect(document.documentElement).not.toHaveAttribute('data-paged');
  });
});
