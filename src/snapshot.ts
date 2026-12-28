import { GameView } from './scene.ts';
import type { GiftSpec } from './generator.ts';
import {
  getCustomPhotoTexture,
  getMemeTexture,
  getOrnamentCustomPhotoTexture,
  getOrnamentMemeTexture,
  whenCustomPhotoTextureReady,
  whenMemeTextureReady,
  whenOrnamentCustomPhotoTextureReady,
  whenOrnamentMemeTextureReady,
} from './memeTextures.ts';
import { getFigureTexture, whenFigureTextureReady } from './figureTextures.ts';
import {
  encodeSharedGift,
  giftFromSharedConfig,
  readSharedGiftStateFromLocation,
  type SharedGiftConfig,
} from './shareGift.ts';
import { initI18n, onLanguageChange, t } from './i18n.ts';
import { shortenUrl } from './shortLink.ts';
import { trackGoal } from './analytics.ts';
import './snapshot.css';

initI18n();

const errorElement = document.querySelector<HTMLDivElement>('#snapshot-error');
const contentElement = document.querySelector<HTMLDivElement>('#snapshot-content');
const stageElement = document.querySelector<HTMLDivElement>('#snapshot-stage');
const captionElement = document.querySelector<HTMLElement>('#snapshot-caption');
const fromElement = document.querySelector<HTMLDivElement>('#snapshot-from');
const msgElement = document.querySelector<HTMLDivElement>('#snapshot-msg');
const openLink = document.querySelector<HTMLAnchorElement>('#snapshot-open');
const shareButton = document.querySelector<HTMLButtonElement>('#snapshot-share');
const statusElement = document.querySelector<HTMLParagraphElement>('#snapshot-status');

function detectLowTier(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency ?? 8;
  const memory = nav.deviceMemory ?? 8;
  return cores <= 4 || memory <= 4;
}

let statusState: { key: string; warn: boolean } | null = null;

function setStatus(key: string, warn = false): void {
  statusState = key ? { key, warn } : null;
  if (!statusElement) return;
  statusElement.textContent = key ? t(key) : '';
  statusElement.hidden = !key;
  statusElement.classList.toggle('is-warn', warn);
}

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = value;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.left = '-9999px';
      document.body.appendChild(area);
      area.select();
      const copied = document.execCommand('copy');
      area.remove();
      return copied;
    } catch {
      return false;
    }
  }
}

function finalStageGift(gift: GiftSpec): GiftSpec {
  let stage = gift;
  while (stage.inner) {
    const inner = stage.inner;
    stage = {
      layers: inner.layers,
      palette: inner.palette,
      box: inner.box,
      boxColor: inner.boxColor,
      item: gift.item,
      rare: false,
      ribbon: inner.ribbon,
      ribbonStyle: inner.ribbonStyle,
      ribbonColor: inner.ribbonColor,
      ribbonAccentColor: inner.ribbonAccentColor,
      snow: inner.snow,
      boxless: false,
      tearOpen: inner.tearOpen,
      inner: inner.inner,
    };
  }
  return {
    ...stage,
    item: gift.item,
    inner: undefined,
    ribbon: false,
    snow: false,
    tearOpen: false,
  };
}

async function preloadGiftPhoto(gift: GiftSpec): Promise<void> {
  if (gift.item.kind !== 'painting' && gift.item.kind !== 'ornament' && gift.item.kind !== 'figure') return;
  if (gift.item.customPhoto) {
    getCustomPhotoTexture(gift.item.customPhoto);
    await whenCustomPhotoTextureReady(gift.item.customPhoto);
    if (gift.item.kind === 'ornament') {
      getOrnamentCustomPhotoTexture(gift.item.customPhoto);
      await whenOrnamentCustomPhotoTextureReady(gift.item.customPhoto);
    }
    return;
  }
  const photoIndex = gift.item.photos?.[0];
  if (photoIndex === undefined) return;
  if (gift.item.kind === 'figure') {
    getFigureTexture(photoIndex);
    await whenFigureTextureReady(photoIndex);
    return;
  }
  if (gift.item.kind === 'ornament') {
    getOrnamentMemeTexture(photoIndex);
    await whenOrnamentMemeTextureReady(photoIndex);
    return;
  }
  getMemeTexture(photoIndex);
  await whenMemeTextureReady(photoIndex);
}

