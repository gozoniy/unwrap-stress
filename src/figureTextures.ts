import * as THREE from 'three';
import { FIGURES, figureAssetUrl } from './figurePool.ts';

const TEXTURE_SIZE = 512;
const textures = new Map<number, THREE.CanvasTexture>();
const ready = new Map<number, Promise<void>>();

function normalizeIndex(index: number): number {
  if (FIGURES.length === 0) return 0;
  return ((Math.trunc(index) % FIGURES.length) + FIGURES.length) % FIGURES.length;
}

function drawPlaceholder(ctx: CanvasRenderingContext2D): void {
  ctx.clearRect(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
  ctx.fillStyle = 'rgba(224, 240, 242, 0.85)';
  ctx.beginPath();
  ctx.arc(TEXTURE_SIZE / 2, TEXTURE_SIZE / 2, 150, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#6b8f95';
  ctx.font = '700 44px Formular, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('FIGURE', TEXTURE_SIZE / 2, TEXTURE_SIZE / 2);
}

export function getFigureTexture(index: number): THREE.CanvasTexture {
  const normalized = normalizeIndex(index);
  const cached = textures.get(normalized);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = TEXTURE_SIZE;
  canvas.height = TEXTURE_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context is unavailable');
  drawPlaceholder(ctx);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  textures.set(normalized, texture);

  const url = figureAssetUrl(normalized);
  ready.set(normalized, new Promise<void>((resolve) => {
    if (!url) {
      resolve();
      return;
    }
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      ctx.clearRect(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
      const scale = Math.min(TEXTURE_SIZE / image.naturalWidth, TEXTURE_SIZE / image.naturalHeight);
      const width = image.naturalWidth * scale;
      const height = image.naturalHeight * scale;
      ctx.drawImage(image, (TEXTURE_SIZE - width) / 2, (TEXTURE_SIZE - height) / 2, width, height);
      texture.needsUpdate = true;
      resolve();
    };
    image.onerror = () => resolve();
    image.src = url;
  }));
  return texture;
}

export function whenFigureTextureReady(index: number): Promise<void> {
  return ready.get(normalizeIndex(index)) ?? Promise.resolve();
}
