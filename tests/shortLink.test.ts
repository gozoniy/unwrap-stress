import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearShortLinkCache, shortenUrl } from '../src/shortLink.ts';

afterEach(() => {
  clearShortLinkCache();
  vi.unstubAllGlobals();
});

describe('public link shorteners', () => {
  it('uses clck.ru for Russian and da.gd for English', async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      return new Response(
        url.startsWith('https://clck.ru/') ? 'https://clck.ru/AbCdE' : 'https://da.gd/XyZ12\n',
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const long = 'https://gozoniy.github.io/unwrap-stress/index.html#gift=abc';
    await expect(shortenUrl(long, 'ru')).resolves.toBe('https://clck.ru/AbCdE');
    await expect(shortenUrl(long, 'en')).resolves.toBe('https://da.gd/XyZ12');
    expect(calls[0]).toBe(`https://clck.ru/--?url=${encodeURIComponent(long)}`);
    expect(calls[1]).toBe(`https://da.gd/shorten?url=${encodeURIComponent(long)}`);
  });

  it('caches results per language and URL', async () => {
    const fetchMock = vi.fn(async () => new Response('https://da.gd/cached', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const long = 'https://example.com/#gift=one';
    await expect(shortenUrl(long, 'en')).resolves.toBe('https://da.gd/cached');
    await expect(shortenUrl(long, 'en')).resolves.toBe('https://da.gd/cached');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns null on errors or unexpected responses so callers keep the full link', async () => {
    const long = 'https://example.com/#gift=bad';
    vi.stubGlobal('fetch', vi.fn(async () => new Response('https://evil.example/short', { status: 200 })));
    await expect(shortenUrl(long, 'ru')).resolves.toBeNull();

    vi.stubGlobal('fetch', vi.fn(async () => new Response('rate limited', { status: 429 })));
    await expect(shortenUrl(long, 'en')).resolves.toBeNull();

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    await expect(shortenUrl(long, 'ru')).resolves.toBeNull();
  });

  it('does not re-shorten a link that is already short', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(shortenUrl('https://da.gd/abc', 'ru')).resolves.toBe('https://da.gd/abc');
    await expect(shortenUrl('https://clck.ru/abc', 'en')).resolves.toBe('https://clck.ru/abc');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
