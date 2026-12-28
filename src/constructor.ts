import {
  PALETTES,
  randomBoxColor,
  type ItemKind,
  type WrapperPattern,
} from './generator.ts';
import { PRESET_IDS, type PresetId } from './presets.ts';
import { MEME_COUNT, memeAssetUrl } from './memes.ts';
import { FIGURE_COUNT, figureAssetUrl } from './figurePool.ts';
import {
  encodeSharedGift,
  giftFromSharedConfig,
  type SharedGiftBoxConfig,
  type SharedGiftConfig,
  type SharedGiftLayerConfig,
} from './shareGift.ts';
import { GiftPreview } from './preview.ts';
import { initI18n, onLanguageChange, t } from './i18n.ts';
import { shortenUrl } from './shortLink.ts';
import { trackGoal } from './analytics.ts';
import './constructor.css';

initI18n();

const $ = <T extends HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element #${id}`);
  return element as T;
};

const kindSelect = $<HTMLSelectElement>('kind');
const boxesSelect = $<HTMLSelectElement>('boxes');
const boxesConfigElement = $<HTMLDivElement>('boxes-config');
const ribbonInput = $<HTMLInputElement>('ribbon');
const snowInput = $<HTMLInputElement>('snow');
const tearOpenInput = $<HTMLInputElement>('tearOpen');
const boxlessInput = $<HTMLInputElement>('boxless');
const boxlessRow = $<HTMLLabelElement>('boxless-row');
const fromInput = $<HTMLInputElement>('from');
const msgInput = $<HTMLTextAreaElement>('msg');
const frameSection = $<HTMLDivElement>('frame-section');
const memeSelect = $<HTMLSelectElement>('meme');
const memePreview = $<HTMLImageElement>('meme-preview');
const photoUrlInput = $<HTMLInputElement>('photo-url');
const photoStatus = $<HTMLElement>('photo-status');
const photoInput = $<HTMLInputElement>('photo');
const photoRow = $<HTMLDivElement>('photo-row');
const photoPreview = $<HTMLImageElement>('photo-preview');
const photoClear = $<HTMLButtonElement>('photo-clear');
const previewStage = $<HTMLDivElement>('preview-stage');
const previewHint = $<HTMLDivElement>('preview-hint');
const previewReset = $<HTMLButtonElement>('preview-reset');
const previewFinish = $<HTMLButtonElement>('preview-finish');
const summary = $<HTMLElement>('summary');
const linkInput = $<HTMLInputElement>('link');
const copyButton = $<HTMLButtonElement>('copy');
const shortLinkRow = $<HTMLDivElement>('short-link-row');
const shortLinkInput = $<HTMLInputElement>('short-link');
const copyShortButton = $<HTMLButtonElement>('copy-short');
const shareButton = $<HTMLButtonElement>('share');
const statusElement = $<HTMLElement>('status');
const openLink = $<HTMLAnchorElement>('open-link');

const PATTERNS: WrapperPattern[] = [
  'plain',
  'stripes',
  'dots',
  'snowflakes',
  'plaid',
  'chevron',
  'stars',
  'hearts',
  'gingham',
];

const PALETTE_NAMES = PALETTES.map((palette) => palette.name);

const kindLabel = (kind: ItemKind): string => t(`kind.${kind}`);
const presetLabel = (preset: PresetId): string => t(`preset.${preset}`);
const patternLabel = (pattern: WrapperPattern): string => t(`pattern.${pattern}`);
const paletteLabel = (palette: string): string => (
  PALETTE_NAMES.includes(palette) ? t(`palette.${palette}`) : palette
);

function pick<T>(values: readonly T[]): T {
  return values[Math.min(values.length - 1, Math.floor(Math.random() * values.length))];
}

function makeRandomLayer(
  exclude?: SharedGiftLayerConfig,
  avoidPalette?: string,
): SharedGiftLayerConfig {
  const presetOptions = PRESET_IDS.filter((preset) => preset !== exclude?.preset);
  const paletteOptions = PALETTE_NAMES.filter(
    (palette) => palette !== exclude?.palette && palette !== avoidPalette,
  );
  const preset = pick(presetOptions.length > 0 ? presetOptions : PRESET_IDS);
  const palette = preset === 'kraft' && paletteOptions.includes('kraft') && Math.random() < 0.75
    ? 'kraft'
    : pick(paletteOptions.length > 0 ? paletteOptions : PALETTE_NAMES);
  return {
    preset,
    palette,
    pattern: pick(PATTERNS),
    shift: [Math.random(), Math.random()],
  };
}

