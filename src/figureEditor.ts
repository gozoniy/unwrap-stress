/**
 * Browser-side editor for 2D acrylic figure stands.
 *
 * Works completely locally in the browser:
 *  - load a photo (file / blob / URL),
 *  - square-crop and resize to 512px,
 *  - automatic border flood-fill cutout with alpha-share validation,
 *  - fallback manual tools: soft eraser brush and click-to-flood-fill erase,
 *  - bake the same translucent die-cut acrylic contour as the asset pipeline,
 *  - export WebP + silhouette mask and persist stands in IndexedDB.
 *
 * Example:
 *   const editor = new FigureStandEditor(canvas, { onFallback: (reason) => ... });
 *   const result = await editor.load(file);
 *   if (!result.ok) editor.setTool('flood'); // manual fallback
 *   await editor.saveStand('My figure');
 */

export type FigureTool = 'eraser' | 'flood';

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AutoCutoutOptions {
  tolerance?: number;
  minAlphaShare?: number;
  maxAlphaShare?: number;
  outputSize?: number;
}

export interface AutoCutoutResult {
  ok: boolean;
  reason?: string;
  alphaShare: number;
  canvas: HTMLCanvasElement;
  usedFallback?: boolean;
}

export interface AcrylicBorderOptions {
  radius?: number;
  padding?: number;
  outerColor?: string;
  innerColor?: string;
  opacity?: number;
}

export interface StandRecord {
  id: string;
  name: string;
  createdAt: number;
  width: number;
  height: number;
  image: Blob;
  mask?: Blob;
  meta?: Record<string, unknown>;
}

export interface FigureStandEditorOptions {
  outputSize?: number;
  onAutoResult?: (result: AutoCutoutResult) => void;
  onFallback?: (reason: string) => void;
  onReady?: (editor: FigureStandEditor) => void;
  onChange?: (editor: FigureStandEditor) => void;
}

const DEFAULT_OUTPUT_SIZE = 512;
const DEFAULT_MIN_ALPHA = 0.15;
const DEFAULT_MAX_ALPHA = 0.85;
const DB_NAME = 'unwrap-stress-figure-stands';
const DB_VERSION = 1;
const STORE_NAME = 'stands';

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function get2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D canvas context is unavailable');
  return ctx;
}

export async function loadImageElement(source: File | Blob | string): Promise<{
  image: HTMLImageElement;
  width: number;
  height: number;
  dispose: () => void;
}> {
  let objectUrl: string | null = null;
  let url: string;
  if (typeof source === 'string') {
    url = source;
  } else {
    objectUrl = URL.createObjectURL(source);
    url = objectUrl;
  }
  const image = new Image();
  if (typeof source === 'string' && !source.startsWith('data:') && !source.startsWith('blob:')) {
    image.crossOrigin = 'anonymous';
  }
  image.decoding = 'async';
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('Could not load image'));
      image.src = url;
    });
    if (typeof image.decode === 'function') {
      try { await image.decode(); } catch { /* decode is best-effort */ }
    }
  } catch (error) {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    throw error;
  }
  return {
    image,
    width: image.naturalWidth || image.width,
    height: image.naturalHeight || image.height,
    dispose: () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    },
  };
}

export function centerSquareCrop(
  width: number,
  height: number,
  zoom = 1,
  offsetX = 0,
  offsetY = 0,
): CropRect {
  const side = Math.max(1, Math.min(width, height) / Math.max(0.25, zoom));
  const cx = width / 2 + offsetX;
  const cy = height / 2 + offsetY;
  const x = Math.max(0, Math.min(width - side, cx - side / 2));
  const y = Math.max(0, Math.min(height - side, cy - side / 2));
  return { x, y, width: side, height: side };
}

export function cropToCanvas(
  image: CanvasImageSource,
  crop: CropRect,
  outputSize = DEFAULT_OUTPUT_SIZE,
): HTMLCanvasElement {
  const canvas = makeCanvas(outputSize, outputSize);
  const ctx = get2d(canvas);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const scale = Math.min(outputSize / Math.max(1, crop.width), outputSize / Math.max(1, crop.height));
  const dw = crop.width * scale;
  const dh = crop.height * scale;
  const dx = (outputSize - dw) / 2;
  const dy = (outputSize - dh) / 2;
  ctx.clearRect(0, 0, outputSize, outputSize);
  ctx.drawImage(image, crop.x, crop.y, crop.width, crop.height, dx, dy, dw, dh);
  return canvas;
}

