export const MEME_COUNT = 20;
export const PHOTOS_PER_PAINTING = 4;

export function memeFile(index: number): string {
  const normalized = ((Math.trunc(index) % MEME_COUNT) + MEME_COUNT) % MEME_COUNT;
  return `meme-${String(normalized + 1).padStart(2, '0')}.jpg`;
}

export function memeAssetUrl(index: number): string {
  const base = import.meta.env.BASE_URL || '/';
  return `${base}memes/${memeFile(index)}`;
}
