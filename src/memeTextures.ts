import * as THREE from 'three';
import { MEME_COUNT, memeAssetUrl } from './memes.ts';

// Matches the 0.954 x 1.074 photo opening of the single-meme picture frame.
const PHOTO_TEXTURE_WIDTH = 576;
const PHOTO_TEXTURE_HEIGHT = 648;
const PAPER_COLOR = '#f4efe5';
const PLACEHOLDER_INK = '#c7bcaa';

const textures = new Map<number, THREE.CanvasTexture>();
const customTextures = new Map<string, THREE.CanvasTexture>();
const memeReady = new Map<number, Promise<void>>();
const customReady = new Map<string, Promise<void>>();

function fillPaper(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = PAPER_COLOR;
  ctx.fillRect(0, 0, PHOTO_TEXTURE_WIDTH, PHOTO_TEXTURE_HEIGHT);
}

function drawPlaceholder(ctx: CanvasRenderingContext2D): void {
  fillPaper(ctx);
  ctx.strokeStyle = '#e3dbcd';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, PHOTO_TEXTURE_WIDTH - 6, PHOTO_TEXTURE_HEIGHT - 6);
  ctx.fillStyle = PLACEHOLDER_INK;
  ctx.font = '700 42px Formular, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('MEME 2026', PHOTO_TEXTURE_WIDTH / 2, PHOTO_TEXTURE_HEIGHT / 2);
}

function drawMeme(ctx: CanvasRenderingContext2D, image: HTMLImageElement): void {
  const width = PHOTO_TEXTURE_WIDTH;
  const height = PHOTO_TEXTURE_HEIGHT;
  fillPaper(ctx);

  const inset = 14;
  const scale = Math.min(
    (width - inset * 2) / Math.max(1, image.naturalWidth),
    (height - inset * 2) / Math.max(1, image.naturalHeight),
  );
  const drawWidth = image.naturalWidth * scale;
  const drawHeight = image.naturalHeight * scale;
  const x = (width - drawWidth) / 2;
  const y = (height - drawHeight) / 2;

  // A small print-like border with a soft shadow so any aspect ratio sits nicely in the mount.
  const border = 7;
  ctx.save();
  ctx.shadowColor = 'rgba(42, 32, 22, 0.38)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 5;
  ctx.fillStyle = '#fffdf8';
  ctx.fillRect(x - border, y - border, drawWidth + border * 2, drawHeight + border * 2);
  ctx.restore();

  ctx.drawImage(image, x, y, drawWidth, drawHeight);
  ctx.strokeStyle = 'rgba(42, 32, 22, 0.2)';
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, drawWidth, drawHeight);
  ctx.strokeStyle = 'rgba(42, 32, 22, 0.12)';
  ctx.lineWidth = 2;
  ctx.strokeRect(x - border, y - border, drawWidth + border * 2, drawHeight + border * 2);
}

export function getMemeTexture(index: number): THREE.CanvasTexture {
  const normalized = ((Math.trunc(index) % MEME_COUNT) + MEME_COUNT) % MEME_COUNT;
  const cached = textures.get(normalized);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = PHOTO_TEXTURE_WIDTH;
  canvas.height = PHOTO_TEXTURE_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  drawPlaceholder(ctx);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  textures.set(normalized, texture);

  memeReady.set(normalized, new Promise<void>((resolve) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      drawMeme(ctx, image);
      texture.needsUpdate = true;
      resolve();
    };
    image.onerror = () => resolve();
    image.src = memeAssetUrl(normalized);
  }));
  return texture;
}

export function whenMemeTextureReady(index: number): Promise<void> {
  const normalized = ((Math.trunc(index) % MEME_COUNT) + MEME_COUNT) % MEME_COUNT;
  return memeReady.get(normalized) ?? Promise.resolve();
}

