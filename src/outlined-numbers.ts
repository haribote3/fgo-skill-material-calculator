import type { Mode } from './overlap.js';
import { LEVELS, type SkillLevel } from './skill-core.js';

const profiles = {
  normal: { slots: 3, rightInset: 12, pitch: 17.5, extra: 9, baseline: 87.5 },
  append: { slots: 5, rightInset: 12, pitch: 18.5, extra: 9, baseline: 91 },
} as const;

type SkillLayout = Mode | 'exchange';
export type Outline = { width: number; height: number; white: Uint8Array; gold: Uint8Array };
export type OutlineExample = { level: SkillLevel; pixels: number[] };
export type AppendDigitTrace = {
  x: number;
  y: number;
  initial: SkillLevel;
  value: SkillLevel | null;
  mask: string;
  candidates: {level: SkillLevel; distance: number}[];
  probes: {dx: number; loops: {y: number; area: number}[][]}[];
};
export type SkillDigitCheck = {
  crop: (x: number, y: number) => ImageData;
  uncertain: (slot: number, levels: SkillLevel[]) => void;
  fallbackExamples?: OutlineExample[];
  recheck?: boolean;
  realignNormal?: boolean;
  recoverNormalBlanks?: boolean;
  whiteDigits?: boolean;
  faintSeven?: boolean;
  blankSlots?: readonly boolean[];
  reviewWhiteEightSlots?: readonly boolean[];
  resolveCloseSix?: boolean;
  guardSmallDigits?: boolean;
  locate?: (positions: readonly number[], y: number) => void;
  traceAppend?: (slots: AppendDigitTrace[]) => void;
  confirmAppendDigit?: (slot: number) => void;
};
const closeNormalLevels: Partial<Record<SkillLevel, readonly SkillLevel[]>> = {5: [6], 6: [5, 8], 8: [6, 9], 9: [8]};
const normalRecheckOffsets = [[0, 0], [-.75, 0], [.75, 0], [0, -.75], [0, .75]] as const;
const whiteEightOffsets = [[0, 0], [0, -1], [0, 1], [-1, 0], [1, 0], [-1, 1], [1, -1]] as const;
const faintSevenOffsets = [[0, 0], [0, 1], [0, -1], [0, 2], [0, -2], [0, 3], [0, -3], [0, -4], [0, -5],
  [-1, 0], [1, 0], [-1, -3], [1, -3], [-3, -2], [3, -2], [-3, -3], [3, -3]] as const;
type Strip = { width: number; height: number; pixels: number[] };

export function outlinedPixels(rgba: Uint8ClampedArray, width: number, height: number,
  faintYellow = false, skillBand = false, recoverAppendLeftEdge = false): Outline {
  // Skill positions and retries stay within this band. Keep the four-pixel
  // halo for the edge test. The lab also reads coins and uses the full image.
  const top = skillBand ? 64 : 4;
  const bottom = skillBand ? Math.min(103, height - 4) : height - 4;
  const values = new Uint8Array(width * height);
  for (let i = (top - 4) * width; i < Math.min(values.length, (bottom + 4) * width); i++) {
    values[i] = Math.round(.35 * rgba[i * 4] + .45 * rgba[i * 4 + 1] + .20 * rgba[i * 4 + 2]);
  }
  const white = new Uint8Array(values.length), gold = new Uint8Array(values.length);
  const [minRed, minGreen, minChroma] = faintYellow ? [130, 110, 35] : [149, 129, 55];
  for (let y = top; y < bottom; y++) for (let x = 4; x < width - 4; x++) {
    const i = y * width + x, r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
    const yellow = r >= minRed && g >= minGreen && r - b >= minChroma && Math.abs(r - g) < 78;
    const pale = Math.min(r, g, b) >= 135 && Math.max(r, g, b) - Math.min(r, g, b) < 63;
    if (!yellow && !pale) continue;
    let evidence = 0;
    for (const step of [1, width, width - 1, width + 1]) {
      let near = 255, far = 255;
      for (let distance = 1; distance <= 4; distance++) {
        near = Math.min(near, values[i - step * distance]);
        far = Math.min(far, values[i + step * distance]);
      }
      evidence = Math.max(evidence, values[i] - Math.max(near, far));
      // The bright card border can mask the leftmost stem in a dim row of five tens.
      if (recoverAppendLeftEdge && pale && !yellow && step === 1 && x < 10) evidence = Math.max(evidence, values[i] - far);
    }
    if (evidence >= 54) (yellow ? gold : white)[i] = 1;
  }
  return { width, height, white, gold };
}

function point(mask: Outline, pixels: Uint8Array, x: number, y: number) {
  const xx = Math.round(x), yy = Math.round(y);
  return xx >= 0 && xx < mask.width && yy >= 0 && yy < mask.height ? pixels[yy * mask.width + xx] : 0;
}

function strip(outline: Outline, x: number, y: number, level: SkillLevel): Strip {
  const width = level === 10 ? 20 : 11, height = 13;
  const pixels = level > 0 && level < 10 ? outline.gold : outline.white;
  const left = x + 5 - width + 1;
  return {
    width, height, pixels: Array.from({length: width * height}, (_, i) =>
      point(outline, pixels, left + i % width, y - 6 + Math.floor(i / width))),
  };
}

function packedStrip(outline: Outline, x: number, y: number, level: SkillLevel) {
  const width = level === 10 ? 20 : 11;
  const pixels = level > 0 && level < 10 ? outline.gold : outline.white;
  const left = Math.round(x + 6 - width), top = Math.round(y - 6);
  const words = new Uint32Array(Math.ceil(width * 13 / 32));
  for (let row = 0; row < 13; row++) {
    const yy = top + row;
    if (yy < 0 || yy >= outline.height) continue;
    for (let col = Math.max(0, -left); col < Math.min(width, outline.width - left); col++) {
      const i = row * width + col;
      words[i >>> 5] |= pixels[yy * outline.width + left + col] << (i & 31);
    }
  }
  return words;
}

function slash(outline: Outline, x: number, y: number) {
  let hits = 0;
  for (let dy = -3; dy <= 3; dy++) {
    const xx = x - dy * .53;
    if (point(outline, outline.white, xx, y + dy) || point(outline, outline.white, xx + 1, y + dy)) hits++;
  }
  return hits / 7;
}

function packPixels(pixels: number[]) {
  const words = new Uint32Array(Math.ceil(pixels.length / 32));
  for (let i = 0; i < pixels.length; i++) words[i >>> 5] |= pixels[i] << (i & 31);
  return words;
}

// Center strokes distinguish numerals. The outer edge often still contains portrait detail.
function centerMask(width: number) {
  return packPixels(Array.from({ length: width * 13 }, (_, index) => {
    const x = index % width, y = Math.floor(index / width);
    return Number(x >= 2 && x < width - 2 && y >= 2 && y <= 10);
  }));
}

const goldCenter = centerMask(11);
const tenCenter = centerMask(20);
const dashCenter = packPixels(Array.from({ length: 11 * 13 }, (_, index) => {
  const x = index % 11, y = Math.floor(index / 11);
  return Number(x >= 2 && x <= 8 && y >= 4 && y <= 8);
}));

function countBits(word: number) {
  word -= (word >>> 1) & 0x55555555;
  word = (word & 0x33333333) + ((word >>> 2) & 0x33333333);
  word = (word + (word >>> 4)) & 0x0f0f0f0f;
  return Math.imul(word, 0x01010101) >>> 24;
}

