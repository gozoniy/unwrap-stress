const SHORTENER_TIMEOUT_MS = 5000;
const cache = new Map<string, string>();
const pending = new Map<string, Promise<string | null>>();

type ShortenerRequest = (url: string, signal: AbortSignal) => Promise<Response>;

function normalizeShortUrl(value: unknown, host: string): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().replace(/^["']|["']$/g, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname !== host && !parsed.hostname.endsWith(`.${host}`)) return null;
    if (parsed.protocol === 'http:') parsed.protocol = 'https:';
    return parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
}

async function requestSpoo(apiUrl: string, signal: AbortSignal): Promise<Response> {
  return fetch('https://spoo.me/', {
    method: 'POST',
    signal,
    headers: { Accept: 'application/json' },
    body: new URLSearchParams({ url: apiUrl }),
  });
}

async function parseSpoo(response: Response): Promise<string | null> {
  if (!response.ok) return null;
  try {
    const payload = await response.json() as { short_url?: unknown };
    return normalizeShortUrl(payload.short_url, 'spoo.me');
  } catch {
    return null;
  }
}

async function requestClck(apiUrl: string, signal: AbortSignal): Promise<Response> {
  return fetch(`https://clck.ru/--?url=${encodeURIComponent(apiUrl)}`, {
    method: 'GET',
    signal,
    headers: { Accept: 'text/plain, */*;q=0.1' },
  });
}

async function parseClck(response: Response): Promise<string | null> {
  if (!response.ok) return null;
  return normalizeShortUrl(await response.text(), 'clck.ru');
}

const PROVIDERS: Array<{ host: string; request: ShortenerRequest; parse: (response: Response) => Promise<string | null> }> = [
  { host: 'spoo.me', request: requestSpoo, parse: parseSpoo },
  { host: 'clck.ru', request: requestClck, parse: parseClck },
];

/**
 * Shortens a URL through public CORS-friendly APIs. spoo.me is tried first
 * because it redirects immediately; clck.ru is the fallback. Never throws;
 * returns null on failure so callers can keep the original link.
 */
export async function shortenUrl(url: string): Promise<string | null> {
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    const parsed = new URL(url);
    if (['spoo.me', 'clck.ru', 'da.gd'].includes(parsed.hostname)) return parsed.href;
  } catch {
    return null;
  }

  const cached = cache.get(url);
  if (cached) return cached;
  const inFlight = pending.get(url);
  if (inFlight) return inFlight;

  const task = (async (): Promise<string | null> => {
    for (const provider of PROVIDERS) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), SHORTENER_TIMEOUT_MS);
      try {
        const response = await provider.request(url, controller.signal);
        const short = await provider.parse(response);
        if (short) {
          cache.set(url, short);
          return short;
        }
      } catch {
        // Try the next provider or fall back to the full link.
      } finally {
        clearTimeout(timer);
      }
    }
    return null;
  })().finally(() => {
    pending.delete(url);
  });

  pending.set(url, task);
  return task;
}

export function clearShortLinkCache(): void {
  cache.clear();
  pending.clear();
}