function createRandomBox(avoidPalette?: string): SharedGiftBoxConfig {
  const layerCount = Math.random() < 0.55 ? 1 : 2;
  const layers: SharedGiftLayerConfig[] = [];
  let previous: SharedGiftLayerConfig | undefined;
  for (let index = 0; index < layerCount; index += 1) {
    const layer = makeRandomLayer(previous, index === 0 ? avoidPalette : undefined);
    layers.push(layer);
    previous = layer;
  }
  return { color: hexColor(randomBoxColor()), layers };
}

let boxConfigs: SharedGiftBoxConfig[] = [{
  color: '#f1efea',
  layers: [{ preset: 'mirrorFoil', palette: 'ruby', pattern: 'plain', shift: [0.17, 0.36] }],
}];
let customPhotoUrl: string | null = null;
let customPhotoDataUrl: string | null = null;
let photoLoadToken = 0;
let photoUrlLoadToken = 0;
let photoUrlTimer: number | null = null;
let photoStatusState: { key: string; warn: boolean } | null = null;
let preview: GiftPreview | null = null;
let lastPreviewKey = '';
let previewUpdateTimer: number | null = null;
let currentLongLink = '';
let currentShortLink = '';
let linkVersion = 0;
let autoShortenTimer: number | null = null;
let longLinkWarning = '';
const AUTO_SHORTEN_DELAY_MS = 600;

function makeElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function hexColor(value: number): string {
  return `#${value.toString(16).padStart(6, '0')}`;
}

function addOptions<T extends string>(
  select: HTMLSelectElement,
  values: readonly T[],
  labelFor: (value: T) => string,
): void {
  select.textContent = '';
  for (const value of values) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = labelFor(value);
    select.appendChild(option);
  }
}

function makeSelect<T extends string>(
  options: readonly T[],
  labelFor: (value: T) => string,
  value: T,
  dataset: { box: number; layer?: number; field: string },
): HTMLSelectElement {
  const select = document.createElement('select');
  addOptions(select, options, labelFor);
  select.value = value;
  select.dataset.box = String(dataset.box);
  select.dataset.field = dataset.field;
  if (dataset.layer !== undefined) select.dataset.layer = String(dataset.layer);
  return select;
}

function makeField(labelText: string, control: HTMLElement, className: string): HTMLLabelElement {
  const field = makeElement('label', className);
  const span = makeElement('span', undefined, labelText);
  field.append(span, control);
  return field;
}

function isBoxlessMode(): boolean {
  return kindSelect.value === 'painting' && boxlessInput.checked;
}

function itemHasPicture(): boolean {
  return kindSelect.value === 'painting' || kindSelect.value === 'ornament' || kindSelect.value === 'figure';
}

function pictureCountForKind(): number {
  return kindSelect.value === 'figure' ? Math.max(1, FIGURE_COUNT) : MEME_COUNT;
}

function picturePreviewUrl(index: number): string {
  return kindSelect.value === 'figure' ? figureAssetUrl(index) : memeAssetUrl(index);
}

