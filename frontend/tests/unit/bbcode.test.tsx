import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BBCode } from '@/components/ui/BBCode';
import { SpoilerScope } from '@/components/ui/Spoiler';
import { plain } from '@/lib/bbcode';

const html = (text: string) => renderToStaticMarkup(<BBCode text={text} />);

describe('BBCode', () => {
  it('renders the dialect', () => {
    expect(html('[b]bold[/b]')).toContain('<span class="font-semibold">');
    expect(html('[url=https://vndb.org]site[/url]')).toContain('href="https://vndb.org"');
    expect(html('see v17')).toContain('href="/v17"');
    expect(html('[quote]q[/quote]')).toContain('<blockquote');
  });

  it('renders nested markup inline', () => {
    const out = html('[quote][b]a[/b] v17[/quote]');
    expect(out).toContain(
      '<blockquote class="my-2 border-l-2 border-accent/40 pl-3 text-muted"><span class="font-semibold">a</span>',
    );
    expect(out.match(/<div/g)).toHaveLength(1);
  });

  it('keeps [raw] and [code] contents as text', () => {
    expect(html('[raw][b]v17[/b][/raw]')).not.toContain('<span');
    expect(html('[code]v17[/code]')).not.toContain('href');
  });

  it('escapes what it does not recognise', () => {
    expect(html('<script>x</script>')).not.toContain('<script>');
    expect(html('[color=red]x[/color]')).toContain('[color=red]');
  });

  it('reads tags in any case, as vndb does, but ids only in lower case', () => {
    expect(html('[URL=https://vndb.org/g1903]sprite[/URL]')).toContain(
      'href="https://vndb.org/g1903"',
    );
    expect(html('[B]bold[/B]')).toContain('<span class="font-semibold">');
    expect(html('V17')).not.toContain('href');
    expect(plain('a [URL=https://x.org]link[/URL] [I]b[/I]')).toBe('a link b');
  });

  it('links only to web addresses', () => {
    for (const href of [
      'javascript:alert(1)',
      'data:text/html,x',
      ' javascript:x',
      '//evil.example',
      '/\\evil.example',
      '/\t/evil.example',
      'https://evil.example\n/x',
    ]) {
      expect(html(`[url=${href}]x[/url]`), href).not.toContain('href=');
    }
    expect(html('[url=/v17]x[/url]')).toContain('href="/v17"');
  });

  it('caps alternating nested tags so pathological markup never blows the stack', () => {
    const deep = '[quote][b]'.repeat(60) + 'core' + '[/b][/quote]'.repeat(60);
    const out = html(deep);
    expect(out).toContain('core');
    expect((out.match(/<blockquote/g) ?? []).length).toBeLessThanOrEqual(16);
  });

  // c3659's description, which showed its [url] as written.
  const touko =
    'a [spoiler]out with [url=https://vndb.org/c3658]Taichi[/url] in [b]v17[/b][/spoiler]';

  it('renders the markup inside a spoiler once it is shown', () => {
    const shown = renderToStaticMarkup(
      <SpoilerScope level={2}>
        <BBCode text={touko} />
      </SpoilerScope>,
    );
    expect(shown).toContain('<a href="https://vndb.org/c3658"');
    expect(shown).toContain('href="/v17"');
    expect(shown).not.toContain('[url');
  });

  it('keeps a hidden spoiler free of links, which a button cannot hold', () => {
    const hidden = html(touko);
    expect(hidden).toContain('<button');
    expect(hidden).toContain('Taichi');
    expect(hidden).toContain('<span class="font-semibold">v17</span>');
    expect(hidden).not.toContain('href');
    expect(hidden).not.toContain('[url');
  });

  it('renders quotes inside spoilers and emphasis inline rather than nesting blockquote', () => {
    const insideSpoiler = html('[spoiler][quote]nested[/quote][/spoiler]');
    expect(insideSpoiler).not.toContain('<blockquote');
    expect(insideSpoiler).toContain('nested');
    const shownSpoiler = renderToStaticMarkup(
      <SpoilerScope level={2}>
        <BBCode text="[spoiler][quote]nested[/quote][/spoiler]" />
      </SpoilerScope>,
    );
    expect(shownSpoiler).not.toContain('<blockquote');
    expect(shownSpoiler).toContain('nested');
  });
});

describe('plain', () => {
  it('takes the markup off', () => {
    expect(plain('[b]A[/b] [url=https://x]link[/url]\n\n[spoiler]s[/spoiler]')).toBe('A link s');
  });
});