function colorDistance(
  r1: number, g1: number, b1: number,
  r2: number, g2: number, b2: number,
): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function borderReferenceColor(data: Uint8ClampedArray, width: number, height: number): [number, number, number] {
  let r = 0; let g = 0; let b = 0; let count = 0;
  const sample = (x: number, y: number): void => {
    const offset = (y * width + x) * 4;
    r += data[offset]; g += data[offset + 1]; b += data[offset + 2]; count += 1;
  };
  for (let x = 0; x < width; x += 1) {
    sample(x, 0);
    sample(x, height - 1);
  }
  for (let y = 1; y < height - 1; y += 1) {
    sample(0, y);
    sample(width - 1, y);
  }
  return [r / Math.max(1, count), g / Math.max(1, count), b / Math.max(1, count)];
}

/**
 * Automatic cutout for flat/simple backgrounds: grows from every border pixel
 * through similar colours (local tolerance + distance from the average border
 * colour), then rejects results outside the allowed alpha-share range.
 */
export function autoCutoutCanvas(
  canvas: HTMLCanvasElement,
  options: AutoCutoutOptions = {},
): AutoCutoutResult {
  const tolerance = options.tolerance ?? 30;
  const minAlphaShare = options.minAlphaShare ?? DEFAULT_MIN_ALPHA;
  const maxAlphaShare = options.maxAlphaShare ?? DEFAULT_MAX_ALPHA;
  const width = canvas.width;
  const height = canvas.height;
  const ctx = get2d(canvas);
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;
  const [refR, refG, refB] = borderReferenceColor(data, width, height);
  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const push = (index: number): void => {
    if (visited[index]) return;
    const offset = index * 4;
    if (data[offset + 3] === 0) {
      visited[index] = 1;
      return;
    }
    const local = colorDistance(data[offset], data[offset + 1], data[offset + 2], refR, refG, refB);
    // Border pixels far from the average background are treated as subject.
    if (local > tolerance * 2.25) return;
    visited[index] = 1;
    queue[tail] = index;
    tail += 1;
  };

  for (let x = 0; x < width; x += 1) {
    push(x);
    push((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y += 1) {
    push(y * width);
    push(y * width + width - 1);
  }

  const referenceLimit = tolerance * 2.25;
  while (head < tail) {
    const index = queue[head];
    head += 1;
    const x = index % width;
    const y = Math.floor(index / width);
    const offset = index * 4;
    const r = data[offset];
    const g = data[offset + 1];
    const b = data[offset + 2];
    data[offset + 3] = 0;
    const visit = (nx: number, ny: number): void => {
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) return;
      const nIndex = ny * width + nx;
      if (visited[nIndex]) return;
      const nOffset = nIndex * 4;
      if (data[nOffset + 3] === 0) {
        visited[nIndex] = 1;
        return;
      }
      if (colorDistance(data[nOffset], data[nOffset + 1], data[nOffset + 2], r, g, b) > tolerance) return;
      if (colorDistance(data[nOffset], data[nOffset + 1], data[nOffset + 2], refR, refG, refB) > referenceLimit) return;
      visited[nIndex] = 1;
      queue[tail] = nIndex;
      tail += 1;
    };
    visit(x - 1, y);
    visit(x + 1, y);
    visit(x, y - 1);
    visit(x, y + 1);
  }

  // Feather the cutout edge one pixel to avoid a hard stair-step.
  const alphaCopy = new Uint8ClampedArray(total);
  for (let i = 0; i < total; i += 1) alphaCopy[i] = data[i * 4 + 3];
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x;
      const offset = index * 4;
      if (alphaCopy[index] === 0) continue;
      let transparentNeighbors = 0;
      if (alphaCopy[index - 1] === 0) transparentNeighbors += 1;
      if (alphaCopy[index + 1] === 0) transparentNeighbors += 1;
      if (alphaCopy[index - width] === 0) transparentNeighbors += 1;
      if (alphaCopy[index + width] === 0) transparentNeighbors += 1;
      if (transparentNeighbors > 0) {
        data[offset + 3] = Math.round(255 * (1 - transparentNeighbors * 0.17));
      }
    }
  }

  ctx.putImageData(imageData, 0, 0);
  let foreground = 0;
  for (let i = 0; i < total; i += 1) {
    if (data[i * 4 + 3] > 128) foreground += 1;
  }
  const alphaShare = foreground / Math.max(1, total);
  if (alphaShare < minAlphaShare) {
    return { ok: false, reason: `alpha share ${alphaShare.toFixed(3)} < ${minAlphaShare}`, alphaShare, canvas };
  }
  if (alphaShare > maxAlphaShare) {
    return { ok: false, reason: `alpha share ${alphaShare.toFixed(3)} > ${maxAlphaShare}`, alphaShare, canvas };
  }
  return { ok: true, alphaShare, canvas };
}