function outlineDistance(a: Uint32Array, b: Uint32Array, center?: Uint32Array) {
  let union = 0, difference = 0, centerUnion = 0, centerDifference = 0;
  for (let i = 0; i < a.length; i++) {
    const joined = a[i] | b[i], distinct = a[i] ^ b[i];
    union += countBits(joined);
    difference += countBits(distinct);
    if (center) {
      centerUnion += countBits(joined & center[i]);
      centerDifference += countBits(distinct & center[i]);
    }
  }
  if (!union) return 1;
  return center ? (centerDifference + .35 * (difference - centerDifference)) / (centerUnion + .35 * (union - centerUnion))
    : difference / union;
}

function distance(a: number[], b: number[]) {
  let union = 0, difference = 0;
  for (let i = 0; i < a.length; i++) {
    union += Number(!!(a[i] || b[i]));
    difference += Number(a[i] !== b[i]);
  }
  return union ? difference / union : 1;
}

export function trainOutlinedRow(source: Outline, layout: SkillLayout, levels: SkillLevel[]): OutlineExample[] {
  const mode = layout === 'exchange' ? 'append' : layout;
  const profile = profiles[mode];
  // The exchange screen also draws dashes, separators, and level ten in gold.
  const outline = layout === 'exchange' ? { ...source, white: source.gold } : source;
  if (levels.length !== profile.slots) return [];
  let best: { examples: OutlineExample[]; score: number } | null = null;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const y = profile.baseline + dy;
    let x = outline.width - profile.rightInset + dx, score = -.015 * (Math.abs(dx) + Math.abs(dy));
    const examples: OutlineExample[] = [];
    for (let i = levels.length - 1; i >= 0; i--) {
      const level = levels[i], piece = strip(outline, x, y, level);
      const advance = profile.pitch + (level === 10 ? profile.extra : 0);
      if (i > 0) score += slash(outline, x - advance + profile.pitch / 2, y);
      const ink = piece.pixels.reduce((sum, pixel) => sum + pixel, 0);
      if (ink >= (level === 0 ? 5 : 10) && ink <= 90) {
        examples.push({ level, pixels: piece.pixels });
        score += .45;
      }
      x -= advance;
    }
    if (!best || score > best.score) best = { examples, score };
  }
  return best?.examples ?? [];
}

function visibleDash(outline: Outline, x: number, y: number, shortDash = false) {
  for (let dy = shortDash ? -3 : -1; dy <= 3; dy++) {
    let run = 0;
    for (let dx = -5; dx <= 5; dx++) {
      const xx = x + dx, yy = y + dy;
      const stroke = point(outline, outline.white, xx, yy);
      const above = point(outline, outline.white, xx, yy - 2);
      const below = point(outline, outline.white, xx, yy + 2);
      run = stroke && !above && !below ? run + 1 : 0;
      if (run >= 5) return true;
      if (shortDash && run === 4) {
        for (const adjacent of [-1, 1]) {
          let support = 0;
          for (let i = 0; i < 4; i++) support += point(outline, outline.white, xx - i, yy + adjacent);
          if (support >= 3) return true;
        }
      }
    }
  }
  return false;
}

function isolatedAppendDash(outline: Outline, x: number, y: number) {
  for (let dy = -1; dy <= 1; dy++) for (let start = -3; start <= 0; start++) {
    let stroke = 0, clear = 0;
    for (let dx = start; dx < start + 5; dx++) {
      stroke += point(outline, outline.white, x + dx, y + dy);
      if (!point(outline, outline.white, x + dx, y + dy - 2) &&
          !point(outline, outline.white, x + dx, y + dy + 2)) clear++;
    }
    if (stroke === 5 && clear >= 4) return true;
  }
  return false;
}

function pairedAppendDash(outline: Outline, x: number, y: number) {
  const white = (dx: number, dy: number) => point(outline, outline.white, x + dx, y + dy);
  for (const dy of [-1, 0, 1]) for (const start of [-2, -1, 0]) {
    const end = start + 5;
    if (white(start - 1, dy) || white(start - 1, dy + 1) || white(end, dy) || white(end, dy + 1)) continue;
    let stroke = 0, clear = 0;
    for (let dx = start; dx < end; dx++) {
      stroke += white(dx, dy) && white(dx, dy + 1);
      if (!white(dx, dy - 1) && !white(dx, dy + 2)) clear++;
    }
    if (stroke === 5 && clear >= 3) return true;
  }
  return false;
}

function visibleAppendOne(outline: Outline, x: number, y: number) {
  const ink = (dx: number, dy: number) => point(outline, outline.gold, x + dx, y + dy);
  return [0, 1].some(stem => {
    let upright = 0, gap = 0;
    for (let dy = -3; dy <= 4; dy++) {
      upright += ink(stem, dy);
      gap += Number(!ink(stem + 2, dy));
    }
    return upright >= 7 && gap >= 5 && [-4, -3].some(top => ink(stem - 2, top) && ink(stem - 1, top));
  });
}

export function readsAppendOneRow(outline: Outline, examples: OutlineExample[], rgba: Uint8ClampedArray) {
  const ones = examples.filter(({level}) => level === 1).map(({pixels}) => packPixels(pixels));
  if (!ones.length) return false;
  const {slots, rightInset, baseline, pitch} = profiles.append;
  const {width, height} = outline;
  const gold = outline.gold.slice();
  // On pale blue or white art, a gold digit can be distinct in color even at a similar brightness.
  const chroma = (i: number) => rgba[4 * i] - rgba[4 * i + 2];
  for (let y = baseline - 11; y <= baseline + 10 && y < height; y++) for (let x = 4; x < width - 4; x++) {
    const i = y * width + x;
    const color = chroma(i);
    if (gold[i] || rgba[4 * i] < 149 || rgba[4 * i + 1] < 129 || color < 55) continue;
    const left = Math.min(chroma(i - 1), chroma(i - 2), chroma(i - 3));
    const right = Math.min(chroma(i + 1), chroma(i + 2), chroma(i + 3));
    if (color - Math.max(left, right) >= 55) gold[i] = 1;
  }
  const digits = {...outline, gold};
  for (let y = baseline - 5; y <= baseline + 4; y++) for (let dx = -4; dx <= 4; dx++) {
    const right = outline.width - rightInset + dx;
    const positions = Array.from({length: slots}, (_, slot) => Math.round(right - slot * pitch));
    if (!positions.every(x => {
      if (!visibleAppendOne(digits, x, y)) return false;
      const mask = packedStrip(digits, x, y, 1);
      return ones.some(example => outlineDistance(mask, example, goldCenter) <= .42);
    })) continue;
    if (positions.slice(1).every((left, index) =>
      [-1, 0, 1].some(shift => slash(outline, (left + positions[index]) / 2 + shift, y) >= 4 / 7))) return true;
  }
  return false;
}

function visibleTen(outline: Outline, x: number, y: number) {
  return [-1, 0, 1].some(shift => {
    const {pixels, width} = strip(outline, x + shift, y, 10);
    const ink = (row: number, start: number, end: number) =>
      pixels.slice(row * width + start, row * width + end).reduce((total, value) => total + value, 0);
    const stem = [5, 6, 7, 8].some(column =>
      [3, 4, 5, 6, 7, 8, 9, 10].filter(row => pixels[row * width + column]).length >= 7);
    const hook = [2, 3, 4].some(row => ink(row, 3, 6) >= 2);
    const top = [1, 2, 3].some(row => ink(row, 12, 17) >= 3);
    const bottom = [8, 9, 10, 11].some(row => ink(row, 12, 17) >= 3);
    const hole = [3, 4, 5, 6, 7, 8].filter(row => ink(row, 10, 13) && ink(row, 16, 19) &&
      ink(row, 13, 16) <= 1).length >= 4;
    return stem && hook && top && bottom && hole;
  });
}