function renderBoxes(): void {
  boxesConfigElement.textContent = '';
  const visibleBoxCount = isBoxlessMode() ? 1 : boxConfigs.length;
  boxConfigs.slice(0, visibleBoxCount).forEach((box, boxIndex) => {
    const card = makeElement('div', 'box-card');

    const head = makeElement('div', 'box-card__head');
    const title = makeElement('div', 'box-card__title');
    title.append(
      makeElement('span', undefined, t('constructor.boxTitle', { n: boxIndex + 1 })),
      makeElement(
        'span',
        'box-card__badge',
        boxIndex === 0 ? t('constructor.outerBox') : t('constructor.innerBox'),
      ),
    );

    const controls = makeElement('div', 'box-card__controls');

    const colorInput = document.createElement('input');
    colorInput.type = 'color';
    colorInput.value = box.color;
    colorInput.dataset.box = String(boxIndex);
    colorInput.dataset.field = 'boxColor';
    colorInput.setAttribute('aria-label', t('constructor.boxColorAria', { n: boxIndex + 1 }));

    const layerCountSelect = makeSelect(
      ['1', '2', '3'],
      (value) => value,
      String(box.layers.length),
      { box: boxIndex, field: 'layerCount' },
    );
    layerCountSelect.setAttribute('aria-label', t('constructor.layersAria', { n: boxIndex + 1 }));

    controls.append(
      makeField(t('constructor.boxColor'), colorInput, 'compact-field'),
      makeField(t('constructor.layersCount'), layerCountSelect, 'compact-field'),
    );
    head.append(title, controls);
    card.append(head);

    const layers = makeElement('div', 'box-card__layers');
    box.layers.forEach((layer, layerIndex) => {
      const row = makeElement('div', 'layer-row');

      const presetSelect = makeSelect(
        PRESET_IDS,
        (preset) => presetLabel(preset),
        layer.preset,
        { box: boxIndex, layer: layerIndex, field: 'layerPreset' },
      );
      const patternSelect = makeSelect(
        PATTERNS,
        (pattern) => patternLabel(pattern),
        layer.pattern,
        { box: boxIndex, layer: layerIndex, field: 'layerPattern' },
      );

      const palettePicker = makeElement('div', 'palette-picker');
      palettePicker.setAttribute('role', 'group');
      palettePicker.setAttribute('aria-label', t('constructor.paletteAria', { n: layerIndex + 1 }));
      for (const palette of PALETTES) {
        const swatch = makeElement('button', 'palette-swatch');
        swatch.type = 'button';
        swatch.dataset.box = String(boxIndex);
        swatch.dataset.layer = String(layerIndex);
        swatch.dataset.field = 'layerPalette';
        swatch.dataset.value = palette.name;
        swatch.style.setProperty('--swatch-color', hexColor(palette.wrap));
        const label = paletteLabel(palette.name);
        swatch.title = label;
        swatch.setAttribute('aria-label', label);
        const selected = layer.palette === palette.name;
        swatch.setAttribute('aria-pressed', String(selected));
        swatch.classList.toggle('is-selected', selected);
        palettePicker.append(swatch);
      }
      const paletteField = makeElement('div', 'compact-field compact-field--palette');
      paletteField.append(
        makeElement('span', undefined, t('constructor.layerPalette')),
        palettePicker,
      );

      row.append(
        makeElement('div', 'layer-row__title', t('constructor.layerTitle', { n: layerIndex + 1 })),
        makeField(t('constructor.layerPreset'), presetSelect, 'compact-field'),
        paletteField,
        makeField(t('constructor.layerPattern'), patternSelect, 'compact-field'),
      );
      layers.append(row);
    });
    card.append(layers);
    boxesConfigElement.append(card);
  });
  if (isBoxlessMode()) {
    boxesConfigElement.append(makeElement(
      'p',
      'help',
      t('constructor.boxlessHelp'),
    ));
  }
}

function resizeBoxLayers(box: SharedGiftBoxConfig, count: number): void {
  const target = Math.max(1, Math.min(3, count));
  if (box.layers.length === target) return;
  if (box.layers.length > target) {
    box.layers.length = target;
    return;
  }
  while (box.layers.length < target) {
    box.layers.push(makeRandomLayer(box.layers[box.layers.length - 1]));
  }
}

function syncBoxCount(): void {
  const count = Math.max(1, Math.min(4, Number.parseInt(boxesSelect.value, 10) || 1));
  if (boxConfigs.length === count) return;
  if (boxConfigs.length > count) {
    boxConfigs.length = count;
  } else {
    while (boxConfigs.length < count) {
      const parent = boxConfigs[boxConfigs.length - 1];
      boxConfigs.push(createRandomBox(parent?.layers[0]?.palette));
    }
  }
  renderBoxes();
  updateLink();
}

