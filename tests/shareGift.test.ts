import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  decodeSharedGift,
  encodeSharedGift,
  giftFromSharedConfig,
  readSharedGiftFromLocation,
  readSharedGiftStateFromLocation,
  sanitizeSharedGift,
  type SharedGiftConfig,
} from '../src/shareGift.ts';

const v2Config: SharedGiftConfig = {
  v: 2,
  from: 'Аня',
  msg: 'С днём рождения!',
  kind: 'painting',
  boxes: [
    {
      color: '#ffeedd',
      layers: [
        { preset: 'glitter', palette: 'emerald', pattern: 'dots' },
        { preset: 'satin', palette: 'ruby', pattern: 'plaid' },
      ],
    },
    {
      color: '#ddeeff',
      layers: [
        { preset: 'mirrorFoil', palette: 'midnight', pattern: 'snowflakes' },
      ],
    },
  ],
  snow: true,
  ribbon: true,
  tearOpen: true,
  boxless: false,
  meme: 4,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('shared gift links', () => {
  it('round-trips per-box colors and per-layer film settings', () => {
    const decoded = decodeSharedGift(encodeSharedGift(v2Config));
    expect(decoded).toEqual(v2Config);

    const gift = giftFromSharedConfig(decoded!);
    expect(gift.layers).toHaveLength(2);
    expect(gift.layers[1].presetId).toBe('satin');
    expect(gift.layers[1].palette.name).toBe('ruby');
    expect(gift.layers[1].pattern).toBe('plaid');
    expect(gift.boxColor).toBe(0xffeedd);
    expect(gift.inner?.boxColor).toBe(0xddeeff);
    expect(gift.inner?.layers[0].presetId).toBe('mirrorFoil');
    expect(gift.inner?.layers[0].palette.name).toBe('midnight');
  });

  it('migrates legacy v1 links to every box and layer', () => {
    const legacy = sanitizeSharedGift({
      v: 1,
      from: 'Ира',
      msg: 'Привет',
      kind: 'gpu',
      preset: 'glitter',
      palette: 'emerald',
      pattern: 'dots',
      boxColor: '#aabbcc',
      layers: 2,
      boxes: 3,
      snow: true,
      ribbon: true,
      tearOpen: false,
      boxless: false,
      meme: 0,
    });
    expect(legacy).not.toBeNull();
    expect(legacy?.v).toBe(2);
    expect(legacy?.boxes).toHaveLength(3);
    for (const box of legacy!.boxes) {
      expect(box.color).toBe('#aabbcc');
      expect(box.layers).toHaveLength(2);
      for (const layer of box.layers) {
        expect(layer).toEqual({ preset: 'glitter', palette: 'emerald', pattern: 'dots' });
      }
    }
    const gift = giftFromSharedConfig(legacy!);
    expect(gift.inner?.inner?.boxColor).toBe(0xaabbcc);
    expect(gift.inner?.inner?.layers).toHaveLength(2);
  });

  it('sanitizes broken data and rejects malformed tokens', () => {
    expect(decodeSharedGift('not-a-gift')).toBeNull();
    expect(decodeSharedGift('')).toBeNull();
    const fallback = sanitizeSharedGift({
      v: 2,
      kind: 'painting',
      boxes: [{ color: 'red', layers: [] }, { layers: [{ preset: 'nope', palette: 'nope', pattern: 'nope' }] }],
    });
    expect(fallback?.boxes).toHaveLength(2);
    expect(fallback?.boxes[0].color).toBe('#f1efea');
    expect(fallback?.boxes[0].layers).toEqual([{ preset: 'satin', palette: 'ruby', pattern: 'plain' }]);
    expect(fallback?.boxes[1].layers[0]).toEqual({ preset: 'satin', palette: 'ruby', pattern: 'plain' });
  });

  it('accepts kraft paper, new noble palettes and printed patterns', () => {
    const decoded = sanitizeSharedGift({
      ...v2Config,
      boxes: [{
        color: '#1f2225',
        layers: [{ preset: 'kraft', palette: 'burgundy', pattern: 'stars' }],
      }],
    })!;
    expect(decoded.boxes[0].layers[0]).toEqual({
      preset: 'kraft',
      palette: 'burgundy',
      pattern: 'stars',
    });
    const gift = giftFromSharedConfig(decoded);
    expect(gift.layers[0].presetId).toBe('kraft');
    expect(gift.layers[0].palette.name).toBe('burgundy');
    expect(gift.ribbonStyle).toBeTruthy();
    expect(gift.ribbonColor).toBeTypeOf('number');
  });

  it('preserves per-layer pattern shifts and supplies deterministic ribbon looks', () => {
    const decoded = sanitizeSharedGift({
      ...v2Config,
      boxes: [{
        color: '#1f2225',
        layers: [{ preset: 'mattePaper', palette: 'burgundy', pattern: 'stars', shift: [0.25, 0.75] }],
      }],
    })!;
    expect(decoded.boxes[0].layers[0].shift).toEqual([0.25, 0.75]);
    const gift = giftFromSharedConfig(decoded);
    expect(gift.layers[0].patternShift).toEqual([0.25, 0.75]);
    expect(gift.ribbonStyle).toBeTruthy();
  });


  it('prefers an external image URL over an embedded photo and rejects unsafe URLs', () => {
    const decoded = sanitizeSharedGift({
      ...v2Config,
      photoUrl: '  https://example.com/photo.jpg  ',
      photo: 'data:image/png;base64,AAAA',
    })!;
    expect(decoded.photoUrl).toBe('https://example.com/photo.jpg');
    expect(decoded.photo).toBeUndefined();
    expect(giftFromSharedConfig(decoded).item.customPhoto).toBe('https://example.com/photo.jpg');

    const fallback = sanitizeSharedGift({
      ...v2Config,
      photo: 'data:image/jpeg;base64,AAAA',
    })!;
    expect(fallback.photoUrl).toBeUndefined();
    expect(fallback.photo).toBe('data:image/jpeg;base64,AAAA');
    expect(giftFromSharedConfig(fallback).item.customPhoto).toBe('data:image/jpeg;base64,AAAA');

    for (const photoUrl of ['javascript:alert(1)', 'data:text/html,hi', 'not a url', `https://example.com/${'a'.repeat(5000)}`]) {
      const unsafe = sanitizeSharedGift({ ...v2Config, photoUrl })!;
      expect(unsafe.photoUrl).toBeUndefined();
    }
  });

  it('round-trips an ornament gift with its meme or custom picture', () => {
    const decoded = sanitizeSharedGift({
      ...v2Config,
      kind: 'ornament',
      boxless: true,
      boxes: [{
        color: '#f1ede4',
        layers: [{ preset: 'satin', palette: 'ruby', pattern: 'snowflakes' }],
      }],
      meme: 16,
    })!;
    expect(decoded.kind).toBe('ornament');
    expect(decoded.boxless).toBe(false);
    const gift = giftFromSharedConfig(decoded);
    expect(gift.item.kind).toBe('ornament');
    expect(gift.item.photos).toEqual([16]);
    expect(gift.box.width).toBe(gift.box.height);
    expect(gift.boxless).toBe(false);

    const custom = giftFromSharedConfig(sanitizeSharedGift({
      ...decoded,
      photoUrl: 'https://example.com/meme.jpg',
    })!);
    expect(custom.item.customPhoto).toBe('https://example.com/meme.jpg');
  });

  it('round-trips an acrylic figure gift without enabling boxless mode', () => {
    const decoded = sanitizeSharedGift({
      ...v2Config,
      kind: 'figure',
      boxless: true,
      boxes: [{
        color: '#f1ede4',
        layers: [{ preset: 'satin', palette: 'ruby', pattern: 'snowflakes' }],
      }],
      meme: 2,
    })!;
    expect(decoded.kind).toBe('figure');
    expect(decoded.boxless).toBe(false);
    const gift = giftFromSharedConfig(decoded);
    expect(gift.item.kind).toBe('figure');
    expect(gift.item.photos).toHaveLength(1);
    expect(gift.boxless).toBe(false);
  });

  it('keeps boxless gifts single-stage without box depth flags', () => {
    const decoded = sanitizeSharedGift({
      ...v2Config,
      boxless: true,
      boxes: [v2Config.boxes[0], v2Config.boxes[1]],
    })!;
    const gift = giftFromSharedConfig(decoded);
    expect(gift.boxless).toBe(true);
    expect(gift.inner).toBeUndefined();
    expect(gift.tearOpen).toBe(false);
  });

  it('does not crash on a malformed percent escape in the URL hash', () => {
    vi.stubGlobal('window', { location: { hash: '#gift=%', search: '' } });
    expect(readSharedGiftFromLocation()).toBeNull();
    expect(readSharedGiftStateFromLocation()).toEqual({ status: 'invalid' });
  });

  it('distinguishes a missing gift link from a broken one', () => {
    vi.stubGlobal('window', { location: { hash: '', search: '' } });
    expect(readSharedGiftStateFromLocation()).toEqual({ status: 'none' });

    vi.stubGlobal('window', { location: { hash: '#gift=not-valid', search: '' } });
    expect(readSharedGiftStateFromLocation()).toEqual({ status: 'invalid' });

    vi.stubGlobal('window', { location: { hash: '', search: '?gift=not-valid' } });
    expect(readSharedGiftStateFromLocation()).toEqual({ status: 'invalid' });
  });
});