function visibleSmallTen(outline: Outline, x: number, y: number, scale: number) {
  const offset = (v: number) => Math.round(v * scale);
  const top = y + offset(-6), height = y + offset(6) - top + 1;
  const left = x + offset(-5), width = x + offset(5) - left + 1;
  let stem = 0;
  for (let dx = offset(-10); dx <= offset(-6); dx++) {
    let length = 0;
    for (let row = 0; row < height; row++) length += point(outline, outline.white, x + dx, top + row);
    stem = Math.max(stem, length);
  }
  if (stem < offset(7)) return false;

  // A small zero still needs a closed hole separate from the stem of the one.
  const mask = Uint8Array.from({length: width * height}, (_, i) =>
    point(outline, outline.white, left + i % width, top + Math.floor(i / width)));
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) continue;
    const region = [i];
    mask[i] = 1;
    let border = false, minY = height, maxY = 0;
    for (const cell of region) {
      const col = cell % width, row = Math.floor(cell / width);
      minY = Math.min(minY, row);
      maxY = Math.max(maxY, row);
      border ||= col === 0 || col === width - 1 || row === 0 || row === height - 1;
      for (const next of [col > 0 ? cell - 1 : -1, col < width - 1 ? cell + 1 : -1,
        row > 0 ? cell - width : -1, row < height - 1 ? cell + width : -1]) {
        if (next >= 0 && !mask[next]) {
          mask[next] = 1;
          region.push(next);
        }
      }
    }
    if (!border && region.length >= 4 && region.length <= 30 && maxY - minY >= 2) return true;
  }
  return false;
}

function independentAppendSlash(outline: Outline, left: number, right: number, y: number, scale: number) {
  // A zero's right wall lies near the slash. Count slanted ink only in the space between the digits.
  const afterZero = left + Math.round(3 * scale), beforeOne = right - Math.round(12 * scale);
  return [-2, -1, 0, 1, 2].some(shift => {
    const columns = new Set<number>();
    let matchingRows = 0;
    for (let dy = -3; dy <= 3; dy++) {
      const x = Math.round((left + right) / 2 - 4 + shift - dy * .53);
      const hits = [x, x + 1].filter(xx => xx > afterZero && xx < beforeOne && point(outline, outline.white, xx, y + dy));
      if (hits.length) matchingRows++;
      for (const hit of hits) columns.add(hit);
    }
    return matchingRows >= 4 && columns.size >= 3;
  });
}

function fitsMaxedAppendRow(outline: Outline, examples: OutlineExample[], scale: number, requireClosedZeros: boolean) {
  const width = 20, height = 13, left = 14, top = 6;
  const offset = (v: number) => Math.round(v * scale);
  const small = scale < 1;
  const templates = examples.map(({pixels}) => {
    if (!small) return packPixels(pixels);
    const reduced = new Array<number>(width * height).fill(0);
    for (const [i, pixel] of pixels.entries()) if (pixel)
      reduced[(top + offset(Math.floor(i / width) - top)) * width + left + offset(i % width - left)] = 1;
    return packPixels(reduced);
  });
  const bounds = small ? packPixels(Array.from({length: width * height}, (_, i) => {
    const x = i % width - left, y = Math.floor(i / width) - top;
    return Number(x >= offset(-left) && x <= offset(5) && Math.abs(y) <= offset(6));
  })) : undefined;
  const {slots, rightInset, baseline} = profiles.append;
  const matches = new Map<number, boolean>();
  const matchesTen = (x: number, y: number) => {
    const position = y * outline.width + x;
    const cached = matches.get(position);
    if (cached !== undefined) return cached;
    const pixels = packedStrip(outline, x, y, 10);
    if (bounds) for (let i = 0; i < pixels.length; i++) pixels[i] &= bounds[i];
    const found = templates.some(example => outlineDistance(pixels, example, small ? undefined : tenCenter) <= .39) &&
      (small || requireClosedZeros ? visibleSmallTen(outline, x, y, scale) : visibleTen(outline, x, y));
    matches.set(position, found);
    return found;
  };
  // The stricter check can search farther when a faint card border shifted the crop.
  const shiftLimit = requireClosedZeros ? 6 : 3;
  const firstBaseline = baseline - (requireClosedZeros ? 7 : 5);
  const lastBaseline = baseline + (requireClosedZeros ? 7 : 4);
  const minPitch = requireClosedZeros ? 19 : 20;
  const maxPitch = requireClosedZeros ? 25 : 24;
  const offsets = requireClosedZeros ? [0, -1, 1] : [0];
  for (let y = firstBaseline; y <= lastBaseline; y++) for (let dx = -shiftLimit; dx <= shiftLimit; dx++) {
    const right = outline.width - rightInset + dx;
    if (!matchesTen(right, y)) continue;
    for (let pitch = minPitch; pitch <= maxPitch; pitch += .5) {
      // Fractional resampling can move one numeral a pixel relative to its neighbors.
      // Require a connected row with a separate slash between each pair of matched numerals.
      let aligned = [{x: right, y}];
      for (let slot = 1; slot < slots && aligned.length; slot++) {
        const center = Math.round(right - slot * pitch);
        const candidates = offsets.flatMap(dx => offsets.map(dy => ({x: center + dx, y: y + dy})));
        const preceding = aligned;
        aligned = candidates.filter(left => matchesTen(left.x, left.y) && preceding.some(right => {
          if (requireClosedZeros) return right.x - left.x >= 19 && Math.abs(right.y - left.y) <= 1 &&
            independentAppendSlash(outline, left.x, right.x, Math.round((left.y + right.y) / 2), scale);
          return [-2, -1, 0, 1, 2].some(shift => slash(outline, (left.x + right.x) / 2 - 4 + shift, y) >= 4 / 7);
        }));
      }
      if (aligned.length) return true;
    }
  }
  return false;
}

export function readsMaxedAppendRow(outline: Outline, examples: OutlineExample[], requireClosedZeros = false): boolean {
  const tens = examples.filter(example => example.level === 10);
  return !!tens.length && outline.white.some(Boolean) &&
    [1, .95, .90, .85, .80].some(scale => fitsMaxedAppendRow(outline, tens, scale, requireClosedZeros));
}

export function brightenedAppendOutline(rgba: Uint8ClampedArray, width: number, height: number, gain = 2): Outline {
  return outlinedPixels(rgba.map(value => value * gain), width, height, false, true, true);
}

function skillDigitLoops({data, width, height}: ImageData, contrast: number, white = false) {
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) {
    const r = data[4 * i], g = data[4 * i + 1], b = data[4 * i + 2];
    mask[i] = Number(white
      ? Math.min(r, g, b) >= contrast && Math.max(r, g, b) - Math.min(r, g, b) <= 55
      : r >= 125 && g >= 104 && r - b >= contrast && g - b >= contrast / 2);
  }
  const holes: {y: number; area: number}[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (mask[start]) continue;
    const region = [start];
    mask[start] = 1;
    let border = false, sumX = 0, sumY = 0;
    for (let i = 0; i < region.length; i++) {
      const x = region[i] % width, y = Math.floor(region[i] / width);
      sumX += x;
      sumY += y;
      border ||= x === 0 || x === width - 1 || y === 0 || y === height - 1;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
        const next = region[i] + dx + dy * width;
        if (!mask[next]) {
          mask[next] = 1;
          region.push(next);
        }
      }
    }
    const area = region.length, x = sumX / area, y = sumY / area;
    if (!border && area >= 10 && area <= 130 && x > width * .2 && x < width * .82 && y > height * .14 && y < height * .9)
      holes.push({y: y / height, area});
  }
  return holes.sort((a, b) => a.y - b.y);
}

const measureSkillDigit = (glyph: ImageData) => [32, 47, 60].map(contrast => skillDigitLoops(glyph, contrast));

