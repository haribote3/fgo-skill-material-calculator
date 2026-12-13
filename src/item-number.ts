import {DIGIT_H, DIGIT_W, extractCountGlyphs, type Glyph} from './count-core.js';

type Band = {top: number; bottom: number};
export type NumberSegmentation = {
  threshold?: number;
  band?: Band;
  left?: number;
  right?: number;
  glyphCount?: number;
  reason?: string;
};

// Work in the number area of one card, below the ownership label and to the left of the unit.
export function numberGlyphAlternatives(image: ImageData, trace?: NumberSegmentation[]): Glyph[][] {
  const {width, height, data} = image;
  const candidates: Glyph[][] = [];
  for (const threshold of [170, 150, 122]) {
    const mask = new Uint8Array(width * height);
    const bands: Band[] = [];
    let top = -1;
    for (let y = 0; y <= height; y++) {
      let pixels = 0;
      for (let x = 0; y < height && x < width; x++) {
        const offset = (y * width + x) * 4;
        const r = data[offset], g = data[offset + 1], b = data[offset + 2];
        const low = Math.min(r, g, b);
        if (low >= threshold && Math.max(r, g, b) - low <= 70) {
          mask[y * width + x] = 1;
          pixels++;
        }
      }
      if (pixels && top === -1) top = y;
      if (!pixels && top !== -1) {
        if (y - top >= 7 && y - top <= height * .76) bands.push({top, bottom: y});
        top = -1;
      }
    }

    const last = bands.at(-1);
    const entry: NumberSegmentation | undefined = trace && {threshold, band: last};
    if (entry) trace?.push(entry);
    if (!last || last.bottom >= height || last.top === 0) {
      if (entry) entry.reason = last ? 'clipped-band' : 'no-digit-band';
      continue;
    }
    let left = width, right = 0;
    for (let y = last.top; y < last.bottom; y++) {
      for (let x = 0; x < width; x++) {
        if (!mask[y * width + x]) continue;
        left = Math.min(left, x);
        right = Math.max(right, x + 1);
      }
    }
    if (entry) Object.assign(entry, {left, right});
    // A clipped glyph can make a long count look like a shorter valid number.
    if (left <= 0 || right >= width || width - right > width * .3) {
      if (entry) entry.reason = 'unexpected-number-edge';
      continue;
    }
    const scale = 19 / (last.bottom - last.top);
    const scaledWidth = Math.round((right - left) * scale);
    if (scaledWidth < 3 || scaledWidth > DIGIT_W - 8) {
      if (entry) entry.reason = 'unexpected-normalized-width';
      continue;
    }
    const rgba = new Uint8ClampedArray(DIGIT_W * DIGIT_H * 4);
    for (let y = 0; y < 19; y++) {
      const sy = last.top + Math.floor((y + .5) / scale);
      for (let x = 0; x < scaledWidth; x++) {
        const sx = left + Math.floor((x + .5) / scale);
        if (sx >= right || !mask[sy * width + sx]) continue;
        const offset = ((y + 4) * DIGIT_W + x + 4) * 4;
        rgba.fill(255, offset, offset + 4);
      }
    }
    try {
      const glyphs = extractCountGlyphs(rgba);
      candidates.push(glyphs);
      if (entry) entry.glyphCount = glyphs.length;
    } catch (error) {
      // Another threshold can separate strokes touching the background or a neighboring digit.
      if (entry) entry.reason = error instanceof Error ? error.message : 'segmentation-failed';
    }
  }
  return candidates;
}
