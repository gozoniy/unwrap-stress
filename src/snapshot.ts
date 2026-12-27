import { GameView } from './scene.ts';
import type { GiftSpec } from './generator.ts';
import {
  getCustomPhotoTexture,
  getMemeTexture,
  whenCustomPhotoTextureReady,
  whenMemeTextureReady,
} from './memeTextures.ts';
import {
  encodeSharedGift,
  giftFromSharedConfig,
  readSharedGiftStateFromLocation,
  type SharedGiftConfig,
} from './shareGift.ts';
import './snapshot.css';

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

function setStatus(text: string, warn = false): void {
  if (!statusElement) return;
  statusElement.textContent = text;
  statusElement.hidden = !text;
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
  if (gift.item.kind !== 'painting') return;
  if (gift.item.customPhoto) {
    getCustomPhotoTexture(gift.item.customPhoto);
    await whenCustomPhotoTextureReady(gift.item.customPhoto);
    return;
  }
  const photoIndex = gift.item.photos?.[0];
  if (photoIndex === undefined) return;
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
    console.error('Не удалось показать снимок подарка', error);
    container.classList.add('is-unavailable');
    container.textContent = 'Не удалось показать 3D-снимок на этом устройстве. Подарок можно открыть по кнопке ниже.';
  }
}

function showBrokenLink(): void {
  if (contentElement) contentElement.hidden = true;
  if (errorElement) errorElement.hidden = false;
  document.title = 'Ссылка повреждена — Снимок подарка';
}

function showSnapshot(config: SharedGiftConfig): void {
  if (errorElement) errorElement.hidden = true;
  if (contentElement) contentElement.hidden = false;

  if (fromElement) {
    fromElement.textContent = config.from ? `От: ${config.from}` : 'Подарок для тебя';
    fromElement.hidden = !config.from && !config.msg;
  }
  if (msgElement) {
    msgElement.textContent = config.msg;
    msgElement.hidden = !config.msg;
  }
  if (captionElement) captionElement.hidden = !config.from && !config.msg;
  if (openLink) {
    openLink.href = `./index.html#gift=${encodeSharedGift(config)}`;
  }
  if (stageElement) void renderSnapshotScene(stageElement, giftFromSharedConfig(config));

  shareButton?.addEventListener('click', async () => {
    const url = window.location.href;
    const nav = navigator as Navigator & {
      share?: (data: { title?: string; text?: string; url?: string }) => Promise<void>;
    };
    if (typeof nav.share === 'function') {
      try {
        await nav.share({
          title: 'Снимок подарка',
          text: 'Смотри, какой подарок я открыл!',
          url,
        });
        setStatus('Ссылка на снимок отправлена');
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }
    if (await copyText(url)) {
      setStatus('Ссылка на снимок скопирована');
    } else {
      setStatus('Не получилось скопировать ссылку на снимок', true);
      window.prompt('Скопируй ссылку на снимок:', url);
    }
  });
}

const state = readSharedGiftStateFromLocation();
if (state.status === 'ok') {
  showSnapshot(state.config);
} else {
  showBrokenLink();
}