function fillPictureOptions(preserveValue = false): void {
  const current = preserveValue ? Number.parseInt(memeSelect.value, 10) || 0 : 0;
  const count = pictureCountForKind();
  memeSelect.textContent = '';
  for (let index = 0; index < count; index += 1) {
    const option = document.createElement('option');
    option.value = String(index);
    option.textContent = t('constructor.memeOption', { n: index + 1 });
    memeSelect.appendChild(option);
  }
  const clamped = Math.max(0, Math.min(count - 1, current));
  memeSelect.value = String(clamped);
  memePreview.src = picturePreviewUrl(clamped);
}

const SELECTABLE_KINDS: ItemKind[] = ['painting', 'ornament', 'figure'];

function fillSelects(preserveValues = false): void {
  const requestedKind = preserveValues ? kindSelect.value : 'painting';
  const currentKind = SELECTABLE_KINDS.includes(requestedKind as ItemKind) ? requestedKind : 'painting';
  const currentMeme = preserveValues ? memeSelect.value : '0';
  addOptions(kindSelect, SELECTABLE_KINDS, (kind) => kindLabel(kind));
  kindSelect.value = currentKind;
  fillPictureOptions(false);
  const count = pictureCountForKind();
  memeSelect.value = String(Math.max(0, Math.min(count - 1, Number.parseInt(currentMeme, 10) || 0)));
  memePreview.src = picturePreviewUrl(Number.parseInt(memeSelect.value, 10) || 0);
}

function readConfig(): SharedGiftConfig {
  const kind = kindSelect.value as ItemKind;
  const boxless = kind === 'painting' && boxlessInput.checked;
  const boxes = boxless ? boxConfigs.slice(0, 1) : boxConfigs;
  const config: SharedGiftConfig = {
    v: 2,
    from: fromInput.value.trim(),
    msg: msgInput.value.trim(),
    kind,
    boxes: boxes.map((box) => ({
      color: box.color,
      layers: box.layers.map((layer) => ({
        preset: layer.preset,
        palette: layer.palette,
        pattern: layer.pattern,
        ...(layer.shift ? { shift: [layer.shift[0], layer.shift[1]] as [number, number] } : {}),
      })),
    })),
    snow: snowInput.checked,
    ribbon: ribbonInput.checked,
    tearOpen: !boxless && tearOpenInput.checked,
    boxless,
    meme: Math.max(
      0,
      Math.min(
        (kind === 'figure' ? Math.max(1, FIGURE_COUNT) : MEME_COUNT) - 1,
        Number.parseInt(memeSelect.value, 10) || 0,
      ),
    ),
  };
  if (kind === 'painting' || kind === 'ornament' || kind === 'figure') {
    if (customPhotoUrl) config.photoUrl = customPhotoUrl;
    else if (customPhotoDataUrl) config.photo = customPhotoDataUrl;
  }
  return config;
}

function renderPreview(config: SharedGiftConfig): void {
  const details: string[] = [
    t('constructor.summaryInside', { kind: kindLabel(config.kind) }),
  ];
  const layerTotal = config.boxes.reduce((sum, box) => sum + box.layers.length, 0);
  details.push(
    config.boxless
      ? t('constructor.summaryBoxless', { count: layerTotal })
      : t('constructor.summaryCount', { boxes: config.boxes.length, layers: layerTotal }),
  );
  config.boxes.forEach((box, boxIndex) => {
    const boxLabel = t('constructor.summaryBox', { n: boxIndex + 1 })
      + (boxIndex === 0 ? t('constructor.summaryOuter') : '');
    const layers = box.layers.map((layer, layerIndex) => (
      t('constructor.summaryLayer', {
        n: layerIndex + 1,
        preset: presetLabel(layer.preset),
        palette: paletteLabel(layer.palette),
        pattern: patternLabel(layer.pattern),
      })
    )).join('; ');
    details.push(`${boxLabel} [${box.color}]: ${layers}`);
  });

  const extras: string[] = [];
  if (config.ribbon) extras.push(t('constructor.extraRibbon'));
  if (config.snow) extras.push(t('constructor.extraSnow'));
  if (config.tearOpen) extras.push(t('constructor.extraTear'));
  if (config.boxless) extras.push(t('constructor.extraBoxless'));
  if (extras.length > 0) details.push(t('constructor.summaryExtras', { extras: extras.join(', ') }));
  if (config.kind === 'painting' || config.kind === 'ornament' || config.kind === 'figure') {
    details.push(
      config.photoUrl
        ? t('constructor.summaryPhotoUrl')
        : config.photo
          ? t('constructor.summaryPhotoCustom')
          : t('constructor.summaryPhotoMeme', { n: config.meme + 1 }),
    );
  }
  summary.textContent = details.join('\n');
  summary.style.whiteSpace = 'pre-line';
}