function stripInk({width, pixels}: Strip, row: number, from: number, to: number) {
  let ink = 0;
  for (let column = from; column < to; column++) ink += pixels[row * width + column];
  return ink;
}

function hasAppendFiveStrokes(strip: Strip) {
  const ink = (row: number, from: number, to: number) => stripInk(strip, row, from, to);
  // A five has a top bar, a left stem above the middle bar, and a right
  // stroke below it. A missing loop by itself is common on faint eights.
  return [0, 1].some(row => ink(row, 2, 9) >= 5) &&
    [2, 3].every(row => ink(row, 1, 5) >= 2 && ink(row, 6, 10) === 0) &&
    [4, 5].some(row => ink(row, 2, 9) >= 5) &&
    [6, 7].every(row => ink(row, 1, 5) === 0 && ink(row, 6, 10) >= 2) &&
    [9, 10, 11].some(row => ink(row, 2, 9) >= 5);
}

function hasAppendSixStrokes(strip: Strip) {
  const ink = (row: number, from: number, to: number) => stripInk(strip, row, from, to);
  const left = (row: number) => strip.pixels.slice(row * strip.width, (row + 1) * strip.width).indexOf(1);
  // The upper hook turns inward, leaving a gap on the right before the
  // lower bowl. The left side widens toward the bowl without an eight's
  // pinched waist. A broken upper loop alone can also leave one hole.
  return [1, 2].some(row => ink(row, 2, 9) >= 4) &&
    ink(3, 7, 10) > 0 && ink(4, 5, 10) === 0 && ink(5, 8, 10) === 0 &&
    [3, 4, 5, 6].every(row => ink(row, 1, 5) > 0) &&
    left(5) < left(3) && left(5) <= left(4) && left(6) <= left(4) &&
    [7, 8, 9].every(row => ink(row, 1, 5) > 0 && ink(row, 6, 10) > 0) &&
    [10, 11].some(row => ink(row, 2, 9) >= 4);
}

function hasOnlyLowerSkillLoop(holes: ReturnType<typeof skillDigitLoops>) {
  return holes.length === 1 && holes[0].y >= .59 && holes[0].area >= 25;
}

function stableAppendBowl(crops: ReturnType<typeof measureSkillDigit>[]) {
  const loops = crops.flatMap(measurements => measurements.map(holes => holes[0]));
  const areas = loops.map(loop => loop.area), centers = loops.map(loop => loop.y);
  const smallest = Math.min(...areas);
  return smallest >= 45 && Math.max(...areas) <= smallest * 1.5 &&
    Math.max(...centers) - Math.min(...centers) <= .08;
}

function hasSmallUpperSkillLoop(holes: ReturnType<typeof skillDigitLoops>) {
  const [upper, lower] = holes;
  return holes.length === 2 && upper.y <= .48 && lower.y >= .59 &&
    lower.area >= 25 && upper.area <= .52 * lower.area;
}

function readSkillDigitShape(measurements: ReturnType<typeof measureSkillDigit>, first: SkillLevel, minArea = 10) {
  // Require the hole pattern to survive different color thresholds. An 8 has a
  // second enclosed area, while 6 and 9 have one in opposite halves of the glyph.
  const observations = measurements.map(measurement => {
    const holes = measurement.filter(hole => hole.area >= minArea);
    const [top, bottom] = holes;
    if (holes.length === 1) return top.y >= .59 ? 6 : top.y <= .48 ? 9 : undefined;
    if (holes.length === 2 && top.y <= .48 && bottom.y >= .59) {
      if (top.area >= .56 * bottom.area) return 8;
      // Resampling can close the small opening at the top of a 6.
      if (first === 6 && top.area <= .52 * bottom.area) return 6;
    }
    return undefined;
  });
  const agreed = observations[0];
  return agreed !== undefined && observations[1] === agreed &&
    (observations[2] === undefined || observations[2] === agreed) ? agreed : undefined;
}

export function hasNormalNineTail({data, width, height}: ImageData) {
  if (width !== 33 || height !== 39) return false;

  // The crop is centered on one normal skill digit. Align to the upper stroke
  // and compare the lower side strokes without treating enclosed areas as loops.
  function lowerStrokes(minimum: number, minTop: number) {
    const weight = (x: number, y: number) => {
      const i = (y * width + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      return r - b >= 45 ? Math.max(0, Math.min(r, g) - minimum) : 0;
    };
    let top = 0, weightedX = 0;
    for (let y = 9; y < 21; y++) for (let x = 8; x < 27; x++) {
      const ink = weight(x, y);
      top += ink;
      weightedX += x * ink;
    }
    if (top < minTop) return null;
    const center = Math.round(weightedX / top);
    if (center < 13 || center > 23) return null;
    let left = 0, right = 0;
    for (let y = 24; y < 32; y++) {
      for (let x = 8; x < center - 1; x++) left += weight(x, y);
      for (let x = center + 2; x < 27; x++) right += weight(x, y);
    }
    return {left, right};
  }
  const strokes = lowerStrokes(130, 900);
  if (!strokes || strokes.left + strokes.right < 530 || strokes.right <= 1.8 * strokes.left) return false;
  const bright = lowerStrokes(165, 1);
  return !!bright && bright.right >= 100 && bright.right >= 1.6 * bright.left;
}

export function recheckNormalEightOrNine(crop: SkillDigitCheck['crop'], x: number, y: number): 8 | 9 | null {
  let hasEight = false, hasNine = false, hasNineTail = false;
  // A low crop can miss the upper contour. Check nearby baselines independently.
  for (const dy of [0, -1, 1, -2, -3]) {
    let eights = 0, nines = 0, tails = 0;
    for (const dx of [0, -.75, .75]) {
      const glyph = crop(x + dx, y + dy);
      const tail = hasNormalNineTail(glyph);
      const shape = readSkillDigitShape(measureSkillDigit(glyph), 9, 25);
      if (tail) tails++;
      if (shape === 8 && !tail) eights++;
      if (shape === 9 && tail) nines++;
    }
    hasEight ||= eights >= 2;
    hasNine ||= nines >= 2;
    hasNineTail ||= tails >= 2;
  }
  if (hasEight && !hasNineTail) return 8;
  if (hasNine && !hasEight) return 9;
  return null;
}

function hasWhiteDigitInk({data, width, height}: ImageData) {
  let white = 0, yellow = 0;
  for (let y = 8; y < height - 6; y++) for (let x = 8; x < width - 6; x++) {
    const i = (y * width + x) * 4;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const low = Math.min(r, g, b);
    if (low >= 148 && Math.max(r, g, b) - low <= 45) white++;
    if (r >= 149 && g >= 129 && r - b >= 55 && Math.abs(r - g) < 78) yellow++;
  }
  return white >= 70 && white >= 2 * yellow;
}

function hasWhiteEightLoops(glyph: ImageData) {
  return [135, 145].every(brightness => {
    const holes = skillDigitLoops(glyph, brightness, true).filter(hole => hole.area >= 25);
    const [upper, lower] = holes;
    return holes.length === 2 && upper.y <= .48 && lower.y >= .62 && lower.area >= .9 * upper.area;
  });
}

function hasWhiteEightAtTwoThresholds(glyph: ImageData) {
  if (!hasWhiteDigitInk(glyph)) return false;
  return [[135, 145], [115, 125]].some(thresholds => thresholds.every(brightness => {
    const holes = skillDigitLoops(glyph, brightness, true).filter(hole => hole.area >= 25);
    const [upper, lower] = holes;
    return holes.length === 2 && upper.y <= .46 && lower.y >= .60 && lower.y - upper.y >= .22 &&
      lower.area >= .9 * upper.area && upper.area >= .42 * lower.area;
  }));
}

function hasNormalSevenStrokes({data, width, height}: ImageData) {
  if (width !== 33 || height !== 39) return false;
  const inkShare = (left: number, right: number, top: number, bottom: number) => {
    let hits = 0;
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
      const i = 4 * (y * width + x), r = data[i], g = data[i + 1], b = data[i + 2];
      if (r >= 145 && g >= 122 && r - b >= 42) hits++;
    }
    return hits / ((right - left) * (bottom - top));
  };
  // Check the top bar, the diagonal from upper right to lower left, and the gaps beside it.
  return inkShare(14, 25, 9, 15) >= .70 && inkShare(22, 28, 16, 23) >= .60 &&
    inkShare(14, 20, 16, 23) <= .43 && inkShare(16, 23, 26, 32) >= .60 && inkShare(24, 28, 26, 32) <= .48;
}

