export type Lang = 'en' | 'ru';

// Each entry is [English, Russian]. English is the default language.
const MESSAGES: Record<string, readonly [string, string]> = {
  'meta.gameTitle': ['Unwrap', 'Распаковка'],
  'meta.gameDescription': [
    'Unwrap a gift: tear the film, open the box and get the present inside.',
    'Распакуй подарок: порви плёнку, открой коробку и забери подарок внутри.',
  ],
  'meta.constructorTitle': ['Build a gift', 'Собрать подарок'],
  'meta.constructorDescription': [
    'Build a gift: choose a frame, wrapping, boxes and a message, then get a shareable link.',
    'Собери подарок: выбери рамку, упаковку, коробки и поздравление, получи ссылку.',
  ],
  'meta.snapshotDescription': [
    'A Polaroid-style snapshot of an opened gift.',
    'Снимок открытого подарка в стиле полароида.',
  ],

  'common.backToGame': ['← Back to game', '← К игре'],
  'common.home': ['Home', 'На главную'],
  'common.createOwn': ['Create your own', 'Создать свой'],
  'aria.sound': ['Sound', 'Звук'],
  'aria.debug': ['Debug', 'Отладка'],
  'aria.languageSwitch': ['Switch language', 'Переключить язык'],

  'hud.unwrapped': ['Unwrapped:', 'Распаковано:'],
  'hud.score': ['Score:', 'Очки:'],
  'hud.buildGift': ['Build a gift', 'Собрать подарок'],
  'hud.memeTree': ['Tree', 'Ёлка'],

  'note.from': ['From: {name}', 'От: {name}'],
  'note.forYou': ['A gift for you', 'Подарок для тебя'],
  'note.shareSnapshot': ['Share snapshot', 'Поделиться снимком'],
  'note.createOwn': ['Create your own', 'Создать свой'],

  'controls.finish': ['Tear the rest', 'Сорвать остаток'],
  'controls.next': ['Random gift', 'Случайный подарок'],
  'controls.giveOwn': ['Give your own', 'Подарить свой'],
  'controls.hangOrnament': ['Hang on the tree', 'Повесить на ёлку'],
  'controls.placeUnderTree': ['Put under the tree', 'Поставить под ёлку'],
  'controls.backToGift': ['Back to gift', 'К подарку'],

  'hint.pullFilm': ['Pull and tear the film', 'Потяни и порви плёнку'],
  'hint.pullRibbonOrFilm': ['Pull the ribbon or the film', 'Потяни за ленточку или плёнку'],
  'hint.wipeSnow': ['Wipe off the snow and pull the film', 'Смахни снег и потяни плёнку'],
  'hint.boxInBox': ['A box inside a box! Remove the wrapping', 'Коробка в коробке! Снимай упаковку'],
  'hint.oneMoreLayer': ['There is another layer underneath', 'Под обёрткой ещё один слой'],
  'hint.tearPerforation': ['Pull and tear the cardboard along the dotted line', 'Потяни и оторви картон по пунктиру'],
  'hint.pullWall': ['Pull the side and open the gift', 'Потяни стенку и открой подарок'],
  'hint.inspect': ['Drag the gift to look around', 'Потяни подарок, чтобы осмотреть'],
  'hint.inspectOrReset': ['Drag the gift to look around, or reset it below', 'Потяни подарок, чтобы осмотреть, или сбрось его кнопкой ниже'],
  'hint.spinTree': ['Drag to spin the meme tree', 'Потяни, чтобы покрутить ёлку мемов'],
  'hint.hangOrnament': ['Tap the tree to hang it', 'Нажми на ёлку, чтобы повесить'],
  'hint.placeFrame': ['Tap under the tree to place the frame', 'Нажми под ёлкой, чтобы поставить рамку'],

  'debug.strength': ['Film strength', 'Прочность плёнки'],
  'debug.onlyFigures': ['Only figures', 'Только фигурки'],
  'rush.open': ['60s beta', '60 сек бета'],
  'rush.title': ['60-second rush (beta)', 'Распаковка на 60 секунд (бета)'],
  'rush.description': [
    'Unwrap as many gifts as you can in 60 seconds. Faster opens and combos give more points.',
    'Распакуй как можно больше подарков за 60 секунд. Быстрые открытия и комбо дают больше очков.',
  ],
  'rush.record': ['Best score', 'Рекорд'],
  'rush.score': ['Score', 'Счёт'],
  'rush.sec': ['s', 'с'],
  'rush.start': ['Start', 'Начать'],
  'rush.restart': ['One more time', 'Ещё раз'],
  'rush.close': ['Close', 'Закрыть'],
  'rush.exit': ['Exit rush', 'Выйти'],
  'rush.resultScore': ['Score', 'Счёт'],
  'rush.resultGifts': ['Gifts opened', 'Подарков открыто'],
  'rush.newRecord': ['New record!', 'Новый рекорд!'],

  'linkError.title': ['Gift link is broken', 'Ссылка на подарок повреждена'],
  'linkError.text': [
    'Could not restore the gift. The link may be truncated or copied incompletely.',
    'Не получилось восстановить подарок. Возможно, ссылка обрезана или скопирована не полностью.',
  ],

  'webgl.title': ['Could not start 3D', 'Не удалось запустить 3D'],
  'webgl.text': [
    'WebGL seems to be unavailable on this device. Try opening the game in another browser or enabling hardware acceleration.',
    'Похоже, на этом устройстве недоступен WebGL. Попробуй открыть игру в другом браузере или включить аппаратное ускорение.',
  ],

  'share.snapshotTitle': ['Gift snapshot', 'Снимок подарка'],
  'share.snapshotText': ['Look at the gift I opened!', 'Смотри, какой подарок я открыл!'],
  'share.giftTitle': ['A gift', 'Подарок'],
  'share.giftText': ['A gift for you!', 'Тебе подарок!'],
  'share.shortening': ['Shortening link…', 'Сокращаем ссылку…'],
  'snapshot.statusSent': ['Snapshot link sent', 'Ссылка на снимок отправлена'],
  'snapshot.statusCopied': ['Snapshot link copied', 'Ссылка на снимок скопирована'],
  'snapshot.statusCopyFailed': ['Could not copy the snapshot link', 'Не получилось скопировать ссылку на снимок'],
  'snapshot.promptCopy': ['Copy the snapshot link:', 'Скопируй ссылку на снимок:'],

  'kind.painting': ['Painting in a frame', 'Картина в рамке'],
  'kind.ornament': ['Christmas ornament', 'Ёлочный шар'],
  'kind.figure': ['Acrylic figure', 'Акриловая фигурка'],
  'kind.gpu': ['Graphics card', 'Видеокарта'],
  'kind.cpu': ['Processor', 'Процессор'],
  'kind.smartphone': ['Smartphone', 'Смартфон'],
  'kind.headphones': ['Headphones', 'Наушники'],
  'kind.gamepad': ['Gamepad', 'Геймпад'],
  'kind.camera': ['Camera', 'Фотоаппарат'],

  'preset.satin': ['Satin film', 'Атласная плёнка'],
  'preset.mattePaper': ['Matte paper', 'Матовая бумага'],
  'preset.mirrorFoil': ['Mirror foil', 'Зеркальная фольга'],
  'preset.glitter': ['Glitter', 'Глиттер'],
  'preset.kraft': ['Kraft paper', 'Крафтовая бумага'],

  'pattern.plain': ['Solid', 'Однотонный'],
  'pattern.stripes': ['Stripes', 'Полосы'],
  'pattern.dots': ['Dots', 'Точки'],
  'pattern.snowflakes': ['Snowflakes', 'Снежинки'],
  'pattern.plaid': ['Plaid', 'Клетка'],
  'pattern.chevron': ['Chevron', 'Зигзаг'],
  'pattern.stars': ['Stars', 'Звёзды'],
  'pattern.hearts': ['Hearts', 'Сердечки'],
  'pattern.gingham': ['Gingham', 'Гингам'],

  'palette.ruby': ['Ruby', 'Рубиновая'],
  'palette.emerald': ['Emerald', 'Изумрудная'],
  'palette.sapphire': ['Sapphire', 'Сапфировая'],
  'palette.amber': ['Amber', 'Янтарная'],
  'palette.plum': ['Plum', 'Сливовая'],
  'palette.coral': ['Coral', 'Коралловая'],
  'palette.lagoon': ['Lagoon', 'Лагуна'],
  'palette.orchid': ['Orchid', 'Орхидея'],
  'palette.sage': ['Sage', 'Шалфейная'],
  'palette.berry': ['Berry', 'Ягодная'],
  'palette.midnight': ['Midnight', 'Полночная'],
  'palette.terracotta': ['Terracotta', 'Терракотовая'],
  'palette.burgundy': ['Burgundy', 'Бордовая'],
  'palette.forest': ['Forest', 'Лесная зелень'],
  'palette.navy': ['Navy', 'Тёмно-синяя'],
  'palette.graphite': ['Graphite', 'Графит'],
  'palette.champagne': ['Champagne', 'Шампань'],
  'palette.olive': ['Olive', 'Оливковая'],
  'palette.dustyBlue': ['Dusty blue', 'Пыльно-голубая'],
  'palette.dustyRose': ['Dusty rose', 'Пыльно-розовая'],
  'palette.cocoa': ['Cocoa', 'Какао'],
  'palette.kraft': ['Kraft', 'Крафт'],
  'palette.slate': ['Slate', 'Сланцевая'],
  'palette.ivory': ['Ivory', 'Слоновая кость'],

  'constructor.title': ['Build a gift', 'Собрать подарок'],
  'constructor.intro': [
    "Choose what's inside and how it's wrapped, add a message and get a link anyone can open.",
    'Выбери, что внутри и как упаковано, добавь поздравление и получи ссылку, по которой подарок откроет кто угодно.',
  ],
  'constructor.sectionGift': ['Gift', 'Подарок'],
  'constructor.kindLabel': ['What is inside', 'Что внутри'],
  'constructor.frameMeme': ['Picture from the set', 'Картинка из набора'],
  'constructor.memeOption': ['Picture {n}', 'Картинка {n}'],
  'constructor.framePreviewAlt': ['Picture preview', 'Превью картинки'],
  'constructor.photoUrlLabel': ['Or paste an image link', 'Или вставь ссылку на изображение'],
  'constructor.photoUrlPlaceholder': ['https://example.com/photo.jpg', 'https://example.com/photo.jpg'],
  'constructor.photoUrlHelp': [
    'Paste a direct link to an image (https://…). It is stored in the gift instead of the file, so the host must allow embedding (CORS).',
    'Вставь прямую ссылку на изображение (https://…). В подарок сохранится ссылка, а не файл, поэтому хостинг должен разрешать встраивание (CORS).',
  ],
  'constructor.photoHostHint': [
    'Upload there if needed:',
    'Загрузить можно здесь:',
  ],
  'constructor.photoChecking': ['Checking image…', 'Проверяем изображение…'],
  'constructor.photoUrlError': [
    'Could not load the image from this link. Use a direct image link that allows embedding (CORS).',
    'Не удалось загрузить картинку по ссылке. Нужна прямая ссылка на изображение, хостинг должен разрешать встраивание (CORS).',
  ],
  'constructor.uploadPhoto': ['Or upload your own photo (fallback)', 'Или загрузи своё фото (запасной вариант)'],
  'constructor.uploadedPhotoAlt': ['Selected photo', 'Выбранное фото'],
  'constructor.removePhoto': ['Remove photo', 'Убрать фото'],
  'constructor.photoHelp': [
    'An uploaded file is compressed and encoded into the link as a fallback if you cannot use an image link.',
    'Загруженный файл сжимается и кодируется в ссылку — запасной вариант, если не получается использовать ссылку на изображение.',
  ],
  'constructor.fromLabel': ['From', 'От кого'],
  'constructor.fromPlaceholder': ['For example, Anna', 'Например, Аня'],
  'constructor.messageLabel': ['Message', 'Поздравление'],
  'constructor.messagePlaceholder': ['Happy birthday!', 'С днём рождения!'],
  'constructor.sectionPackaging': ['Wrapping and boxes', 'Упаковка и коробки'],
  'constructor.boxesCount': ['How many nested boxes', 'Сколько коробок (вложенных друг в друга)'],
  'constructor.ribbon': ['Ribbon and bow', 'Лента и бант'],
  'constructor.snow': ['Snow', 'Снег'],
  'constructor.tearOpen': ['Tear-open perforation', 'Отрывная перфорация'],
  'constructor.boxless': ['No box (painting only)', 'Без коробки (только картина)'],
  'constructor.sectionPreview': ['Gift preview', 'Превью подарка'],
  'constructor.previewHelp': [
    'This is the same 3D model that opens from the link. Pull the ribbon or film to start unwrapping right away.',
    'Это та же 3D-модель, что откроется по ссылке. Потяни за ленточку или плёнку, чтобы сразу начать вскрытие.',
  ],
  'aria.previewCanvas': ['Interactive gift preview', 'Интерактивное превью подарка'],
  'constructor.resetGift': ['Reset gift', 'Сбросить подарок'],
  'constructor.sectionLink': ['Gift link', 'Ссылка на подарок'],
  'constructor.linkAria': ['Gift link', 'Ссылка на подарок'],
  'constructor.copy': ['Copy', 'Скопировать'],
  'constructor.copyShort': ['Copy short', 'Скопировать короткую'],
  'constructor.copyShortAria': ['Copy short link', 'Скопировать короткую ссылку'],
  'constructor.shortLinkLabel': ['Short link', 'Короткая ссылка'],
  'constructor.shortLinkAria': ['Short link', 'Короткая ссылка'],
  'constructor.share': ['Share…', 'Поделиться…'],
  'constructor.openGift': ['Open gift', 'Открыть подарок'],
  'constructor.linkHelp': [
    'The link contains all gift settings and the photo — you can send it in a messenger or social network.',
    'Ссылка содержит все настройки подарка и фото — её можно отправить в мессенджер или соцсеть.',
  ],
  'constructor.boxTitle': ['Box {n}', 'Коробка {n}'],
  'constructor.outerBox': ['outer', 'внешняя'],
  'constructor.innerBox': ['inner', 'вложенная'],
  'constructor.boxColor': ['Box color', 'Цвет коробки'],
  'constructor.boxColorAria': ['Box {n} color', 'Цвет коробки {n}'],
  'constructor.layersCount': ['Layers', 'Слоёв'],
  'constructor.layersAria': ['Wrapper layers for box {n}', 'Слоёв обёртки у коробки {n}'],
  'constructor.layerTitle': ['Layer {n}', 'Слой {n}'],
  'constructor.layerPreset': ['Film type', 'Тип плёнки'],
  'constructor.layerPalette': ['Film color', 'Цвет плёнки'],
  'constructor.paletteAria': ['Film color, layer {n}', 'Цвет плёнки, слой {n}'],
  'constructor.layerPattern': ['Pattern', 'Узор'],
  'constructor.boxlessHelp': [
    'No-box mode: only the first box wrapping is used; nested boxes are hidden.',
    'Режим «без коробки»: используется упаковка только первой коробки, вложенные коробки скрыты.',
  ],
  'constructor.summaryInside': ['Inside: {kind}', 'Внутри: {kind}'],
  'constructor.summaryBoxless': ['No box · Wrapper layers: {count}', 'Без коробки · Слоёв обёртки: {count}'],
  'constructor.summaryCount': ['Boxes: {boxes} · Total wrapper layers: {layers}', 'Коробок: {boxes} · Слоёв обёртки всего: {layers}'],
  'constructor.summaryBox': ['Box {n}', 'Коробка {n}'],
  'constructor.summaryOuter': [' (outer)', ' (внешняя)'],
  'constructor.summaryLayer': ['layer {n}: {preset} · {palette} · {pattern}', 'слой {n}: {preset} · {palette} · {pattern}'],
  'constructor.summaryExtras': ['Extras: {extras}', 'Дополнительно: {extras}'],
  'constructor.extraRibbon': ['ribbon and bow', 'лента с бантом'],
  'constructor.extraSnow': ['snow', 'снег'],
  'constructor.extraTear': ['tear-open perforation', 'отрывная перфорация'],
  'constructor.extraBoxless': ['no box', 'без коробки'],
  'constructor.summaryPhotoUrl': ['Picture: image link', 'Картинка: по ссылке'],
  'constructor.summaryPhotoCustom': ['Picture: custom uploaded', 'Картинка: своё загруженное'],
  'constructor.summaryPhotoMeme': ['Picture: picture {n}', 'Картинка: картинка {n}'],
  'constructor.longLink': [
    'The link is long ({count} characters) — Telegram or another messenger may truncate it. Shorten the message or use Share.',
    'Ссылка получилась длинной ({count} знаков) — Telegram или другой мессенджер может её обрезать. Можно сократить поздравление или отправить через «Поделиться».',
  ],
  'constructor.photoPreparing': ['Preparing photo…', 'Готовим фото…'],
  'constructor.photoError': ['Could not load this image.', 'Не получилось загрузить это изображение.'],
  'constructor.shortening': ['Shortening link…', 'Сокращаем ссылку…'],
  'constructor.copied': ['Link copied', 'Ссылка скопирована'],
  'constructor.copyManual': ['Select the link and copy it manually', 'Выдели ссылку и скопируй вручную'],
  'constructor.shortFailedCopied': [
    'Could not shorten the link — the full link was copied.',
    'Не удалось сократить ссылку — скопирована полная ссылка.',
  ],
  'constructor.shareSent': ['Link sent', 'Ссылка отправлена'],
  'constructor.shortFailedShared': [
    'Could not shorten the link — the full link was shared.',
    'Не удалось сократить ссылку — отправлена полная ссылка.',
  ],
  'constructor.shareFailed': ['Could not share — copy the link using the button above.', 'Не получилось поделиться — скопируй ссылку кнопкой выше.'],
  'constructor.previewFallback': [
    '3D preview is unavailable on this device. Settings and the gift link still work as usual.',
    '3D-превью недоступно на этом устройстве. Настройки и ссылку на подарок можно использовать как обычно.',
  ],

  'snapshot.title': ['Gift snapshot', 'Снимок подарка'],
  'snapshot.errorTitle': ['Snapshot link is broken', 'Ссылка на снимок повреждена'],
  'snapshot.brokenPageTitle': ['Broken link — Gift snapshot', 'Ссылка повреждена — Снимок подарка'],
  'snapshot.errorText': [
    'Could not restore the gift snapshot. The link may be truncated or copied incompletely.',
    'Не получилось восстановить снимок подарка. Возможно, ссылка обрезана или скопирована не полностью.',
  ],
  'snapshot.photoUnavailable': [
    'Could not show the 3D snapshot on this device. You can still open the gift using the button below.',
    'Не удалось показать 3D-снимок на этом устройстве. Подарок можно открыть по кнопке ниже.',
  ],
};

