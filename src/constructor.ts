import {
  ITEMS,
  PALETTES,
  type ItemKind,
  type WrapperPattern,
} from './generator.ts';
import { PRESET_IDS, type PresetId } from './presets.ts';
import { MEME_COUNT, memeAssetUrl } from './memes.ts';
import {
  encodeSharedGift,
  giftFromSharedConfig,
  type SharedGiftBoxConfig,
  type SharedGiftConfig,
  type SharedGiftLayerConfig,
} from './shareGift.ts';
import { GiftPreview } from './preview.ts';
import './constructor.css';

const $ = <T extends HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Не найден элемент #${id}`);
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
const shareButton = $<HTMLButtonElement>('share');
const statusElement = $<HTMLElement>('status');
const openLink = $<HTMLAnchorElement>('open-link');

const KIND_LABELS: Record<ItemKind, string> = {
  painting: 'Картина в рамке',
  gpu: 'Видеокарта',
  cpu: 'Процессор',
  smartphone: 'Смартфон',
  headphones: 'Наушники',
  gamepad: 'Геймпад',
  camera: 'Фотоаппарат',
};

const PRESET_LABELS: Record<PresetId, string> = {
  satin: 'Атласная лента',
  mattePaper: 'Матовая бумага',
  mirrorFoil: 'Зеркальная фольга',
  glitter: 'Глиттер',
};

const PATTERN_LABELS: Record<WrapperPattern, string> = {
  plain: 'Однотонный',
  stripes: 'Полосы',
  dots: 'Точки',
  snowflakes: 'Снежинки',
  plaid: 'Клетка',
  chevron: 'Зигзаг',
};

const PATTERNS = Object.keys(PATTERN_LABELS) as WrapperPattern[];

const PALETTE_LABELS: Record<string, string> = {
  ruby: 'Рубиновая',
  emerald: 'Изумрудная',
  sapphire: 'Сапфировая',
  amber: 'Янтарная',
  plum: 'Сливовая',
  coral: 'Коралловая',
  lagoon: 'Лагуна',
  orchid: 'Орхидея',
  sage: 'Шалфейная',
  berry: 'Ягодная',
  midnight: 'Полночная',
  terracotta: 'Терракотовая',
};

const PALETTE_NAMES = PALETTES.map((palette) => palette.name);

function pick<T>(values: readonly T[]): T {
  return values[Math.min(values.length - 1, Math.floor(Math.random() * values.length))];
}

function hueToChannel(p: number, q: number, t: number): number {
  let value = t;
  if (value < 0) value += 1;
  if (value > 1) value -= 1;
  if (value < 1 / 6) return p + (q - p) * 6 * value;
  if (value < 1 / 2) return q;
  if (value < 2 / 3) return p + (q - p) * (2 / 3 - value) * 6;
  return p;
}

/** Mirrors generator's procedural pale pastel box palette. */
function randomPastelBoxColor(): string {
  const hue = (Math.random() * 360) / 360;
  const saturation = 0.3 + Math.random() * 0.13;
  const lightness = 0.83 + Math.random() * 0.05;
  const q = lightness < 0.5
    ? lightness * (1 + saturation)
    : lightness + saturation - lightness * saturation;
  const p = 2 * lightness - q;
  const channel = (offset: number): string => {
    const value = Math.round(hueToChannel(p, q, hue + offset) * 255);
    return value.toString(16).padStart(2, '0');
  };
  return `#${channel(1 / 3)}${channel(0)}${channel(-1 / 3)}`;
}