function makePreviewKey(config: SharedGiftConfig): string {
  return JSON.stringify({
    kind: config.kind,
    boxes: config.boxes,
    snow: config.snow,
    ribbon: config.ribbon,
    tearOpen: config.tearOpen,
    boxless: config.boxless,
    meme: config.meme,
    photoUrl: config.photoUrl ?? '',
    photo: config.photo
      ? `${config.photo.length}:${config.photo.slice(0, 48)}:${config.photo.slice(-48)}`
      : '',
  });
}

function schedulePreviewUpdate(config: SharedGiftConfig, immediate = false): void {
  const key = makePreviewKey(config);
  if (key === lastPreviewKey) return;
  lastPreviewKey = key;
  if (!preview) return;
  const apply = (): void => {
    previewUpdateTimer = null;
    preview?.setGift(giftFromSharedConfig(config));
  };
  if (previewUpdateTimer !== null) {
    window.clearTimeout(previewUpdateTimer);
    previewUpdateTimer = null;
  }
  if (immediate) apply();
  else previewUpdateTimer = window.setTimeout(apply, 120);
}

function applyShortLink(short: string): void {
  currentShortLink = short;
  shortLinkInput.value = short;
  shortLinkRow.hidden = false;
  openLink.href = short;
}

function clearLongLinkWarning(): void {
  if (longLinkWarning && statusElement.textContent === longLinkWarning) {
    statusElement.textContent = '';
    statusElement.classList.remove('is-warn');
  }
  longLinkWarning = '';
}

async function autoShortenCurrent(version: number, longUrl: string): Promise<void> {
  if (currentShortLink || version !== linkVersion || longUrl !== currentLongLink) return;
  const short = await shortenUrl(longUrl);
  if (!short || version !== linkVersion || longUrl !== currentLongLink) return;
  applyShortLink(short);
  clearLongLinkWarning();
}

function updateLink(immediatePreview = false): void {
  const config = readConfig();
  const link = new URL('./index.html', window.location.href);
  link.hash = `gift=${encodeSharedGift(config)}`;
  linkVersion += 1;
  if (autoShortenTimer !== null) {
    window.clearTimeout(autoShortenTimer);
    autoShortenTimer = null;
  }
  currentLongLink = link.href;
  currentShortLink = '';
  shortLinkInput.value = '';
  shortLinkRow.hidden = true;
  linkInput.value = link.href;
  openLink.href = link.href;
  renderPreview(config);
  schedulePreviewUpdate(config, immediatePreview);
  statusElement.textContent = '';
  statusElement.classList.remove('is-warn');
  longLinkWarning = '';
  if (link.href.length > 4000) {
    longLinkWarning = t('constructor.longLink', { count: link.href.length });
    statusElement.textContent = longLinkWarning;
    statusElement.classList.add('is-warn');
  }
  const version = linkVersion;
  autoShortenTimer = window.setTimeout(() => {
    autoShortenTimer = null;
    void autoShortenCurrent(version, link.href);
  }, AUTO_SHORTEN_DELAY_MS);
}

async function resolveShareLink(): Promise<{ url: string; shortened: boolean }> {
  const version = linkVersion;
  const longUrl = currentLongLink || linkInput.value;
  if (currentShortLink) return { url: currentShortLink, shortened: true };
  if (autoShortenTimer !== null) {
    window.clearTimeout(autoShortenTimer);
    autoShortenTimer = null;
  }
  const short = await shortenUrl(longUrl);
  const unchanged = version === linkVersion && currentLongLink === longUrl;
  if (!short) return { url: unchanged ? longUrl : currentLongLink || linkInput.value, shortened: false };
  if (!unchanged) return { url: currentLongLink || linkInput.value, shortened: false };
  applyShortLink(short);
  clearLongLinkWarning();
  return { url: short, shortened: true };
}

