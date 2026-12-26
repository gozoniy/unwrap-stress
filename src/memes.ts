export const MEME_COUNT = 20;
export const PHOTOS_PER_PAINTING = 4;

// Five collages of four 2026 memes each: every downloaded meme is used once.
// Indices point at public/memes/meme-01.jpg ... meme-20.jpg (0-based here).
export const MEME_PAINTINGS: readonly (readonly number[])[] = [
  [0, 1, 7, 14],
  [2, 5, 10, 16],
  [3, 8, 12, 18],
  [4, 6, 9, 15],
  [11, 13, 17, 19],
];

export function memeFile(index: number): string {
  const normalized = ((Math.trunc(index) % MEME_COUNT) + MEME_COUNT) % MEME_COUNT;
  return `meme-${String(normalized + 1).padStart(2, '0')}.jpg`;
}

export function memeAssetUrl(index: number): string {
  const base = import.meta.env.BASE_URL || '/';
  return `${base}memes/${memeFile(index)}`;
}
