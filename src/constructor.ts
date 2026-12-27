import {
  ITEMS,
  PALETTES,
  type ItemKind,
  type WrapperPattern,
} from './generator.ts';
import { PRESET_IDS, type PresetId } from './presets.ts';
import { MEME_COUNT, memeAssetUrl } from './memes.ts';
import { encodeSharedGift, type SharedGiftConfig } from './shareGift.ts';
import './constructor.css';

const $ = <T extends HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Не найден элемент #${id}`);
  return element as T;
};

const kindSelect = $<HTMLSelectElement>('kind');
const presetSelect = $<HTMLSelectElement>('preset');
const paletteSelect = $<HTMLSelectElement>('palette');
const patternSelect = $<HTMLSelectElement>('pattern');
const boxColorInput = $<HTMLInputElement>('boxColor');
const layersSelect = $<HTMLSelectElement>('layers');
const boxesSelect = $<HTMLSelectElement>('boxes');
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
const giftPreview = $<HTMLDivElement>('gift-preview');
const giftPreviewLabel = $<HTMLSpanElement>('gift-preview-label');
const summary = $<HTMLElement>('summary');
const linkInput = $<HTMLInputElement>('link');
const copyButton = $<HTMLButtonElement>('copy');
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

let customPhotoDataUrl: string | null = null;
let photoLoadToken = 0;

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

function fillSelects(): void {
  addOptions(kindSelect, Object.keys(ITEMS) as ItemKind[], (kind) => KIND_LABELS[kind]);
  addOptions(presetSelect, PRESET_IDS, (preset) => PRESET_LABELS[preset]);
  addOptions(paletteSelect, PALETTES.map((palette) => palette.name), (name) => PALETTE_LABELS[name] ?? name);
  addOptions(patternSelect, Object.keys(PATTERN_LABELS) as WrapperPattern[], (pattern) => PATTERN_LABELS[pattern]);

  memeSelect.textContent = '';
  for (let index = 0; index < MEME_COUNT; index += 1) {
    const option = document.createElement('option');
    option.value = String(index);
    option.textContent = `Картинка ${index + 1}`;
    memeSelect.appendChild(option);
  }
  kindSelect.value = 'painting';
  presetSelect.value = 'mirrorFoil';
  paletteSelect.value = 'ruby';
  patternSelect.value = 'plain';
  memeSelect.value = '0';
}

function readConfig(): SharedGiftConfig {
  const kind = kindSelect.value as ItemKind;
  const layers = Math.max(1, Math.min(3, Number.parseInt(layersSelect.value, 10) || 1));
  const boxes = Math.max(1, Math.min(4, Number.parseInt(boxesSelect.value, 10) || 1));
  const config: SharedGiftConfig = {
    v: 1,
    from: fromInput.value.trim(),
    msg: msgInput.value.trim(),
    kind,
    preset: presetSelect.value as PresetId,
    palette: paletteSelect.value,
    pattern: patternSelect.value as WrapperPattern,
    boxColor: boxColorInput.value,
    layers,
    boxes,
    snow: snowInput.checked,
    ribbon: ribbonInput.checked,
    tearOpen: tearOpenInput.checked,
    boxless: kind === 'painting' && boxlessInput.checked,
    meme: Math.max(0, Math.min(MEME_COUNT - 1, Number.parseInt(memeSelect.value, 10) || 0)),
  };
  if (customPhotoDataUrl) config.photo = customPhotoDataUrl;
  return config;
}

function renderPreview(config: SharedGiftConfig): void {
  const palette = PALETTES.find((entry) => entry.name === config.palette) ?? PALETTES[0];
  const wrapHex = `#${palette.wrap.toString(16).padStart(6, '0')}`;
  const accentHex = `#${palette.accent.toString(16).padStart(6, '0')}`;
  giftPreview.style.setProperty('--preview-wrap', wrapHex);
  giftPreview.style.setProperty('--preview-accent', accentHex);
  giftPreviewLabel.textContent = `${KIND_LABELS[config.kind]} · ${PRESET_LABELS[config.preset]}`;

  const details: string[] = [
    `Внутри: ${KIND_LABELS[config.kind]}`,
    `Обёртка: ${PRESET_LABELS[config.preset]}, ${PALETTE_LABELS[config.palette] ?? config.palette}, узор «${PATTERN_LABELS[config.pattern]}»`,
    `Слоёв обёртки: ${config.layers} · Коробок: ${config.boxes}`,
  ];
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

function updateLink(): void {
  const config = readConfig();
  const link = new URL('./index.html', window.location.href);
  link.hash = `gift=${encodeSharedGift(config)}`;
  linkInput.value = link.href;
  openLink.href = link.href;
  renderPreview(config);
  statusElement.textContent = '';
  statusElement.classList.remove('is-warn');
  if (link.href.length > 45000) {
    statusElement.textContent = 'Ссылка получилась длинной из-за фото — некоторые мессенджеры могут её обрезать.';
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
  const attempts: Array<[number, number]> = [
    [360, 0.72],
    [280, 0.62],
    [220, 0.52],
  ];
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
    if (last.length <= 52000) return last;
  }
  return last;
}

function syncFrameSection(): void {
  const isPainting = kindSelect.value === 'painting';
  frameSection.hidden = !isPainting;
  boxlessRow.hidden = !isPainting;
  if (!isPainting) boxlessInput.checked = false;
  memePreview.src = memeAssetUrl(Number.parseInt(memeSelect.value, 10) || 0);
  syncPhotoRow();
}

function syncPhotoRow(): void {
  const hasPhoto = Boolean(customPhotoDataUrl);
  photoRow.hidden = !hasPhoto;
  if (customPhotoDataUrl) photoPreview.src = customPhotoDataUrl;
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

for (const element of [
  kindSelect, presetSelect, paletteSelect, patternSelect, boxColorInput,
  layersSelect, boxesSelect, ribbonInput, snowInput, tearOpenInput, boxlessInput,
  fromInput, msgInput,
]) {
  element.addEventListener('input', () => {
    if (element === kindSelect || element === boxlessInput) syncFrameSection();
    updateLink();
  });
  element.addEventListener('change', () => {
    if (element === kindSelect || element === boxlessInput) syncFrameSection();
    updateLink();
  });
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

openLink.addEventListener('click', () => {
  statusElement.textContent = '';
});

fillSelects();
syncFrameSection();
updateLink();