async function writeClipboard(value: string): Promise<boolean> {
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

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read file'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not open image'));
    image.src = src;
  });
}

function normalizePhotoUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 4096) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.href;
  } catch {
    return null;
  }
}

function loadCrossOriginImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not load image URL'));
    image.src = src;
  });
}

function renderPhotoStatus(): void {
  if (!photoStatus) return;
  const key = photoStatusState?.key ?? '';
  photoStatus.textContent = key ? t(key) : '';
  photoStatus.hidden = !key;
  photoStatus.classList.toggle('is-warn', Boolean(photoStatusState?.warn));
}

function setPhotoStatus(key: string | null, warn = false): void {
  photoStatusState = key ? { key, warn } : null;
  renderPhotoStatus();
}

async function compressPhoto(file: File): Promise<string> {
  const sourceUrl = await readFileAsDataUrl(file);
  const image = await loadImage(sourceUrl);
  // Keep the embedded photo small enough that the whole share link stays
  // within messenger limits (Telegram accepts messages up to about 4096 chars).
  const attempts: Array<[number, number]> = [
    [320, 0.68],
    [240, 0.56],
    [200, 0.48],
    [160, 0.4],
    [128, 0.34],
  ];
  const targetLength = 3600;
  let last = sourceUrl;
  for (const [maxSide, quality] of attempts) {
    const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    last = canvas.toDataURL('image/jpeg', quality);
    if (last.length <= targetLength) return last;
  }
  return last;
}

function syncFrameSection(): void {
  const isPainting = kindSelect.value === 'painting';
  const hasPicture = itemHasPicture();
  frameSection.hidden = !hasPicture;
  boxlessRow.hidden = !isPainting;
  if (!isPainting) boxlessInput.checked = false;
  const boxless = isBoxlessMode();
  boxesSelect.disabled = boxless;
  boxesSelect.value = String(boxless ? 1 : boxConfigs.length);
  tearOpenInput.disabled = boxless;
  tearOpenInput.closest('label')?.classList.toggle('is-disabled', boxless);
  fillPictureOptions(true);
  syncPhotoRow();
  renderBoxes();
}

function syncPhotoRow(): void {
  const hasPhoto = Boolean(customPhotoUrl || customPhotoDataUrl);
  photoRow.hidden = !hasPhoto;
  if (customPhotoUrl) photoPreview.src = customPhotoUrl;
  else if (customPhotoDataUrl) photoPreview.src = customPhotoDataUrl;
  else photoPreview.removeAttribute('src');
}