const STORAGE_KEY = 'unwrap-stress-lang';
let currentLang: Lang = 'en';
const listeners = new Set<() => void>();
let initialized = false;

function readSavedLang(): Lang | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === 'en' || value === 'ru' ? value : null;
  } catch {
    return null;
  }
}

function detectLang(): Lang {
  const saved = readSavedLang();
  if (saved) return saved;
  const nav = window.navigator;
  const candidates = nav.languages && nav.languages.length > 0
    ? nav.languages
    : [nav.language || 'en'];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.toLowerCase().startsWith('ru')) return 'ru';
  }
  return 'en';
}

export function t(key: string, vars?: Record<string, string | number>): string {
  const entry = MESSAGES[key];
  let text = entry ? entry[currentLang === 'ru' ? 1 : 0] : key;
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.replace(new RegExp(`\\{${name}\\}`, 'g'), String(value));
    }
  }
  return text;
}

export function getLang(): Lang {
  return currentLang;
}

function applyDomTranslations(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((element) => {
    const key = element.dataset.i18n;
    if (key) element.textContent = t(key);
  });
  root.querySelectorAll<HTMLElement>('[data-i18n-aria-label]').forEach((element) => {
    const key = element.dataset.i18nAriaLabel;
    if (key) element.setAttribute('aria-label', t(key));
  });
  root.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((element) => {
    const key = element.dataset.i18nTitle;
    if (key) element.setAttribute('title', t(key));
  });
  root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-i18n-placeholder]').forEach((element) => {
    const key = element.dataset.i18nPlaceholder;
    if (key) element.setAttribute('placeholder', t(key));
  });
  root.querySelectorAll<HTMLImageElement>('[data-i18n-alt]').forEach((element) => {
    const key = element.dataset.i18nAlt;
    if (key) element.setAttribute('alt', t(key));
  });
  root.querySelectorAll<HTMLMetaElement>('[data-i18n-content]').forEach((element) => {
    const key = element.dataset.i18nContent;
    if (key) element.setAttribute('content', t(key));
  });
}

export function updateLanguageButtons(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-lang-toggle]').forEach((button) => {
    const label = t('aria.languageSwitch');
    const target = currentLang === 'en' ? 'ru' : 'en';
    button.setAttribute('aria-label', label);
    button.setAttribute('title', label);
    button.dataset.targetLang = target;
  });
}

export function setLang(lang: Lang): void {
  currentLang = lang;
  try {
    window.localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Private mode: language still switches for this page.
  }
  document.documentElement.lang = lang;
  applyDomTranslations();
  updateLanguageButtons();
  for (const listener of listeners) listener();
}

export function toggleLang(): void {
  setLang(currentLang === 'en' ? 'ru' : 'en');
}

export function onLanguageChange(listener: () => void): void {
  listeners.add(listener);
}

export function applyTranslations(): void {
  applyDomTranslations();
  updateLanguageButtons();
}

export function initI18n(): void {
  if (initialized) return;
  initialized = true;
  currentLang = detectLang();
  document.documentElement.lang = currentLang;
  applyTranslations();
  document.querySelectorAll<HTMLButtonElement>('[data-lang-toggle]').forEach((button) => {
    button.addEventListener('click', toggleLang);
  });
}
