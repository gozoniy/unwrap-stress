import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearShortLinkCache, shortenUrl } from '../src/shortLink.ts';

afterEach(() => {
  clearShortLinkCache();
  vi.unstubAllGlobals();
});

describe('public link shortener', () => {
  it('uses spoo.me by default and upgrades the returned link to https', async () => {
    const fetchMock = vi.fn(async () => new Response(
      JSON.stringify({ short_url: 'http://spoo.me/AbC123' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ));
    vi.stubGlobal('fetch', fetchMock);

    const long = 'https://gozoniy.github.io/unwrap-stress/index.html#gift=abc';
    await expect(shortenUrl(long)).resolves.toBe('https://spoo.me/AbC123');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://spoo.me/');
    expect(init.method).toBe('POST');
    expect(String(init.body)).toContain(encodeURIComponent(long).replace(/%20/g, '+'));
  });

  it('falls back to clck.ru if spoo.me fails', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).startsWith('https://clck.ru/')) {
        return new Response('https://clck.ru/Fallback\n', { status: 200 });
      }
      return new Response('rate limited', { status: 429 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const long = 'https://example.com/#gift=fallback';
    await expect(shortenUrl(long)).resolves.toBe('https://clck.ru/Fallback');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://spoo.me/');
    expect(String(fetchMock.mock.calls[1][0])).toBe(
      `https://clck.ru/--?url=${encodeURIComponent(long)}`,
    );
  });

  it('caches results per URL', async () => {
    const fetchMock = vi.fn(async () => new Response(
      JSON.stringify({ short_url: 'https://spoo.me/cached' }),
      { status: 200 },
    ));
    vi.stubGlobal('fetch', fetchMock);
    const long = 'https://example.com/#gift=one';
    await expect(shortenUrl(long)).resolves.toBe('https://spoo.me/cached');
    await expect(shortenUrl(long)).resolves.toBe('https://spoo.me/cached');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns null when every provider fails or returns an unexpected URL', async () => {
    const long = 'https://example.com/#gift=bad';
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ short_url: 'https://evil.example/short' }),
      { status: 200 },
    )));
    await expect(shortenUrl(long)).resolves.toBeNull();

    vi.stubGlobal('fetch', vi.fn(async () => new Response('rate limited', { status: 429 })));
    await expect(shortenUrl(long)).resolves.toBeNull();

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    await expect(shortenUrl(long)).resolves.toBeNull();
  });

  it('does not re-shorten a link that is already short', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(shortenUrl('https://spoo.me/abc')).resolves.toBe('https://spoo.me/abc');
    await expect(shortenUrl('https://da.gd/abc')).resolves.toBe('https://da.gd/abc');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