export function suggestOutlinedRow(source: Outline, layout: SkillLayout, examples: OutlineExample[], check?: SkillDigitCheck) {
  const mode = layout === 'exchange' ? 'append' : layout;
  const whiteDigits = layout === 'normal' && check?.whiteDigits === true;
  const recheckNormal = layout === 'normal' && check?.recheck === true;
  const realignNormal = layout === 'normal' && check?.realignNormal === true;
  const outline = layout === 'exchange' ? { ...source, white: source.gold }
    : whiteDigits ? { ...source, gold: source.white } : source;
  const profile = profiles[mode], known = [...new Set(examples.map((r) => r.level))].sort((a, b) => a - b);
  type Result = { cost: number; levels: SkillLevel[]; distances: number[]; positions: number[]; y: number };
  let best: Result | null = null;
  if (known.length < 2) return Array<SkillLevel | null>(profile.slots).fill(null);
  const byLevel = new Map(known.map((level) => [level, examples.filter((row) => row.level === level).map(row => packPixels(row.pixels))]));
  const pieces = new Map<string, number>();
  const masks = new Map<string, Uint32Array>();
  function rankedDistance(level: SkillLevel, x: number, y: number) {
    const key = `${level}/${x}/${y}`;
    const cached = pieces.get(key);
    if (cached !== undefined) return cached;
    let best = 1;
    const center = level > 0 && level < 10 ? goldCenter
      : level === 10 && layout !== 'exchange' ? tenCenter
      : level === 0 && layout === 'append' ? dashCenter : undefined;
    const shape = level === 0 ? 'dash' : level === 10 ? 'ten' : 'digit';
    for (let shift = -1; shift <= 1; shift++) {
      const maskKey = `${shape}/${x + shift}/${y}`;
      let pixels = masks.get(maskKey);
      if (!pixels) {
        pixels = packedStrip(outline, x + shift, y, level);
        masks.set(maskKey, pixels);
      }
      for (const example of byLevel.get(level)!) {
        best = Math.min(best, outlineDistance(pixels, example, center) + .055 * Math.abs(shift));
      }
    }
    pieces.set(key, best);
    return best;
  }

  for (let dy = recheckNormal || realignNormal ? -5 : -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const y = profile.baseline + dy, memo = new Map<string, Result>();
    function solve(remaining: number, x: number): Result {
      if (!remaining) return { cost: 0, levels: [], distances: [], positions: [], y };
      const key = `${remaining}/${x}`, previous = memo.get(key);
      if (previous) return previous;
      let option: Result | null = null;
      for (const level of known) {
        const width = profile.pitch + (level === 10 ? profile.extra : 0);
        const dist = rankedDistance(level, x, y);
        const sep = remaining === 1 ? 0 : (1 - slash(outline, x - width + profile.pitch / 2, y)) * .20;
        const left = solve(remaining - 1, x - width), cost = left.cost + dist + sep;
        if (!option || cost < option.cost) option = {
          cost, levels: [...left.levels, level], distances: [...left.distances, dist], positions: [...left.positions, x], y,
        };
      }
      memo.set(key, option!);
      return option!;
    }
    const total = solve(profile.slots, outline.width - profile.rightInset + dx);
    total.cost += .015 * (Math.abs(dx) + Math.abs(dy));
    if (!best || total.cost < best.cost) best = total;
  }
  check?.locate?.(best!.positions, best!.y);
  const hasNormalSeparators = ({levels, positions, y}: Result) => positions.slice(1).every((x, i) =>
    slash(outline, x - profile.pitch / 2 - (levels[i + 1] === 10 ? profile.extra : 0), y) >= 3 / 7);
  const recoverNormalDigit = (slot: number) => {
    const {positions, distances, y} = best!;
    if (!check || distances[slot] > .53) return null;
    const x = positions[slot];
    const value = recheckNormalEightOrNine(check.crop, x, y);
    // The source shape must agree with a close stencil match at the row's alignment.
    return value !== null && byLevel.has(value) &&
      rankedDistance(value, x, y) <= Math.min(.53, distances[slot] + .035) ? value : null;
  };
  if (realignNormal) {
    const {levels, distances, y} = best!;
    const level = levels[0];
    const aligned = y < profile.baseline - 2 && hasNormalSeparators(best!);
    if (aligned && level > 1 && level < 10 && levels.every(value => value === level))
      return distances.map(distance => distance <= .47 ? level : null);
    if (aligned && check?.recoverNormalBlanks && distances.filter(distance => distance <= .47).length >= 2) {
      const recovered = levels.map((_, slot) => recoverNormalDigit(slot));
      // A shifted row without prior reads needs independent support in all three slots.
      if (recovered[0] !== null && recovered.every(value => value === recovered[0])) return recovered;
    }
    return levels.map(() => null);
  }
  const goldLevels = known.filter((level) => level > 0 && level < 10);
  if ((whiteDigits || (layout === 'normal' && check?.faintSeven)) && check) {
    const {levels, positions, distances, y} = best!;
    const separatorScore = (slot: number, dx: number, yy: number) => {
      const left = slot > 0 ? slash(outline, positions[slot] + dx - profile.pitch / 2, yy) : 0;
      const right = slot + 1 < levels.length ? slash(outline, positions[slot + 1] + dx - profile.pitch / 2 -
        (levels[slot + 1] === 10 ? profile.extra : 0), yy) : 0;
      return Math.max(left, right);
    };
    const firstPass = levels.map((level, i) => {
      if (check.faintSeven) {
        if (level !== 7 || distances[i] > .45) return null;
      } else if (level === 0 || level === 10 || distances[i] > .43) return null;
      const x = positions[i];
      if (separatorScore(i, 0, y) < 3 / 7) return null;
      if (check.faintSeven) {
        // A faint stroke may be portrait art. Require a clear lead for 7.
        return known.every(rival => rival === level || rankedDistance(rival, x, y) - distances[i] >= .14) ? level : null;
      }
      const glyph = check.crop(x, y);
      if (!hasWhiteDigitInk(glyph)) return null;
      const closeRival = goldLevels.some(rival => rival !== level && rankedDistance(rival, x, y) - distances[i] < .055);
      return !closeRival || (level === 8 && hasWhiteEightLoops(glyph)) ? level : null;
    });
    const target = whiteDigits ? 8 : 7;
    if ((!check.blankSlots && !check.reviewWhiteEightSlots) || !byLevel.has(target)) return firstPass;
    const offsets = whiteDigits ? whiteEightOffsets : faintSevenOffsets;
    const cutoff = whiteDigits ? .49 : .70;
    const rivalMargin = whiteDigits ? .065 : .12;
    const matchesShape = whiteDigits ? hasWhiteEightAtTwoThresholds : hasNormalSevenStrokes;
    return firstPass.map((value, slot) => {
      const reviewResolved = whiteDigits && check.reviewWhiteEightSlots?.[slot];
      const checkWhiteNine = whiteDigits && check.blankSlots?.[slot] && value === 9;
      if (!reviewResolved && !checkWhiteNine && (value !== null || !check.blankSlots?.[slot])) return value;
      // Changing a read digit needs evidence from more than one crop.
      const needed = reviewResolved || checkWhiteNine ? 2 : 1;
      let matches = 0;
      const found = offsets.some(([dx, dy]) => {
        const x = positions[slot] + dx, yy = y + dy;
        const distance = rankedDistance(target, x, yy);
        if (distance > cutoff) return false;
        const separator = separatorScore(slot, dx, yy);
        if (separator < (whiteDigits ? 3 : 1) / 7) return false;
        // An anchored seven may have a faint slash, but must then be the best template match.
        const margin = separator >= 3 / 7 ? rivalMargin : 0;
        if (goldLevels.some(rival => rival !== target && rankedDistance(rival, x, yy) < distance - margin) ||
            !matchesShape(check.crop(x, yy))) return false;
        return ++matches >= needed;
      });
      return found ? target : reviewResolved ? null : value;
    });
  }
  const goldCoverageComplete = goldLevels.length === LEVELS.length - 1;
  const dashOutline = layout === 'exchange'
    ? { ...source, white: Uint8Array.from(source.gold, (pixel, i) => pixel || source.white[i]) }
    : outline;
  const read = best!.levels.map((level, slot) => {
    const match = best!.distances[slot];
    const numeric = level > 0 && level < 10;
    if (layout === 'exchange' && numeric && !goldCoverageComplete) {
      // When some digits are missing, require a clean match and a clear lead over other single digits.
      const cutoff = goldLevels.length === 1 ? .12 : .24;
      const x = best!.positions[slot], y = best!.y;
      if (match > cutoff || goldLevels.some((rival) =>
        rival !== level && rankedDistance(rival, x, y) - match < .18)) return null;
      return level;
    }
    // With incomplete examples, a loose match can map an unseen numeral to the nearest known level.
    const requireCloseMatch = numeric && !goldCoverageComplete && (mode === 'normal' || level > 1);
    if (match <= (requireCloseMatch ? .31 : .47)) return level;
    // A clear stem and the enclosed zero can survive light portrait art around a white Lv.10.
    if (layout !== 'exchange' && level === 10 && match <= .62 &&
        visibleTen(outline, best!.positions[slot], best!.y)) return 10;
    if (level === 0) {
      const x = best!.positions[slot], y = best!.y;
      if (match <= .72 && visibleDash(dashOutline, x, y)) return 0;
      if (layout === 'normal' && match <= .8 && byLevel.has(10) && rankedDistance(10, x, y) - match >= .08 &&
          visibleDash(dashOutline, x, y)) return 0;
      if (layout === 'append' && match <= .82 && visibleDash(outline, x, y, true)) return 0;
      if (layout === 'exchange' && match <= .82 && visibleDash(outline, x, y, true)) return 0;
    }
    return null;
  });
  const missing = read.indexOf(null);
  const recoverNormal = layout === 'normal' && check?.recoverNormalBlanks &&
    missing >= 0 && missing === read.lastIndexOf(null) && hasNormalSeparators(best!);
  if (layout === 'append' && missing >= 0 && missing === read.lastIndexOf(null)) {
    const {levels, distances, positions, y} = best!;
    const level = levels[missing], match = distances[missing], x = positions[missing];
    // Nearby slots establish the baseline. Check the missing glyph itself before retaining a match.
    if (read.every(value => value === null || value === level)) {
      if (level === 0 && (match <= .86 && isolatedAppendDash(outline, x, y) ||
          match <= .72 && pairedAppendDash(outline, x, y))) read[missing] = 0;
      if (level === 1 && match <= .53 && visibleAppendOne(outline, x, y) &&
          goldLevels.every(rival => rival === 1 || rankedDistance(rival, x, y) >= match + .09)) read[missing] = 1;
    }
  }
  if (!check) return read;
  const contenders = [...goldLevels];
  const addFallback = (level: SkillLevel) => {
    if (byLevel.has(level)) return;
    const fallback = check.fallbackExamples?.filter(example => example.level === level);
    if (!fallback?.length) return;
    byLevel.set(level, fallback.map(example => packPixels(example.pixels)));
    contenders.push(level);
  };
  for (const level of [6, 8, 9] as const) addFallback(level);
  for (const [slot, level] of read.entries()) {
    const {positions, y, levels, distances} = best!;
    const x = positions[slot];
    if (layout === 'normal' && check.resolveCloseSix && level === 5 && [0, -.75, .75].every(dx =>
      readSkillDigitShape(measureSkillDigit(check.crop(x + dx, y)), 6, 25) === 6)) {
      read[slot] = 6;
      continue;
    }
    const likely = level ?? levels[slot];
    const checkNormal = recheckNormal && distances[slot] <= .53 &&
      (likely === 5 || likely === 6 || likely === 8 || likely === 9);
    const measurements = checkNormal ? measureSkillDigit(check.crop(x, y)) : undefined;
    if (measurements) {
      const shape = readSkillDigitShape(measurements, likely === 5 ? 6 : likely, 25);
      if (shape !== undefined && (shape === likely || (likely === 5 || likely === 9) && (shape === 6 || shape === 8) ||
          likely === 6 && shape === 8 && byLevel.has(8) && rankedDistance(8, x, y) <= distances[slot] + .075)) {
        read[slot] = shape;
        continue;
      }
      // A 5 or 9 should not have an enclosed lower region of this size.
      if ((level === 5 || level === 9) && measurements.slice(0, 2).every(holes =>
          holes.some(hole => hole.area >= 25 && hole.y >= .59))) {
        read[slot] = null;
        check.uncertain(slot, [level, 6, 8]);
        continue;
      }
    }
    if (level !== 6 && level !== 8 && level !== 9) continue;
    const first = rankedDistance(level, x, y);
    const rival = contenders.filter(other => other !== level)
      .sort((a, b) => rankedDistance(a, x, y) - rankedDistance(b, x, y))[0];
    if (rival === undefined || (level === 8 ? rival !== 6 && rival !== 9 : rival !== 8) ||
        rankedDistance(rival, x, y) - first > .035) continue;

    // Read the glyph directly from the source image without resizing the whole card again.
    const candidates = [level, rival];
    const sourceLoops = measurements ?? measureSkillDigit(check.crop(x, y));
    const shape = readSkillDigitShape(sourceLoops, level);
    if (shape !== undefined && candidates.includes(shape)) read[slot] = shape;
    else if ((recheckNormal || (layout === 'normal' && check.resolveCloseSix)) && level === 8 && rival === 6 &&
        readSkillDigitShape(sourceLoops, 6, 25) === 6 && [-.75, .75].some(dx => {
          const shifted = x + dx;
          return rankedDistance(6, shifted, y) + .055 <= rankedDistance(8, shifted, y) &&
            readSkillDigitShape(measureSkillDigit(check.crop(shifted, y)), 6, 25) === 6;
        })) {
      read[slot] = 6;
    } else {
      read[slot] = null;
      check.uncertain(slot, candidates);
    }
  }
  if (layout === 'append' && read.includes(8)) {
    addFallback(5);
    const fiveRivals = contenders.filter(other => other !== 5);
    const {positions, y} = best!;
    for (const [slot, level] of read.entries()) {
      if (level !== 8) continue;
      const x = positions[slot];
      const distance = rankedDistance(8, x, y);
      const sixDistance = byLevel.has(6) ? rankedDistance(6, x, y) : Infinity;
      const margin = sixDistance - distance;
      const closeFive = byLevel.has(5) && rankedDistance(5, x, y) <= distance + .035 && [-.75, .75].some(dx => {
        const shifted = x + dx, five = rankedDistance(5, shifted, y);
        return five <= .47 && five + .07 <= rankedDistance(8, shifted, y);
      });
      // Whole-row alignment can put the top bar of a five too low in its mask.
      let shiftedFive = false, distinctFive = false;
      if (byLevel.has(5)) for (const dy of [-2, -1, 1, 2]) {
        const yy = y + dy, five = rankedDistance(5, x, yy);
        if (five > .47) continue;
        const lead = Math.min(...fiveRivals.map(other => rankedDistance(other, x, yy))) - five;
        shiftedFive ||= lead >= .06;
        // When nine is still near, require both the characteristic strokes
        // and a clear lead over the original reading, eight.
        if (five <= .36 && (lead >= .06 || lead > 0 && rankedDistance(8, x, yy) >= five + .08) &&
            hasAppendFiveStrokes(strip(outline, x, yy, 5))) {
          distinctFive = true;
          break;
        }
      }
      const checkFive = closeFive || shiftedFive || distinctFive;
      const checkSix = margin <= .20;
      const sixWithOpenHook = byLevel.has(6) && [0, -1, 1].some(dy =>
        rankedDistance(6, x, y + dy) <= .47 && hasAppendSixStrokes(strip(outline, x, y + dy, 6)));
      if (!checkFive && !checkSix && !sixWithOpenHook) continue;

      const crops = [0, -.75, .75].map(dx => measureSkillDigit(check.crop(x + dx, y)));
      if (checkFive && crops.every(measurements => measurements.every(holes => !holes.length))) {
        if (distinctFive) {
          read[slot] = 5;
          check.confirmAppendDigit?.(slot);
        } else {
          read[slot] = null;
          check.uncertain(slot, [8, 5]);
        }
        continue;
      }
      const lowerLoopVotes = crops.filter(loops => loops.every(hasOnlyLowerSkillLoop)).length;
      if (sixWithOpenHook && lowerLoopVotes === crops.length && stableAppendBowl(crops)) {
        read[slot] = 6;
        check.confirmAppendDigit?.(slot);
        continue;
      }
      if (!checkSix) {
        if (sixWithOpenHook && lowerLoopVotes >= 2) {
          read[slot] = null;
          check.uncertain(slot, [8, 6]);
        }
        continue;
      }
      // Compression can erase a loop at the strongest threshold. Require both
      // other thresholds to agree in all crops before accepting a faint six.
      const faintSix = margin <= .11 && crops.every(([soft, medium, strong]) =>
        hasOnlyLowerSkillLoop(soft) && hasOnlyLowerSkillLoop(medium) && strong.length === 0);
      // Resampling can close the top of a six. A small second loop warrants review.
      const possibleClosedSix = margin <= .11 && crops.filter(([soft, medium]) =>
        hasSmallUpperSkillLoop(soft) && hasSmallUpperSkillLoop(medium)).length >= 2;
      const stableLowerLoop = margin <= .11 && lowerLoopVotes === crops.length;
      if (stableLowerLoop || faintSix) {
        read[slot] = 6;
        check.confirmAppendDigit?.(slot);
      }
      else if (lowerLoopVotes >= 2 || possibleClosedSix) {
        read[slot] = null;
        check.uncertain(slot, [8, 6]);
      }
    }
  }
  if (recheckNormal || layout === 'normal' && check.guardSmallDigits) {
    const {positions, y} = best!;
    for (const [slot, value] of read.entries()) {
      if (value === null || !byLevel.has(value)) continue;
      const x = positions[slot];
      const distance = rankedDistance(value, x, y);
      const rivals = (closeNormalLevels[value] ?? []).filter(digit =>
        byLevel.has(digit) && rankedDistance(digit, x, y) - distance <= .075);
      if (!rivals.length) continue;
      // A 9 can appear to have two loops where the lower tail meets artwork.
      // Retain it when the source shows the tail in nearby crops.
      if (!recheckNormal && value === 9 && rivals.includes(8) &&
          [0, -.75, .75].filter(dx => hasNormalNineTail(check.crop(x + dx, y))).length >= 2) continue;

      const shapes = normalRecheckOffsets.map(([dx, dy]) => {
        // Recenter the measurements after moving the crop, which spans 13 card pixels vertically.
        const measurements = measureSkillDigit(check.crop(x + dx, y + dy))
          .map(holes => holes.map(hole => ({...hole, y: hole.y + dy / 13})));
        return readSkillDigitShape(measurements, 6, 25);
      });
      const agreement = shapes.filter(shape => shape === value).length;
      const contradiction = rivals.some(rival => {
        const votes = shapes.filter(shape => shape === rival).length;
        return votes >= 2 && votes > agreement;
      });
      const missingLoop = shapes.every(shape => shape === undefined) &&
        (value === 6 && rivals.includes(8) || value === 8 && rivals.includes(6));
      if (contradiction || recheckNormal && missingLoop) {
        read[slot] = null;
        check.uncertain(slot, [value, ...rivals]);
      }
    }
  }
  if (recoverNormal && read.every((level, slot) => slot === missing || level === best!.levels[slot]))
    read[missing] = recoverNormalDigit(missing);
  if (check.traceAppend && mode === 'append') {
    const {positions, y, levels} = best!;
    const digits = [...new Set([...known, ...contenders])];
    check.traceAppend(positions.map((x, slot) => ({
      x, y, initial: levels[slot], value: read[slot], mask: strip(outline, x, y, 8).pixels.join(''),
      candidates: digits.map(level => ({level, distance: rankedDistance(level, x, y)}))
        .sort((a, b) => a.distance - b.distance),
      probes: [0, -.75, .75].map(dx => ({dx, loops: measureSkillDigit(check.crop(x + dx, y))})),
    })));
  }
  return read;
}

