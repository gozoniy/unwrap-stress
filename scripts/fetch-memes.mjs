import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const SCRIPT_PATH = fileURLToPath(import.meta.url);

function windowsSystemProxy() {
  if (process.platform !== 'win32') return null;
  try {
    const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
    const enabled = execFileSync('reg', ['query', key, '/v', 'ProxyEnable'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (!/ProxyEnable\s+REG_DWORD\s+0x1\b/i.test(enabled)) return null;
    const server = execFileSync('reg', ['query', key, '/v', 'ProxyServer'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    const raw = server.match(/ProxyServer\s+REG_SZ\s+(\S+)/i)?.[1];
    if (!raw) return null;
    const perProtocol = Object.fromEntries(
      raw.split(';').filter((part) => part.includes('=')).map((part) => part.split('=')),
    );
    const address = perProtocol.https || perProtocol.http || (raw.includes('=') ? '' : raw);
    if (!address) return null;
    return /^https?:\/\//i.test(address) ? address : `http://${address}`;
  } catch {
    return null;
  }
}

// Node's built-in fetch ignores the system proxy unless NODE_USE_ENV_PROXY=1 is
// set before startup. On machines with a configured proxy, restart once with it.
if (!process.env.MEME_FETCH_PROXY_READY) {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy
    || process.env.HTTP_PROXY || process.env.http_proxy
    || windowsSystemProxy();
  if (proxy) {
    const result = spawnSync(process.execPath, [...process.execArgv, SCRIPT_PATH, ...process.argv.slice(2)], {
      stdio: 'inherit',
      env: {
        ...process.env,
        HTTPS_PROXY: proxy,
        HTTP_PROXY: proxy,
        NODE_USE_ENV_PROXY: '1',
        MEME_FETCH_PROXY_READY: '1',
      },
    });
    process.exit(result.status ?? 1);
  }
}

const ROOT = path.resolve(path.dirname(SCRIPT_PATH), '..');
const MEMES_DIR = path.join(ROOT, 'public', 'memes');
const CREDITS_FILE = path.join(ROOT, 'MEMES.md');
const TARGET_COUNT = 20;
const API_BASE = 'https://meme-api.com/gimme';
const SUBREDDITS = ['memes', 'me_irl', 'ProgrammerHumor', 'wholesomememes', 'funny', 'dankmemes', 'cats', 'catmemes'];
const USER_AGENT = 'unwrap-stress-meme-fetcher/1.0';
const OPTIONAL = process.argv.includes('--optional');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isStaticMeme(meme) {
  if (!meme || meme.nsfw || meme.spoiler || !meme.url || !meme.postLink) return false;
  if (typeof meme.ups !== 'number') return false;
  try {
    const url = new URL(meme.url);
    if (url.protocol !== 'https:') return false;
    return /\.(jpe?g|png|webp)$/i.test(url.pathname);
  } catch {
    return false;
  }
}

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function downloadImage(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'image/*' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.startsWith('image/')) throw new Error(`not an image (${contentType || 'unknown type'})`);
  const contentLength = Number(response.headers.get('content-length') ?? 0);
  if (contentLength > 25 * 1024 * 1024) throw new Error('image is too large');
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > 25 * 1024 * 1024) throw new Error('image is too large');
  return buffer;
}

async function convertToJpeg(buffer) {
  return sharp(buffer, { animated: false, limitInputPixels: 50_000_000 })
    .rotate()
    .resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 86, mozjpeg: true })
    .toBuffer();
}