/** Click-to-remove connected similar colours (manual magic-wand fallback). */
export function floodFillRemove(
  canvas: HTMLCanvasElement,
  x: number,
  y: number,
  tolerance = 34,
): number {
  const px = Math.max(0, Math.min(canvas.width - 1, Math.round(x)));
  const py = Math.max(0, Math.min(canvas.height - 1, Math.round(y)));
  const width = canvas.width;
  const height = canvas.height;
  const ctx = get2d(canvas);
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;
  const seedOffset = (py * width + px) * 4;
  if (data[seedOffset + 3] === 0) return 0;
  const seedR = data[seedOffset];
  const seedG = data[seedOffset + 1];
  const seedB = data[seedOffset + 2];
  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;
  const start = py * width + px;
  visited[start] = 1;
  queue[tail] = start;
  tail += 1;
  let removed = 0;
  while (head < tail) {
    const index = queue[head];
    head += 1;
    const cx = index % width;
    const cy = Math.floor(index / width);
    const offset = index * 4;
    if (data[offset + 3] === 0) continue;
    if (colorDistance(data[offset], data[offset + 1], data[offset + 2], seedR, seedG, seedB) > tolerance) continue;
    data[offset + 3] = 0;
    removed += 1;
    const visit = (nx: number, ny: number): void => {
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) return;
      const nIndex = ny * width + nx;
      if (visited[nIndex]) return;
      visited[nIndex] = 1;
      queue[tail] = nIndex;
      tail += 1;
    };
    visit(cx - 1, cy);
    visit(cx + 1, cy);
    visit(cx, cy - 1);
    visit(cx, cy + 1);
  }
  ctx.putImageData(imageData, 0, 0);
  return removed;
}

/** Soft round eraser brush. */
export function eraseCircle(
  canvas: HTMLCanvasElement,
  x: number,
  y: number,
  radius: number,
  softness = 0.35,
): void {
  const ctx = get2d(canvas);
  const left = Math.max(0, Math.floor(x - radius));
  const top = Math.max(0, Math.floor(y - radius));
  const right = Math.min(canvas.width, Math.ceil(x + radius));
  const bottom = Math.min(canvas.height, Math.ceil(y + radius));
  if (right <= left || bottom <= top) return;
  const width = right - left;
  const height = bottom - top;
  const imageData = ctx.getImageData(left, top, width, height);
  const data = imageData.data;
  const inner = radius * (1 - softness);
  for (let py = top; py < bottom; py += 1) {
    for (let px = left; px < right; px += 1) {
      const distance = Math.hypot(px - x, py - y);
      if (distance >= radius) continue;
      const strength = distance <= inner
        ? 1
        : Math.max(0, 1 - (distance - inner) / Math.max(0.001, radius - inner));
      const offset = ((py - top) * width + (px - left)) * 4;
      data[offset + 3] = Math.round(data[offset + 3] * (1 - strength));
    }
  }
  ctx.putImageData(imageData, left, top);
}

function distanceTransform(alpha: Uint8ClampedArray, width: number, height: number): Float32Array {
  const total = width * height;
  const dist = new Float32Array(total);
  const INF = 1e9;
  for (let i = 0; i < total; i += 1) dist[i] = alpha[i * 4 + 3] > 52 ? 0 : INF;
  const diagonal = Math.SQRT2;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      let best = dist[i];
      if (x > 0) best = Math.min(best, dist[i - 1] + 1);
      if (y > 0) {
        best = Math.min(best, dist[i - width] + 1);
        if (x > 0) best = Math.min(best, dist[i - width - 1] + diagonal);
        if (x < width - 1) best = Math.min(best, dist[i - width + 1] + diagonal);
      }
      dist[i] = best;
    }
  }
  for (let y = height - 1; y >= 0; y -= 1) {
    for (let x = width - 1; x >= 0; x -= 1) {
      const i = y * width + x;
      let best = dist[i];
      if (x < width - 1) best = Math.min(best, dist[i + 1] + 1);
      if (y < height - 1) {
        best = Math.min(best, dist[i + width] + 1);
        if (x < width - 1) best = Math.min(best, dist[i + width + 1] + diagonal);
        if (x > 0) best = Math.min(best, dist[i + width - 1] + diagonal);
      }
      dist[i] = best;
    }
  }
  return dist;
}