export function getCustomPhotoTexture(photoSource: string): THREE.CanvasTexture {
  const cached = customTextures.get(photoSource);
  if (cached) return cached;
  if (customTextures.size >= 8) {
    const oldestKey = customTextures.keys().next().value;
    if (oldestKey !== undefined) {
      const oldest = customTextures.get(oldestKey);
      oldest?.dispose();
      customTextures.delete(oldestKey);
      customReady.delete(oldestKey);
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = PHOTO_TEXTURE_WIDTH;
  canvas.height = PHOTO_TEXTURE_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  drawPlaceholder(ctx);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  customTextures.set(photoSource, texture);
  customReady.set(photoSource, new Promise<void>((resolve) => {
    const image = new Image();
    image.decoding = 'async';
    // External image hosts must allow CORS so the canvas stays clean enough
    // for WebGL; data URLs never need it.
    if (!photoSource.startsWith('data:') && !photoSource.startsWith('blob:')) {
      image.crossOrigin = 'anonymous';
    }
    image.onload = () => {
      if (image.naturalWidth > 0 && image.naturalHeight > 0) {
        drawMeme(ctx, image);
        texture.needsUpdate = true;
      }
      resolve();
    };
    image.onerror = () => resolve();
    image.src = photoSource;
  }));
  return texture;
}

export function whenCustomPhotoTextureReady(photoSource: string): Promise<void> {
  return customReady.get(photoSource) ?? Promise.resolve();
}

// Original aspect ratios of the 20 bundled meme images (width / height).
const MEME_ASPECTS = [
  1.083, 1.273, 0.658, 0.8, 0.8, 1.779, 0.754, 0.928, 0.914, 0.8,
  1.069, 0.8, 1.0, 0.99, 0.562, 0.748, 0.764, 1.004, 0.45, 1.002,
];

export function getMemeAspect(index: number): number {
  const normalized = ((Math.trunc(index) % MEME_COUNT) + MEME_COUNT) % MEME_COUNT;
  return MEME_ASPECTS[normalized] ?? 1;
}

const ornamentTextures = new Map<number, THREE.CanvasTexture>();
const ornamentCustomTextures = new Map<string, THREE.CanvasTexture>();
const ornamentReady = new Map<number, Promise<void>>();
const ornamentCustomReady = new Map<string, Promise<void>>();

function artCanvasSize(aspect: number): [number, number] {
  const maxSide = 768;
  if (aspect >= 1) return [maxSide, Math.max(64, Math.round(maxSide / aspect))];
  return [Math.max(64, Math.round(maxSide * aspect)), maxSide];
}

/** Meme picture for an ornament: full original image, no paper mount/border. */
export function getOrnamentMemeTexture(index: number): THREE.CanvasTexture {
  const normalized = ((Math.trunc(index) % MEME_COUNT) + MEME_COUNT) % MEME_COUNT;
  const cached = ornamentTextures.get(normalized);
  if (cached) return cached;

  const [width, height] = artCanvasSize(getMemeAspect(normalized));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  ctx.clearRect(0, 0, width, height);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  ornamentTextures.set(normalized, texture);

  ornamentReady.set(normalized, new Promise<void>((resolve) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(image, 0, 0, width, height);
      texture.needsUpdate = true;
      resolve();
    };
    image.onerror = () => resolve();
    image.src = memeAssetUrl(normalized);
  }));
  return texture;
}

export function whenOrnamentMemeTextureReady(index: number): Promise<void> {
  const normalized = ((Math.trunc(index) % MEME_COUNT) + MEME_COUNT) % MEME_COUNT;
  return ornamentReady.get(normalized) ?? Promise.resolve();
}

/** Custom ornament photo: no paper margin, fitted with original aspect ratio. */
export function getOrnamentCustomPhotoTexture(photoSource: string): THREE.CanvasTexture {
  const cached = ornamentCustomTextures.get(photoSource);
  if (cached) return cached;
  if (ornamentCustomTextures.size >= 8) {
    const oldestKey = ornamentCustomTextures.keys().next().value;
    if (oldestKey !== undefined) {
      const oldest = ornamentCustomTextures.get(oldestKey);
      oldest?.dispose();
      ornamentCustomTextures.delete(oldestKey);
      ornamentCustomReady.delete(oldestKey);
    }
  }
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  ctx.clearRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  ornamentCustomTextures.set(photoSource, texture);
  ornamentCustomReady.set(photoSource, new Promise<void>((resolve) => {
    const image = new Image();
    image.decoding = 'async';
    if (!photoSource.startsWith('data:') && !photoSource.startsWith('blob:')) {
      image.crossOrigin = 'anonymous';
    }
    image.onload = () => {
      if (image.naturalWidth > 0 && image.naturalHeight > 0) {
        ctx.clearRect(0, 0, size, size);
        const scale = Math.min(size / image.naturalWidth, size / image.naturalHeight);
        const drawWidth = image.naturalWidth * scale;
        const drawHeight = image.naturalHeight * scale;
        ctx.drawImage(
          image,
          (size - drawWidth) / 2,
          (size - drawHeight) / 2,
          drawWidth,
          drawHeight,
        );
        texture.needsUpdate = true;
      }
      resolve();
    };
    image.onerror = () => resolve();
    image.src = photoSource;
  }));
  return texture;
}

export function whenOrnamentCustomPhotoTextureReady(photoSource: string): Promise<void> {
  return ornamentCustomReady.get(photoSource) ?? Promise.resolve();
}