function escapeMarkdown(value) {
  return String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

async function collectCandidates() {
  const bySubreddit = new Map();
  for (const subreddit of SUBREDDITS) {
    try {
      const data = await fetchJson(`${API_BASE}/${subreddit}/${TARGET_COUNT}`);
      const seen = new Set();
      const candidates = [];
      for (const raw of Array.isArray(data?.memes) ? data.memes : []) {
        if (!isStaticMeme(raw) || seen.has(raw.postLink)) continue;
        seen.add(raw.postLink);
        candidates.push({
          ...raw,
          subreddit: raw.subreddit || subreddit,
          author: raw.author || 'unknown',
        });
      }
      candidates.sort((a, b) => b.ups - a.ups);
      bySubreddit.set(subreddit, candidates);
      console.log(`  r/${subreddit}: ${candidates.length} static candidates`);
    } catch (error) {
      console.warn(`  r/${subreddit}: skipped (${error.message})`);
      bySubreddit.set(subreddit, []);
    }
    await sleep(250);
  }

  // Round-robin across subreddits so one community does not dominate the set.
  const lists = SUBREDDITS.map((subreddit) => bySubreddit.get(subreddit) ?? []);
  const queue = [];
  const used = new Set();
  let added = true;
  while (added) {
    added = false;
    for (const list of lists) {
      if (list.length === 0) continue;
      const meme = list.shift();
      if (used.has(meme.postLink)) continue;
      used.add(meme.postLink);
      queue.push(meme);
      added = true;
    }
  }
  return queue;
}

function buildCredits(entries, fetchedOn) {
  const lines = [
    '# Мемы для картин (2026)',
    '',
    `20 мемов, автоматически спарсенных ${fetchedOn} из свежих постов Reddit (2026 год).`,
    'Каждая картина — один мем в рамке. Мемы берутся из пула без повторов, пока не израсходованы все 20, затем пул перемешивается заново — см. `src/memePool.ts`.',
    'Права на изображения принадлежат их авторам; ссылки на исходные посты сохранены ниже.',
    '',
    '| № | Файл | Мем | Автор | Сабреддит | Пост | Оригинал |',
    '|---|------|-----|-------|-----------|------|----------|',
  ];
  for (const entry of entries) {
    const { meme, file } = entry;
    lines.push(
      `| ${entry.index} | \`${file}\` | ${escapeMarkdown(meme.title)} | u/${escapeMarkdown(meme.author)} | r/${escapeMarkdown(meme.subreddit)} | [${meme.postLink.replace('https://', '')}](${meme.postLink}) | [img](${meme.url}) |`,
    );
  }
  return `${lines.join('\n')}\n`;
}

async function main() {
  console.log('Parsing fresh memes...');
  const queue = await collectCandidates();
  console.log(`  ${queue.length} unique candidates in queue`);

  const chosen = [];
  for (const meme of queue) {
    if (chosen.length >= TARGET_COUNT) break;
    try {
      const original = await downloadImage(meme.url);
      const jpeg = await convertToJpeg(original);
      if (jpeg.length < 4_000) throw new Error('converted image looks empty');
      chosen.push({ meme, jpeg });
      console.log(`  [${chosen.length}/${TARGET_COUNT}] r/${meme.subreddit}: ${meme.title}`);
    } catch (error) {
      console.warn(`  skip ${meme.url}: ${error.message}`);
    }
  }

  if (chosen.length < TARGET_COUNT) {
    throw new Error(`only ${chosen.length}/${TARGET_COUNT} memes were downloaded; keeping the existing set`);
  }

  await fs.mkdir(MEMES_DIR, { recursive: true });
  const files = new Set();
  for (let index = 0; index < chosen.length; index += 1) {
    const entry = chosen[index];
    entry.index = index + 1;
    entry.file = `meme-${String(entry.index).padStart(2, '0')}.jpg`;
    files.add(entry.file);
    await fs.writeFile(path.join(MEMES_DIR, entry.file), entry.jpeg);
  }

  // Drop stale images if the set ever shrinks.
  for (const existing of await fs.readdir(MEMES_DIR)) {
    if (/^meme-\d+\.jpg$/i.test(existing) && !files.has(existing)) {
      await fs.rm(path.join(MEMES_DIR, existing));
    }
  }

  const fetchedOn = new Date().toISOString().slice(0, 10);
  await fs.writeFile(CREDITS_FILE, buildCredits(chosen, fetchedOn), 'utf8');
  const totalBytes = chosen.reduce((sum, entry) => sum + entry.jpeg.length, 0);
  console.log(`Saved ${chosen.length} memes (${Math.round(totalBytes / 1024)} KB) to public/memes and updated MEMES.md`);
}

try {
  await main();
} catch (error) {
  console.error(`Meme fetch failed: ${error.message}`);
  if (!OPTIONAL) process.exitCode = 1;
}