function parseHexColor(value: string): [number, number, number] {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(value.trim());
  if (!match) return [255, 255, 255];
  const hex = match[1];
  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16),
  ];
}

/** Bakes the clear/white acrylic die-cut contour around the cutout. */
export function addAcrylicBorder(
  canvas: HTMLCanvasElement,
  options: AcrylicBorderOptions = {},
): HTMLCanvasElement {
  const radius = Math.max(0, options.radius ?? 9);
  const padding = Math.max(0, options.padding ?? 10);
  const opacity = Math.max(0, Math.min(1, options.opacity ?? 0.9));
  const outer = parseHexColor(options.outerColor ?? '#cdeef4');
  const inner = parseHexColor(options.innerColor ?? '#fafefd');
  const width = canvas.width;
  const height = canvas.height;
  // Reserve room so the acrylic contour is never clipped at the canvas edge.
  const margin = Math.min(Math.floor(Math.min(width, height) * 0.2), padding + Math.ceil(radius));
  const fitted = makeCanvas(width, height);
  const fitCtx = get2d(fitted);
  if (margin > 0) {
    fitCtx.imageSmoothingEnabled = true;
    fitCtx.imageSmoothingQuality = 'high';
    fitCtx.drawImage(canvas, margin, margin, width - margin * 2, height - margin * 2);
  } else {
    fitCtx.drawImage(canvas, 0, 0);
  }
  const source = fitCtx.getImageData(0, 0, width, height);
  const dist = distanceTransform(source.data, width, height);
  const output = makeCanvas(width, height);
  const outCtx = get2d(output);
  const out = outCtx.createImageData(width, height);
  const data = source.data;
  const outData = out.data;
  for (let i = 0; i < width * height; i += 1) {
    const offset = i * 4;
    const fgA = data[offset + 3] / 255;
    const d = dist[i];
    const inBorder = d <= radius;
    if (!inBorder && fgA <= 0) continue;
    const t = Math.max(0, Math.min(1, d / Math.max(0.001, radius)));
    const rimA = inBorder ? opacity * (1 - 0.2 * t) : 0;
    const edgeDark = inBorder && d > radius - 1.8 ? 0.88 : 1;
    const rimR = (outer[0] * t + inner[0] * (1 - t)) * edgeDark;
    const rimG = (outer[1] * t + inner[1] * (1 - t)) * edgeDark;
    const rimB = (outer[2] * t + inner[2] * (1 - t)) * edgeDark;
    const outA = fgA + rimA * (1 - fgA);
    if (outA <= 0.001) continue;
    outData[offset] = Math.round((data[offset] * fgA + rimR * rimA * (1 - fgA)) / outA);
    outData[offset + 1] = Math.round((data[offset + 1] * fgA + rimG * rimA * (1 - fgA)) / outA);
    outData[offset + 2] = Math.round((data[offset + 2] * fgA + rimB * rimA * (1 - fgA)) / outA);
    outData[offset + 3] = Math.round(outA * 255);
  }
  outCtx.putImageData(out, 0, 0);
  return output;
}

export function createSilhouetteMask(canvas: HTMLCanvasElement, radius = 9): HTMLCanvasElement {
  const width = canvas.width;
  const height = canvas.height;
  const ctx = get2d(canvas);
  const source = ctx.getImageData(0, 0, width, height);
  const dist = distanceTransform(source.data, width, height);
  const mask = makeCanvas(width, height);
  const maskCtx = get2d(mask);
  const imageData = maskCtx.createImageData(width, height);
  for (let i = 0; i < width * height; i += 1) {
    const value = dist[i] <= radius ? 255 : 0;
    const offset = i * 4;
    imageData.data[offset] = value;
    imageData.data[offset + 1] = value;
    imageData.data[offset + 2] = value;
    imageData.data[offset + 3] = 255;
  }
  maskCtx.putImageData(imageData, 0, 0);
  return mask;
}

export function canvasToBlob(
  canvas: HTMLCanvasElement,
  type = 'image/webp',
  quality = 0.92,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Canvas export failed'));
    }, type, quality);
  });
}

function openStandDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open IndexedDB'));
  });
}

function txDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export async function saveStand(
  record: Omit<StandRecord, 'id' | 'createdAt'> & { id?: string; createdAt?: number },
): Promise<StandRecord> {
  const stored: StandRecord = {
    ...record,
    id: record.id ?? `stand-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: record.createdAt ?? Date.now(),
  };
  const db = await openStandDb();
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(stored);
    await txDone(tx);
  } finally {
    db.close();
  }
  return stored;
}

export async function listStands(): Promise<StandRecord[]> {
  const db = await openStandDb();
  try {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const request = tx.objectStore(STORE_NAME).getAll();
    const result = await new Promise<StandRecord[]>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result as StandRecord[]);
      request.onerror = () => reject(request.error ?? new Error('Could not read stands'));
    });
    await txDone(tx);
    return result.sort((a, b) => b.createdAt - a.createdAt);
  } finally {
    db.close();
  }
}

export async function deleteStand(id: string): Promise<void> {
  const db = await openStandDb();
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export class FigureStandEditor {
  readonly canvas: HTMLCanvasElement;
  readonly outputSize: number;
  tool: FigureTool = 'eraser';
  brushRadius = 18;
  brushSoftness = 0.35;
  floodTolerance = 34;
  autoTolerance = 30;

  private readonly options: FigureStandEditorOptions;
  private sourceCanvas: HTMLCanvasElement | null = null;
  private history: ImageData[] = [];
  private drawing = false;
  private lastX = 0;
  private lastY = 0;
  private pointerId: number | null = null;

  constructor(canvas: HTMLCanvasElement, options: FigureStandEditorOptions = {}) {
    this.canvas = canvas;
    this.options = options;
    this.outputSize = options.outputSize ?? DEFAULT_OUTPUT_SIZE;
    this.attachPointerHandlers();
  }

  get hasSource(): boolean {
    return this.sourceCanvas !== null;
  }

  async load(source: File | Blob | string, crop?: CropRect): Promise<AutoCutoutResult> {
    const loaded = await loadImageElement(source);
    try {
      const rect = crop ?? centerSquareCrop(loaded.width, loaded.height);
      this.sourceCanvas = cropToCanvas(loaded.image, rect, this.outputSize);
      this.history = [];
      this.copySourceToWorking();
      const result = await this.autoCutout();
      this.options.onReady?.(this);
      this.options.onChange?.(this);
      return result;
    } finally {
      loaded.dispose();
    }
  }

  async loadCanvas(source: HTMLCanvasElement): Promise<AutoCutoutResult> {
    this.sourceCanvas = makeCanvas(this.outputSize, this.outputSize);
    const ctx = get2d(this.sourceCanvas);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const scale = Math.min(this.outputSize / source.width, this.outputSize / source.height);
    const dw = source.width * scale;
    const dh = source.height * scale;
    ctx.drawImage(source, (this.outputSize - dw) / 2, (this.outputSize - dh) / 2, dw, dh);
    this.history = [];
    this.copySourceToWorking();
    const result = await this.autoCutout();
    this.options.onReady?.(this);
    this.options.onChange?.(this);
    return result;
  }

  private copySourceToWorking(): void {
    this.canvas.width = this.outputSize;
    this.canvas.height = this.outputSize;
    const ctx = get2d(this.canvas);
    ctx.clearRect(0, 0, this.outputSize, this.outputSize);
    if (this.sourceCanvas) ctx.drawImage(this.sourceCanvas, 0, 0);
  }

  async autoCutout(options: AutoCutoutOptions = {}): Promise<AutoCutoutResult> {
    if (!this.sourceCanvas) throw new Error('No image loaded');
    this.canvas.width = this.outputSize;
    this.canvas.height = this.outputSize;
    const ctx = get2d(this.canvas);
    ctx.clearRect(0, 0, this.outputSize, this.outputSize);
    ctx.drawImage(this.sourceCanvas, 0, 0);
    const result = autoCutoutCanvas(this.canvas, {
      tolerance: options.tolerance ?? this.autoTolerance,
      minAlphaShare: options.minAlphaShare,
      maxAlphaShare: options.maxAlphaShare,
    });
    if (result.ok) {
      this.options.onAutoResult?.(result);
    } else {
      // Keep the original image and hand control to manual eraser / flood-fill.
      this.copySourceToWorking();
      this.tool = 'flood';
      result.usedFallback = true;
      this.options.onFallback?.(result.reason ?? 'auto cutout failed');
    }
    this.options.onChange?.(this);
    return result;
  }

  async applyCrop(crop: CropRect): Promise<AutoCutoutResult> {
    if (!this.sourceCanvas) throw new Error('No image loaded');
    const cropped = cropToCanvas(
      this.sourceCanvas,
      {
        x: Math.max(0, Math.min(this.sourceCanvas.width, crop.x)),
        y: Math.max(0, Math.min(this.sourceCanvas.height, crop.y)),
        width: Math.max(1, Math.min(this.sourceCanvas.width, crop.width)),
        height: Math.max(1, Math.min(this.sourceCanvas.height, crop.height)),
      },
      this.outputSize,
    );
    this.sourceCanvas = cropped;
    this.history = [];
    this.copySourceToWorking();
    return this.autoCutout();
  }

  setTool(tool: FigureTool): void {
    this.tool = tool;
  }

  private pushHistory(): void {
    const ctx = get2d(this.canvas);
    this.history.push(ctx.getImageData(0, 0, this.canvas.width, this.canvas.height));
    if (this.history.length > 20) this.history.shift();
  }

  undo(): boolean {
    const previous = this.history.pop();
    if (!previous) return false;
    get2d(this.canvas).putImageData(previous, 0, 0);
    this.options.onChange?.(this);
    return true;
  }

  reset(): void {
    this.history = [];
    this.copySourceToWorking();
    this.options.onChange?.(this);
  }

  eraseAt(x: number, y: number): void {
    eraseCircle(this.canvas, x, y, this.brushRadius, this.brushSoftness);
    this.options.onChange?.(this);
  }

  floodAt(x: number, y: number): number {
    const removed = floodFillRemove(this.canvas, x, y, this.floodTolerance);
    this.options.onChange?.(this);
    return removed;
  }

  attachPointerHandlers(target: HTMLElement = this.canvas): void {
    target.style.touchAction = 'none';
    target.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      const point = this.toCanvasPoint(event.clientX, event.clientY);
      if (!point) return;
      this.pointerId = event.pointerId;
      target.setPointerCapture?.(event.pointerId);
      this.pushHistory();
      if (this.tool === 'flood') {
        this.floodAt(point.x, point.y);
        this.drawing = false;
        this.pointerId = null;
      } else {
        this.drawing = true;
        this.lastX = point.x;
        this.lastY = point.y;
        this.eraseAt(point.x, point.y);
      }
      event.preventDefault();
    });
    target.addEventListener('pointermove', (event) => {
      if (!this.drawing || event.pointerId !== this.pointerId) return;
      const point = this.toCanvasPoint(event.clientX, event.clientY);
      if (!point) return;
      const distance = Math.hypot(point.x - this.lastX, point.y - this.lastY);
      const steps = Math.max(1, Math.ceil(distance / Math.max(2, this.brushRadius * 0.35)));
      for (let step = 1; step <= steps; step += 1) {
        const t = step / steps;
        this.eraseAt(
          this.lastX + (point.x - this.lastX) * t,
          this.lastY + (point.y - this.lastY) * t,
        );
      }
      this.lastX = point.x;
      this.lastY = point.y;
      event.preventDefault();
    });
    const finish = (event: PointerEvent): void => {
      if (event.pointerId !== this.pointerId) return;
      this.drawing = false;
      this.pointerId = null;
    };
    target.addEventListener('pointerup', finish);
    target.addEventListener('pointercancel', finish);
  }

  private toCanvasPoint(clientX: number, clientY: number): { x: number; y: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * this.canvas.width,
      y: ((clientY - rect.top) / rect.height) * this.canvas.height,
    };
  }

  createFinishedCanvas(options: AcrylicBorderOptions = {}): HTMLCanvasElement {
    return addAcrylicBorder(this.canvas, options);
  }

  async exportStand(name = 'Figure', options: AcrylicBorderOptions & { radius?: number } = {}): Promise<StandRecord> {
    const radius = options.radius ?? 9;
    const finished = this.createFinishedCanvas({ ...options, radius });
    const image = await canvasToBlob(finished, 'image/webp', 0.94);
    const maskCanvas = createSilhouetteMask(this.canvas, radius);
    const mask = await canvasToBlob(maskCanvas, 'image/png');
    return saveStand({
      name,
      width: finished.width,
      height: finished.height,
      image,
      mask,
      meta: { radius, tool: this.tool },
    });
  }

  async saveStand(name = 'Figure', options: AcrylicBorderOptions = {}): Promise<StandRecord> {
    return this.exportStand(name, options);
  }
}