const MAX_SAMPLES = 24;
export type OutlinePack = { algorithm: 'outlined-skill-row-v1'; mode: Mode; examples: OutlineExample[] };

export function emptyOutlinePack(mode: Mode): OutlinePack {
  return { algorithm: 'outlined-skill-row-v1', mode, examples: [] };
}

export function validateOutlinePack(input: unknown, mode: Mode): OutlinePack {
  const pack = input as OutlinePack;
  if (!pack || pack.algorithm !== 'outlined-skill-row-v1' || pack.mode !== mode ||
      !Array.isArray(pack.examples) || pack.examples.length > 11 * MAX_SAMPLES) {
    throw new Error('右寄せ表示用のテンプレート形式・画面種別を確認してください');
  }
  const perLevel = new Map<number, number>();
  const examples = pack.examples.map((example) => {
    if (!example || !Number.isInteger(example.level) || example.level < 0 || example.level > 10 ||
        !Array.isArray(example.pixels) || example.pixels.length !== (example.level === 10 ? 260 : 143) ||
        !example.pixels.every((value) => value === 0 || value === 1)) {
      throw new Error('右寄せ表示のテンプレートが不正です');
    }
    const count = (perLevel.get(example.level) ?? 0) + 1;
    if (count > MAX_SAMPLES) throw new Error('レベルごとのテンプレート上限を超えています');
    perLevel.set(example.level, count);
    return { level: example.level, pixels: [...example.pixels] };
  });
  return { ...emptyOutlinePack(mode), examples };
}