function makeRandomLayer(
  exclude?: SharedGiftLayerConfig,
  avoidPalette?: string,
): SharedGiftLayerConfig {
  const presetOptions = PRESET_IDS.filter((preset) => preset !== exclude?.preset);
  const paletteOptions = PALETTE_NAMES.filter(
    (palette) => palette !== exclude?.palette && palette !== avoidPalette,
  );
  return {
    preset: pick(presetOptions.length > 0 ? presetOptions : PRESET_IDS),
    palette: pick(paletteOptions.length > 0 ? paletteOptions : PALETTE_NAMES),
    pattern: pick(PATTERNS),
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
  return { color: randomPastelBoxColor(), layers };
}

let boxConfigs: SharedGiftBoxConfig[] = [{
  color: '#f1efea',
  layers: [{ preset: 'mirrorFoil', palette: 'ruby', pattern: 'plain' }],
}];
let customPhotoDataUrl: string | null = null;
let photoLoadToken = 0;
let preview: GiftPreview | null = null;
let lastPreviewKey = '';
let previewUpdateTimer: number | null = null;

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

function renderBoxes(): void {
  boxesConfigElement.textContent = '';
  const visibleBoxCount = isBoxlessMode() ? 1 : boxConfigs.length;
  boxConfigs.slice(0, visibleBoxCount).forEach((box, boxIndex) => {
    const card = makeElement('div', 'box-card');

    const head = makeElement('div', 'box-card__head');
    const title = makeElement('div', 'box-card__title');
    title.append(
      makeElement('span', undefined, `Коробка ${boxIndex + 1}`),
      makeElement('span', 'box-card__badge', boxIndex === 0 ? 'внешняя' : 'вложенная'),
    );

    const controls = makeElement('div', 'box-card__controls');

    const colorInput = document.createElement('input');
    colorInput.type = 'color';
    colorInput.value = box.color;
    colorInput.dataset.box = String(boxIndex);
    colorInput.dataset.field = 'boxColor';
    colorInput.setAttribute('aria-label', `Цвет коробки ${boxIndex + 1}`);

    const layerCountSelect = makeSelect(
      ['1', '2', '3'],
      (value) => value,
      String(box.layers.length),
      { box: boxIndex, field: 'layerCount' },
    );
    layerCountSelect.setAttribute('aria-label', `Слоёв обёртки у коробки ${boxIndex + 1}`);

    controls.append(
      makeField('Цвет коробки', colorInput, 'compact-field'),
      makeField('Слоёв', layerCountSelect, 'compact-field'),
    );
    head.append(title, controls);
    card.append(head);

    const layers = makeElement('div', 'box-card__layers');
    box.layers.forEach((layer, layerIndex) => {
      const row = makeElement('div', 'layer-row');

      const presetSelect = makeSelect(
        PRESET_IDS,
        (preset) => PRESET_LABELS[preset],
        layer.preset,
        { box: boxIndex, layer: layerIndex, field: 'layerPreset' },
      );
      const patternSelect = makeSelect(
        PATTERNS,
        (pattern) => PATTERN_LABELS[pattern],
        layer.pattern,
        { box: boxIndex, layer: layerIndex, field: 'layerPattern' },
      );

      const palettePicker = makeElement('div', 'palette-picker');
      palettePicker.setAttribute('role', 'group');
      palettePicker.setAttribute('aria-label', `Цвет плёнки, слой ${layerIndex + 1}`);
      for (const palette of PALETTES) {
        const swatch = makeElement('button', 'palette-swatch');
        swatch.type = 'button';
        swatch.dataset.box = String(boxIndex);
        swatch.dataset.layer = String(layerIndex);
        swatch.dataset.field = 'layerPalette';
        swatch.dataset.value = palette.name;
        swatch.style.setProperty('--swatch-color', hexColor(palette.wrap));
        const label = PALETTE_LABELS[palette.name] ?? palette.name;
        swatch.title = label;
        swatch.setAttribute('aria-label', label);
        const selected = layer.palette === palette.name;
        swatch.setAttribute('aria-pressed', String(selected));
        swatch.classList.toggle('is-selected', selected);
        palettePicker.append(swatch);
      }
      const paletteField = makeElement('div', 'compact-field compact-field--palette');
      paletteField.append(
        makeElement('span', undefined, 'Цвет плёнки'),
        palettePicker,
      );

      row.append(
        makeElement('div', 'layer-row__title', `Слой ${layerIndex + 1}`),
        makeField('Тип плёнки', presetSelect, 'compact-field'),
        paletteField,
        makeField('Узор', patternSelect, 'compact-field'),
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
      'Режим «без коробки»: используется упаковка только первой коробки, вложенные коробки скрыты.',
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

function fillSelects(): void {
  addOptions(kindSelect, Object.keys(ITEMS) as ItemKind[], (kind) => KIND_LABELS[kind]);

  memeSelect.textContent = '';
  for (let index = 0; index < MEME_COUNT; index += 1) {
    const option = document.createElement('option');
    option.value = String(index);
    option.textContent = `Картинка ${index + 1}`;
    memeSelect.appendChild(option);
  }
  kindSelect.value = 'painting';
  memeSelect.value = '0';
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
      })),
    })),
    snow: snowInput.checked,
    ribbon: ribbonInput.checked,
    tearOpen: !boxless && tearOpenInput.checked,
    boxless,
    meme: Math.max(0, Math.min(MEME_COUNT - 1, Number.parseInt(memeSelect.value, 10) || 0)),
  };
  if (kind === 'painting' && customPhotoDataUrl) config.photo = customPhotoDataUrl;
  return config;
}

