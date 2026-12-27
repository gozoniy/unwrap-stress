import type { Lang } from './i18n.ts';

const SHORTENER_TIMEOUT_MS = 5000;
const cache = new Map<string, string>();
const pending = new Map<string, Promise<string | null>>();

function endpointFor(url: string, lang: Lang): string {
  const encoded = encodeURIComponent(url);
  return lang === 'ru'
    ? `https://clck.ru/--?url=${encoded}`
    : `https://da.gd/shorten?url=${encoded}`;
}

function expectedHost(lang: Lang): string {
  return lang === 'ru' ? 'clck.ru' : 'da.gd';
}

function parseShortUrl(text: string, lang: Lang): string | null {
  const value = text.trim().replace(/^["']|["']$/g, '');
  try {
    const parsed = new URL(value);
    const host = expectedHost(lang);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname !== host && !parsed.hostname.endsWith(`.${host}`)) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Shortens a URL through the public API matching the UI language:
 * clck.ru for Russian, da.gd for English. Never throws; returns null on failure
 * so callers can fall back to the original link.
 */
export async function shortenUrl(url: string, lang: Lang): Promise<string | null> {
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'clck.ru' || parsed.hostname === 'da.gd') return parsed.href;
  } catch {
    return null;
  }

  const key = `${lang}\n${url}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;

  const task = (async (): Promise<string | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SHORTENER_TIMEOUT_MS);
    try {
      const response = await fetch(endpointFor(url, lang), {
        method: 'GET',
        signal: controller.signal,
        headers: { Accept: 'text/plain, application/json;q=0.9, */*;q=0.1' },
      });
      if (!response.ok) return null;
      const short = parseShortUrl(await response.text(), lang);
      if (short) cache.set(key, short);
      return short;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  })().finally(() => {
    pending.delete(key);
  });

  pending.set(key, task);
  return task;
}

export function clearShortLinkCache(): void {
  cache.clear();
  pending.clear();
}
