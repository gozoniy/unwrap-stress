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