function handlePaletteClick(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  const swatch = target.closest<HTMLButtonElement>('.palette-swatch');
  if (!swatch) return;
  const field = swatch.dataset.field;
  if (field !== 'layerPalette') return;
  const boxIndex = Number.parseInt(swatch.dataset.box ?? '', 10);
  const layerIndex = Number.parseInt(swatch.dataset.layer ?? '', 10);
  const paletteName = swatch.dataset.value;
  const box = boxConfigs[boxIndex];
  const layer = box?.layers[layerIndex];
  if (!box || !layer || !paletteName || !PALETTE_NAMES.includes(paletteName)) return;
  layer.palette = paletteName;
  const picker = swatch.closest('.palette-picker');
  picker?.querySelectorAll<HTMLButtonElement>('.palette-swatch').forEach((button) => {
    const selected = button === swatch;
    button.classList.toggle('is-selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
  updateLink();
}

function handleBoxConfigEvent(event: Event): void {
  const target = event.target;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
  const field = target.dataset.field;
  const boxIndex = Number.parseInt(target.dataset.box ?? '', 10);
  const box = boxConfigs[boxIndex];
  if (!field || !box) return;

  if (field === 'boxColor') {
    if (box.color === target.value) return;
    box.color = target.value;
    updateLink();
    return;
  }

  if (field === 'layerCount') {
    const count = Math.max(1, Math.min(3, Number.parseInt(target.value, 10) || 1));
    if (box.layers.length === count) return;
    resizeBoxLayers(box, count);
    renderBoxes();
    updateLink();
    return;
  }

  const layerIndex = Number.parseInt(target.dataset.layer ?? '', 10);
  const layer = box.layers[layerIndex];
  if (!layer) return;
  if (field === 'layerPreset') {
    if (!PRESET_IDS.includes(target.value as PresetId)) return;
    layer.preset = target.value as PresetId;
  } else if (field === 'layerPalette') {
    if (!PALETTE_NAMES.includes(target.value)) return;
    layer.palette = target.value;
  } else if (field === 'layerPattern') {
    if (!PATTERNS.includes(target.value as WrapperPattern)) return;
    layer.pattern = target.value as WrapperPattern;
  } else {
    return;
  }
  updateLink();
}

function checkPhotoUrl(): void {
  if (photoUrlTimer !== null) {
    window.clearTimeout(photoUrlTimer);
    photoUrlTimer = null;
  }
  const raw = photoUrlInput.value;
  if (!raw.trim()) {
    photoUrlLoadToken += 1;
    customPhotoUrl = null;
    setPhotoStatus(null);
    syncPhotoRow();
    updateLink();
    return;
  }
  const normalized = normalizePhotoUrl(raw);
  if (!normalized) {
    photoUrlLoadToken += 1;
    customPhotoUrl = null;
    setPhotoStatus('constructor.photoUrlError', true);
    syncPhotoRow();
    updateLink();
    return;
  }
  if (normalized === customPhotoUrl) return;
  const token = ++photoUrlLoadToken;
  setPhotoStatus('constructor.photoChecking');
  loadCrossOriginImage(normalized)
    .then(() => {
      if (token !== photoUrlLoadToken) return;
      customPhotoUrl = normalized;
      // The URL replaces an embedded upload to keep the share link short.
      customPhotoDataUrl = null;
      photoInput.value = '';
      photoLoadToken += 1;
      setPhotoStatus(null);
      syncPhotoRow();
      updateLink();
    })
    .catch(() => {
      if (token !== photoUrlLoadToken) return;
      customPhotoUrl = null;
      setPhotoStatus('constructor.photoUrlError', true);
      syncPhotoRow();
      updateLink();
    });
}

function schedulePhotoUrlCheck(immediate = false): void {
  if (photoUrlTimer !== null) window.clearTimeout(photoUrlTimer);
  photoUrlTimer = null;
  if (immediate) {
    checkPhotoUrl();
    return;
  }
  photoUrlTimer = window.setTimeout(() => {
    photoUrlTimer = null;
    checkPhotoUrl();
  }, 450);
}

photoUrlInput.addEventListener('input', () => schedulePhotoUrlCheck());
photoUrlInput.addEventListener('change', () => schedulePhotoUrlCheck(true));

photoInput.addEventListener('change', () => {
  const file = photoInput.files?.[0];
  if (!file) return;
  // Uploading a file switches to the encoded fallback and clears any link.
  if (photoUrlTimer !== null) {
    window.clearTimeout(photoUrlTimer);
    photoUrlTimer = null;
  }
  photoUrlLoadToken += 1;
  customPhotoUrl = null;
  photoUrlInput.value = '';
  setPhotoStatus(null);
  const token = ++photoLoadToken;
  statusElement.textContent = t('constructor.photoPreparing');
  statusElement.classList.remove('is-warn');
  compressPhoto(file)
    .then((dataUrl) => {
      if (token !== photoLoadToken) return;
      customPhotoDataUrl = dataUrl;
      syncPhotoRow();
      updateLink();
    })
    .catch(() => {
      if (token !== photoLoadToken) return;
      statusElement.textContent = t('constructor.photoError');
      statusElement.classList.add('is-warn');
    });
});

photoClear.addEventListener('click', () => {
  if (photoUrlTimer !== null) {
    window.clearTimeout(photoUrlTimer);
    photoUrlTimer = null;
  }
  photoLoadToken += 1;
  photoUrlLoadToken += 1;
  customPhotoUrl = null;
  customPhotoDataUrl = null;
  photoInput.value = '';
  photoUrlInput.value = '';
  setPhotoStatus(null);
  syncPhotoRow();
  updateLink();
});

memeSelect.addEventListener('change', () => {
  memePreview.src = picturePreviewUrl(Number.parseInt(memeSelect.value, 10) || 0);
  updateLink();
});

boxesConfigElement.addEventListener('input', handleBoxConfigEvent);
boxesConfigElement.addEventListener('change', handleBoxConfigEvent);
boxesConfigElement.addEventListener('click', handlePaletteClick);

for (const element of [
  kindSelect, boxesSelect, ribbonInput, snowInput, tearOpenInput, boxlessInput,
  fromInput, msgInput,
]) {
  const handleChange = (): void => {
    if (element === kindSelect || element === boxlessInput) syncFrameSection();
    if (element === boxesSelect) {
      syncBoxCount();
      return;
    }
    updateLink();
  };
  element.addEventListener('input', handleChange);
  element.addEventListener('change', handleChange);
}

copyButton.addEventListener('click', async () => {
  const value = currentLongLink || linkInput.value;
  const copied = await writeClipboard(value);
  if (copied) {
    trackGoal('constructor_link_copied', { source: 'long' });
    statusElement.textContent = t('constructor.copied');
    statusElement.classList.remove('is-warn');
  } else {
    linkInput.focus();
    linkInput.select();
    statusElement.textContent = t('constructor.copyManual');
    statusElement.classList.add('is-warn');
  }
});

copyShortButton.addEventListener('click', async () => {
  statusElement.textContent = t('constructor.shortening');
  statusElement.classList.remove('is-warn');
  const result = await resolveShareLink();
  const copied = await writeClipboard(result.url);
  if (copied) trackGoal('constructor_link_copied', { source: 'short' });
  statusElement.textContent = copied
    ? t(result.shortened ? 'constructor.copied' : 'constructor.shortFailedCopied')
    : t('constructor.copyManual');
  statusElement.classList.toggle('is-warn', !copied || !result.shortened);
});

type NavigatorWithShare = Navigator & {
  share?: (data: { title?: string; text?: string; url?: string }) => Promise<void>;
};

const shareNavigator = navigator as NavigatorWithShare;
shareButton.hidden = false;
shareButton.addEventListener('click', async () => {
  statusElement.textContent = t('constructor.shortening');
  statusElement.classList.remove('is-warn');
  const result = await resolveShareLink();
  if (typeof shareNavigator.share === 'function') {
    try {
      await shareNavigator.share({
        title: t('share.giftTitle'),
        text: t('share.giftText'),
        url: result.url,
      });
      statusElement.textContent = t(
        result.shortened ? 'constructor.shareSent' : 'constructor.shortFailedShared',
      );
      statusElement.classList.toggle('is-warn', !result.shortened);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        statusElement.textContent = '';
        statusElement.classList.remove('is-warn');
        return;
      }
      statusElement.textContent = t('constructor.shareFailed');
      statusElement.classList.add('is-warn');
    }
    return;
  }
  // Desktop browsers without Web Share API: copy the short link instead.
  const copied = await writeClipboard(result.url);
  if (copied) trackGoal('constructor_link_copied', { source: 'share_fallback' });
  statusElement.textContent = copied
    ? t(result.shortened ? 'constructor.copied' : 'constructor.shortFailedCopied')
    : t('constructor.copyManual');
  statusElement.classList.toggle('is-warn', !copied || !result.shortened);
});

openLink.addEventListener('click', () => {
  statusElement.textContent = '';
});

onLanguageChange(() => {
  fillSelects(true);
  renderPhotoStatus();
  syncFrameSection();
  updateLink();
});

fillSelects();
renderBoxes();
syncFrameSection();
try {
  preview = new GiftPreview(previewStage, previewHint, previewReset, previewFinish);
} catch (error) {
  console.error('Could not start 3D preview', error);
  previewStage.classList.add('is-unavailable');
  previewStage.textContent = '';
  previewStage.append(makeElement(
    'div',
    'preview-fallback',
    t('constructor.previewFallback'),
  ));
  previewReset.hidden = true;
  previewFinish.hidden = true;
}
updateLink(true);