export function addOutlineExamples(pack: OutlinePack, additions: OutlineExample[]): OutlinePack {
  const byLevel = new Map<SkillLevel, OutlineExample[]>();
  const latestLabels = new Map(additions.map(example => [example.pixels.join(''), example.level]));
  for (const example of [...pack.examples, ...additions]) {
    const latest = latestLabels.get(example.pixels.join(''));
    if (latest !== undefined && latest !== example.level) continue;
    const group = byLevel.get(example.level) ?? [];
    if (!group.some((entry) => distance(entry.pixels, example.pixels) < .06)) group.push(example);
    byLevel.set(example.level, group.slice(-MAX_SAMPLES));
  }
  return validateOutlinePack({ ...pack, examples: [...byLevel.values()].flat() }, pack.mode);
}

type CoinExample = { char: string; pixels: number[] };
export type OutlineCoinPack = { algorithm: 'outlined-coin-v1'; examples: CoinExample[] };
export const emptyOutlineCoins = (): OutlineCoinPack => ({ algorithm: 'outlined-coin-v1', examples: [] });

export function validateOutlineCoins(input: unknown): OutlineCoinPack {
  const pack = input as OutlineCoinPack;
  if (!pack || pack.algorithm !== 'outlined-coin-v1' || !Array.isArray(pack.examples) || pack.examples.length > 11 * MAX_SAMPLES) {
    throw new Error('右寄せコイン用テンプレートの形式を確認してください');
  }
  const examples = pack.examples.map((example) => {
    if (!example || typeof example.char !== 'string' || !/^[0-9,]$/.test(example.char) ||
        !Array.isArray(example.pixels) || example.pixels.length !== 168 ||
        !example.pixels.every((value) => value === 0 || value === 1)) {
      throw new Error('右寄せコイン用の文字テンプレートが不正です');
    }
    return { char: example.char, pixels: [...example.pixels] };
  });
  return { ...emptyOutlineCoins(), examples };
}