async function renderSnapshotScene(container: HTMLDivElement, gift: GiftSpec): Promise<void> {
  const stageGift = finalStageGift(gift);
  try {
    await preloadGiftPhoto(stageGift);
    const view = new GameView(container);
    view.setQuality(detectLowTier());
    view.setGift(stageGift);
    if (gift.boxless) {
      view.fadeBoxlessShell(0.02);
      view.beginBoxlessReveal();
    } else {
      view.openWall(0.7, 0.06);
    }

    const startedAt = performance.now();
    let lastFrame = startedAt;
    let finished = false;

    const frame = (now: number): void => {
      if (finished) return;
      const dt = Math.min(0.1, Math.max(0, (now - lastFrame) / 1000));
      lastFrame = now;
      view.update(dt);
      view.render();
      if (now - startedAt < 3200) {
        requestAnimationFrame(frame);
      } else {
        finished = true;
      }
    };
    requestAnimationFrame(frame);

    // Meme/photo textures load asynchronously; repaint after they arrive even
    // when the opening animation has already settled.
    const refresh = (): void => {
      if (!finished) return;
      view.update(0);
      view.render();
    };
    window.setTimeout(refresh, 700);
    window.setTimeout(refresh, 2000);

    window.addEventListener('resize', () => {
      view.resize();
      view.render();
    });
  } catch (error) {
    console.error('Could not render gift snapshot', error);
    container.classList.add('is-unavailable');
    container.textContent = t('snapshot.photoUnavailable');
  }
}

let activeConfig: SharedGiftConfig | null = null;
let brokenPage = false;

function updateCaption(): void {
  if (!activeConfig) return;
  if (fromElement) {
    fromElement.textContent = activeConfig.from
      ? t('note.from', { name: activeConfig.from })
      : t('note.forYou');
    fromElement.hidden = !activeConfig.from && !activeConfig.msg;
  }
  if (msgElement) {
    msgElement.textContent = activeConfig.msg;
    msgElement.hidden = !activeConfig.msg;
  }
  if (captionElement) captionElement.hidden = !activeConfig.from && !activeConfig.msg;
}

function showBrokenLink(): void {
  brokenPage = true;
  activeConfig = null;
  if (contentElement) contentElement.hidden = true;
  if (errorElement) errorElement.hidden = false;
  document.title = t('snapshot.brokenPageTitle');
}

function showSnapshot(config: SharedGiftConfig): void {
  brokenPage = false;
  activeConfig = config;
  document.title = t('snapshot.title');
  if (errorElement) errorElement.hidden = true;
  if (contentElement) contentElement.hidden = false;

  updateCaption();
  if (openLink) {
    openLink.href = `./index.html#gift=${encodeSharedGift(config)}`;
  }
  if (stageElement) void renderSnapshotScene(stageElement, giftFromSharedConfig(config));

  shareButton?.addEventListener('click', async () => {
    trackGoal('share_snapshot');
    const fullUrl = window.location.href;
    setStatus('share.shortening');
    const url = (await shortenUrl(fullUrl)) ?? fullUrl;
    setStatus('');
    const nav = navigator as Navigator & {
      share?: (data: { title?: string; text?: string; url?: string }) => Promise<void>;
    };
    if (typeof nav.share === 'function') {
      try {
        await nav.share({
          title: t('share.snapshotTitle'),
          text: t('share.snapshotText'),
          url,
        });
        setStatus('snapshot.statusSent');
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }
    if (await copyText(url)) {
      setStatus('snapshot.statusCopied');
    } else {
      setStatus('snapshot.statusCopyFailed', true);
      window.prompt(t('snapshot.promptCopy'), url);
    }
  });
}

onLanguageChange(() => {
  if (brokenPage) {
    document.title = t('snapshot.brokenPageTitle');
    return;
  }
  document.title = t('snapshot.title');
  updateCaption();
  if (statusState) setStatus(statusState.key, statusState.warn);
});

const state = readSharedGiftStateFromLocation();
if (state.status === 'ok') {
  showSnapshot(state.config);
} else {
  showBrokenLink();
}