function renderPreview(config: SharedGiftConfig): void {
  const details: string[] = [`Внутри: ${KIND_LABELS[config.kind]}`];
  const layerTotal = config.boxes.reduce((sum, box) => sum + box.layers.length, 0);
  details.push(
    config.boxless
      ? `Без коробки · Слоёв обёртки: ${layerTotal}`
      : `Коробок: ${config.boxes.length} · Слоёв обёртки всего: ${layerTotal}`,
  );
  config.boxes.forEach((box, boxIndex) => {
    const boxLabel = `Коробка ${boxIndex + 1}${boxIndex === 0 ? ' (внешняя)' : ''}`;
    const layers = box.layers.map((layer, layerIndex) => (
      `слой ${layerIndex + 1}: ${PRESET_LABELS[layer.preset]} · ${PALETTE_LABELS[layer.palette] ?? layer.palette} · ${PATTERN_LABELS[layer.pattern]}`
    )).join('; ');
    details.push(`${boxLabel} [${box.color}]: ${layers}`);
  });

  const extras: string[] = [];
  if (config.ribbon) extras.push('лента с бантом');
  if (config.snow) extras.push('снег');
  if (config.tearOpen) extras.push('отрывная перфорация');
  if (config.boxless) extras.push('без коробки');
  if (extras.length > 0) details.push(`Дополнительно: ${extras.join(', ')}`);
  if (config.kind === 'painting') {
    details.push(config.photo ? 'Фото для рамки: своё загруженное' : `Фото для рамки: картинка ${config.meme + 1}`);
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

function updateLink(immediatePreview = false): void {
  const config = readConfig();
  const link = new URL('./index.html', window.location.href);
  link.hash = `gift=${encodeSharedGift(config)}`;
  linkInput.value = link.href;
  openLink.href = link.href;
  renderPreview(config);
  schedulePreviewUpdate(config, immediatePreview);
  statusElement.textContent = '';
  statusElement.classList.remove('is-warn');
  if (link.href.length > 4000) {
    statusElement.textContent = `Ссылка получилась длинной (${link.href.length} знаков) — Telegram или другой мессенджер может её обрезать. Можно сократить поздравление или отправить через «Поделиться».`;
    statusElement.classList.add('is-warn');
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Не удалось прочитать файл'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Не удалось открыть изображение'));
    image.src = src;
  });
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
  frameSection.hidden = !isPainting;
  boxlessRow.hidden = !isPainting;
  if (!isPainting) boxlessInput.checked = false;
  const boxless = isBoxlessMode();
  boxesSelect.disabled = boxless;
  boxesSelect.value = String(boxless ? 1 : boxConfigs.length);
  tearOpenInput.disabled = boxless;
  tearOpenInput.closest('label')?.classList.toggle('is-disabled', boxless);
  memePreview.src = memeAssetUrl(Number.parseInt(memeSelect.value, 10) || 0);
  syncPhotoRow();
  renderBoxes();
}

function syncPhotoRow(): void {
  const hasPhoto = Boolean(customPhotoDataUrl);
  photoRow.hidden = !hasPhoto;
  if (customPhotoDataUrl) photoPreview.src = customPhotoDataUrl;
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

photoInput.addEventListener('change', () => {
  const file = photoInput.files?.[0];
  if (!file) return;
  const token = ++photoLoadToken;
  statusElement.textContent = 'Готовим фото…';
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
      statusElement.textContent = 'Не получилось загрузить это изображение.';
      statusElement.classList.add('is-warn');
    });
});

photoClear.addEventListener('click', () => {
  photoLoadToken += 1;
  customPhotoDataUrl = null;
  photoInput.value = '';
  syncPhotoRow();
  updateLink();
});

memeSelect.addEventListener('change', () => {
  memePreview.src = memeAssetUrl(Number.parseInt(memeSelect.value, 10) || 0);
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
  const value = linkInput.value;
  try {
    await navigator.clipboard.writeText(value);
    statusElement.textContent = 'Ссылка скопирована';
    statusElement.classList.remove('is-warn');
  } catch {
    linkInput.focus();
    linkInput.select();
    const copied = document.execCommand('copy');
    statusElement.textContent = copied ? 'Ссылка скопирована' : 'Выдели ссылку и скопируй вручную';
    statusElement.classList.toggle('is-warn', !copied);
  }
});

type NavigatorWithShare = Navigator & {
  share?: (data: { title?: string; text?: string; url?: string }) => Promise<void>;
};

const shareNavigator = navigator as NavigatorWithShare;
if (typeof shareNavigator.share === 'function') {
  shareButton.hidden = false;
  shareButton.addEventListener('click', async () => {
    if (typeof shareNavigator.share !== 'function') return;
    try {
      await shareNavigator.share({
        title: 'Подарок',
        text: 'Тебе подарок!',
        url: linkInput.value,
      });
      statusElement.textContent = 'Ссылка отправлена';
      statusElement.classList.remove('is-warn');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      statusElement.textContent = 'Не получилось поделиться — скопируй ссылку кнопкой выше.';
      statusElement.classList.add('is-warn');
    }
  });
}

openLink.addEventListener('click', () => {
  statusElement.textContent = '';
});

fillSelects();
renderBoxes();
syncFrameSection();
try {
  preview = new GiftPreview(previewStage, previewHint, previewReset, previewFinish);
} catch (error) {
  console.error('Не удалось запустить 3D-превью', error);
  previewStage.classList.add('is-unavailable');
  previewStage.textContent = '';
  previewStage.append(makeElement(
    'div',
    'preview-fallback',
    '3D-превью недоступно на этом устройстве. Настройки и ссылку на подарок можно использовать как обычно.',
  ));
  previewReset.hidden = true;
  previewFinish.hidden = true;
}
updateLink(true);