export function addOutlinedCoins(pack: OutlineCoinPack, additions: CoinExample[]) {
  const groups = new Map<string, CoinExample[]>();
  for (const example of [...pack.examples, ...additions]) {
    const group = groups.get(example.char) ?? [];
    if (!group.some((other) => distance(other.pixels, example.pixels) < .07)) group.push(example);
    groups.set(example.char, group.slice(-MAX_SAMPLES));
  }
  return validateOutlineCoins({ ...pack, examples: [...groups.values()].flat() });
}

function coinStrip(outline: Outline, x: number, y: number) {
  return Array.from({ length: 168 }, (_, i) => point(outline, outline.white, x - 5 + i % 12, y - 6 + Math.floor(i / 12)));
}

function coinAnchor(outline: Outline) {
  return outline.width - 16;
}

function coinAdvance(char: string) {
  return char === ',' ? 5 : 10.5;
}

export function trainOutlinedCoins(outline: Outline, text: string): CoinExample[] {
  if (!/^(?:0|[1-9]\d{0,2}(?:,\d{3})*)$/.test(text) || text.length > 6) return [];
  const examples: CoinExample[] = [];
  let x = coinAnchor(outline);
  for (const char of [...text].reverse()) {
    const pixels = coinStrip(outline, x, 109);
    const ink = pixels.reduce((sum, value) => sum + value, 0);
    if (ink >= 8 && ink <= 122) examples.push({ char, pixels });
    x -= coinAdvance(char);
  }
  return examples;
}

function coinDistance(a: number[], b: number[]) {
  let union = 0, difference = 0;
  for (let i = 0; i < a.length; i++) {
    const x = i % 12, y = Math.floor(i / 12);
    // The outer edge can contain strokes from adjacent digits or portrait lettering.
    const weight = x >= 2 && x <= 9 && y >= 2 && y <= 11 ? 1 : .2;
    union += Number(!!(a[i] || b[i])) * weight;
    difference += Number(a[i] !== b[i]) * weight;
  }
  return union ? difference / union : 1;
}

export function suggestOutlinedCoins(outline: Outline, pack: OutlineCoinPack, leftEdge = 59) {
  const known = [...new Set(pack.examples.map((sample) => sample.char))];
  if ([...'0123456789'].some((digit) => !known.includes(digit))) return null;
  const byChar = new Map(known.map((char) => [char, pack.examples.filter((example) => example.char === char)]));
  const candidates = new Map<string, number>();
  const samples = new Map<number, number[]>();
  function scoresAt(x: number, y: number) {
    const key = Math.round(x) + y * outline.width;
    const cached = samples.get(key);
    if (cached) return cached;
    const pixels = coinStrip(outline, x, y);
    const scores = known.map((char) => {
      let best = 1;
      for (const example of byChar.get(char)!) best = Math.min(best, coinDistance(pixels, example.pixels));
      return best;
    });
    samples.set(key, scores);
    return scores;
  }

  function rankCoins(x: number, y: number, allowComma: boolean) {
    const scores = known.map(() => 1);
    for (let shift = -2; shift <= 2; shift++) for (let shiftY = -1; shiftY <= 1; shiftY++) {
      const penalty = .045 * (Math.abs(shift) + Math.abs(shiftY));
      const measured = scoresAt(x + shift, y + shiftY);
      for (let i = 0; i < scores.length; i++) scores[i] = Math.min(scores[i], measured[i] + penalty);
    }
    return known.map((char, i) => ({ char, best: scores[i] }))
      .filter(({ char }) => allowComma || char !== ',')
      .sort((a, b) => a.best - b.best);
  }

  for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
    let text = '', cost = 0, x = coinAnchor(outline) + dx;
    while (x >= leftEdge) {
      const [best, second] = rankCoins(x, 109 + dy, text !== '');
      if (best.best > .52) {
        // Ink in the unrecognized position can be a leading digit, so do not return a suffix.
        let ink = 0;
        for (let yy = -4; yy <= 4; yy++) for (let xx = -4; xx < 4; xx++) {
          ink += point(outline, outline.white, x + xx, 109 + dy + yy);
        }
        if (ink > 20) text = '';
        break;
      }
      if (second.best - best.best < .035) { text = ''; break; }
      text = best.char + text;
      cost += best.best;
      x -= coinAdvance(best.char);
    }
    // A lone rightmost match can be a suffix of a value with unreadable leading digits.
    if (text.length < 2 || !/^[1-9]\d{0,2}(?:,\d{3})*$/.test(text)) continue;
    const quality = cost / text.length + .03 * (Math.abs(dx) + Math.abs(dy));
    if (quality > .425) continue;
    const score = quality - .07 * text.length;
    candidates.set(text, Math.min(candidates.get(text) ?? Infinity, score));
  }
  const [best, second] = [...candidates].sort((a, b) => a[1] - b[1]);
  const margin = best && second && best[0].length > second[0].length && best[0].endsWith(second[0]) ? .035 : .055;
  if (!best || (second && second[1] - best[1] < margin)) return null;

  // Recheck the original line independently of the trim and the greedy stop.
  // The sparse comma can be skipped entirely, especially without a template.
  // An ink count alone also rejects portraits, so require a digit-shaped match
  // within the normal search window (anchor ±2 and per-glyph ±2/±1).
  const hasDigit = (x: number, extra: number) => {
    for (let dx = -2; dx <= extra; dx++) for (let dy = -3; dy <= 3; dy++) {
      const scores = scoresAt(x + dx, 109 + dy);
      // Slightly stricter than the .425 mean for a whole number: this is one
      // glyph in isolation, without support from its neighbours.
      if (scores.some((score, i) => known[i] !== ',' && score <= .40)) return true;
    }
    return false;
  };
  const anchor = coinAnchor(outline);
  const hundreds = anchor - 2 * coinAdvance('0');
  const thousands = hundreds - coinAdvance('0') - coinAdvance(',');
  const digits = best[0].replace(',', '').length;
  if (digits === 2 && hasDigit(hundreds, 2)) return null;
  if (digits <= 3 && hasDigit(thousands, 4)) return null;
  // The supported strip ends after five digits. Still check for a sixth digit
  // beyond the left edge so a longer balance cannot look like a five-digit one.
  if (digits >= 4 && hasDigit(thousands - (digits - 3) * coinAdvance('0'), 4)) return null;
  return best[0];
}
