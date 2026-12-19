import assert from 'node:assert/strict';
import test from 'node:test';
import {appendAngularTemplates, appendDigitTemplates} from '../dist/append-digit-templates.js';
import {emptyLearning, suggestReading} from '../dist/workflow-images.js';
import {
  addOutlineExamples, emptyOutlinePack, hasNormalNineTail, readsMaxedAppendRow, recheckNormalEightOrNine, trainOutlinedRow, suggestOutlinedRow,
  validateOutlinePack, outlinedPixels, emptyOutlineCoins, suggestOutlinedCoins, validateOutlineCoins, addOutlinedCoins, trainOutlinedCoins,
} from '../dist/outlined-numbers.js';

const width = 116, height = 128;

function mask(levels, dx = 0, dy = 0, mode = 'normal') {
  const append = mode === 'append';
  const width = append ? 122 : 116, height = append ? 134 : 128;
  const pitch = append ? 18.5 : 17.5;
  const white = new Uint8Array(width * height), gold = new Uint8Array(width * height);
  const mark = (channel, x, y) => { channel[Math.round(y) * width + Math.round(x)] = 1; };
  let x = width - 12 + dx;
  const y = (append ? 91 : 87.5) + dy;
  for (let i = levels.length - 1; i >= 0; i--) {
    const level = levels[i], advance = pitch + (level === 10 ? 9 : 0);
    for (let yy = -4; yy <= 4; yy++) for (let xx = -14; xx <= 4; xx++) {
      if (level === 0 && Math.abs(yy) < 2 && Math.abs(xx) < 4) mark(white, x + xx, y + yy);
      if (level === 7 && (yy <= -3 && Math.abs(xx) <= 4 || Math.abs(xx + yy / 2) <= 1))
        mark(gold, x + xx, y + yy);
      if (level === 8 && Math.abs(xx) < 5 && (Math.abs(xx) >= 3 || yy === -4 || yy === 0 || yy === 4))
        mark(gold, x + xx, y + yy);
      if (level === 9 && Math.abs(xx) < 5 && (yy < -2 || yy > 2 || xx > 2)) mark(gold, x + xx, y + yy);
      if (level === 10 && ((xx >= -12 && xx <= -10) || (Math.abs(xx) < 5 && (Math.abs(xx) > 2 || Math.abs(yy) > 2)))) {
        mark(white, x + xx, y + yy);
      }
    }
    if (i > 0) for (let yy = -3; yy <= 3; yy++) mark(white, x - advance + pitch / 2 - yy * .53, y + yy);
    x -= advance;
  }
  return { width, height, white, gold };
}

test('right-aligned mixed-width slots can be learned and matched despite small shifts', () => {
  const levels = [9, 10, 0];
  const samples = trainOutlinedRow(mask(levels), 'normal', levels);
  assert.equal(samples.length, 3);
  const pack = addOutlineExamples(emptyOutlinePack('normal'), samples);
  assert.deepEqual(suggestOutlinedRow(mask(levels, 1, -1), 'normal', pack.examples), levels);
  assert.deepEqual(suggestOutlinedRow(mask([]), 'normal', pack.examples), [null, null, null]);
  assert.throws(() => validateOutlinePack(pack, 'append'), /画面種別/);
});

test('strict append recovery requires slashes between the tens independently of the zero walls', () => {
  const tens = appendAngularTemplates.filter(example => example.level === 10);
  const width = 122, height = 134, baseline = 91, pitch = 21;
  const outline = {width,height,white:new Uint8Array(width * height),gold:new Uint8Array(width * height)};
  const centers = Array.from({length:5}, (_, slot) => 110 - (4 - slot) * pitch);
  const mark = (x, y) => { outline.white[y * width + Math.round(x)] = 1; };
  for (const x of centers) for (const [i, pixel] of tens[0].pixels.entries()) {
    if (pixel) mark(x - 14 + i % 20, baseline - 6 + Math.floor(i / 20));
  }
  assert.equal(readsMaxedAppendRow(outline, tens, true), false);
  for (const [i, center] of centers.slice(1).entries()) {
    for (let dy = -3; dy <= 3; dy++) mark(center - pitch / 2 - 4 - dy * .53, baseline + dy);
    assert.equal(readsMaxedAppendRow(outline, tens, true), i === 3);
  }
});

test('normal skill alignment can recheck a high row with matching digits and separators', () => {
  const repeated = [9, 9, 9];
  const mixed = [9, 10, 9];
  const examples = [...trainOutlinedRow(mask(repeated), 'normal', repeated),
    ...trainOutlinedRow(mask(mixed), 'normal', mixed)];
  const check = {realignNormal:true, crop:() => assert.fail('Alignment uses the outlined row'), uncertain:() => {}};
  assert.deepEqual(suggestOutlinedRow(mask(repeated, 0, -4), 'normal', examples, check), repeated);
  assert.deepEqual(suggestOutlinedRow(mask(mixed, 0, -4), 'normal', examples, check), [null, null, null]);
  assert.deepEqual(suggestOutlinedRow(mask(repeated), 'normal', examples, check), [null, null, null]);
});

function goldLoops(upper, lower, {smallUpper = false, ink = [241, 217, 91, 255]} = {}) {
  const width = 33, height = 39;
  const data = new Uint8ClampedArray(width * height * 4);
  for (const [present, y] of [[upper, 9], [lower, 22]]) {
    if (!present) continue;
    const loopWidth = y === 9 && smallUpper ? 6 : 11;
    for (let dy = 0; dy < 10; dy++) for (let dx = 0; dx < loopWidth; dx++) {
      if (dy === 0 || dy === 9 || dx === 0 || dx === loopWidth - 1) {
        const start = ((y + dy) * width + 11 + dx) * 4;
        data.set(ink, start);
      }
    }
  }
  return {width, height, data};
}

test('a normal middle nine is confirmed only when nearby source crops agree', () => {
  const eight = goldLoops(true, true);
  const nine = goldLoops(true, false);
  const blank = goldLoops(false, false);
  for (let y = 24; y < 32; y++) for (let x = 22; x < 26; x++)
    nine.data.set([245, 220, 98, 255], (y * nine.width + x) * 4);

  assert.equal(recheckNormalEightOrNine((_x, y) => y === 84 ? eight : blank, 85, 87), 8);
  assert.equal(recheckNormalEightOrNine(() => nine, 85, 87), 9);
  assert.equal(recheckNormalEightOrNine((_x, y) => y === 87 ? nine : eight, 85, 87), null);
  assert.equal(recheckNormalEightOrNine(() => blank, 85, 87), null);
});

test('normal skill recovery requires two separators and source evidence for a weak eight or nine', () => {
  const examples = [7, 8, 9, 10].flatMap(level => {
    const levels = [level, level, level];
    return trainOutlinedRow(mask(levels), 'normal', levels);
  });
  const eight = goldLoops(true, true);
  const nine = goldLoops(true, false);
  for (let y = 24; y < 32; y++) for (let x = 22; x < 26; x++)
    nine.data.set([245, 220, 98, 255], (y * nine.width + x) * 4);

  // Simulate a noisy normalized middle digit, with a clear crop in the original image.
  const noise = [[84,88],[84,89],[83,83],[82,83],[89,84],[91,82],[83,84],[91,88],
    [86,82],[84,91],[91,87],[86,87],[91,90],[84,93],[92,83],[85,85],[87,84],[82,93],
    [85,87],[87,92],[83,92],[89,92],[88,90]];
  for (const [level, glyph, rival] of [[8, eight, nine], [9, nine, eight]]) {
    const levels = [level, level, level];
    const outline = mask(levels);
    for (const [x, y] of noise) outline.gold[y * outline.width + x] ^= 1;
    const options = {crop:() => glyph, uncertain:() => {}};
    const blank = [level, null, level];

    assert.deepEqual(suggestOutlinedRow(outline, 'normal', examples, options), blank);
    assert.deepEqual(suggestOutlinedRow(outline, 'normal', examples, {...options, recoverNormalBlanks:true}), levels);
    assert.deepEqual(suggestOutlinedRow(outline, 'normal', examples, {
      ...options, recoverNormalBlanks:true, crop:() => rival,
    }), blank);
    assert.notDeepEqual(suggestOutlinedRow({...outline, white:new Uint8Array(outline.white.length)}, 'normal',
      examples, {...options, recoverNormalBlanks:true}), levels);
  }
});

test('a displaced normal row with a competing middle stencil needs source evidence for every slot', () => {
  const levels = [8, 8, 8];
  const outline = mask(levels, 0, -4);
  const lookalike = mask(levels);
  lookalike.gold[82 * width + 82] ^= 1;
  outline.gold[78 * width + 82] ^= 1;
  const examples = [...trainOutlinedRow(mask(levels), 'normal', levels),
    ...trainOutlinedRow(mask([9, 9, 9]), 'normal', [9, 9, 9]),
    trainOutlinedRow(lookalike, 'normal', [8, 6, 8])[1]];
  const eight = goldLoops(true, true);
  const blank = goldLoops(false, false);
  const options = {crop:() => eight, uncertain:() => {}, realignNormal:true};
  assert.deepEqual(suggestOutlinedRow(outline, 'normal', examples, options), [null, null, null]);
  assert.deepEqual(suggestOutlinedRow(outline, 'normal', examples, {...options, recoverNormalBlanks:true}), levels);
  assert.deepEqual(suggestOutlinedRow(outline, 'normal', examples, {
    ...options, recoverNormalBlanks:true, crop:x => x > 83 && x < 90 ? blank : eight,
  }), [null, null, null]);
});

test('original normal skill glyphs can correct confident 5 and 9 lookalikes', () => {
  const query = mask([9, 9, 9]);
  const learned = trainOutlinedRow(query, 'normal', [9, 9, 9]);
  const ten = trainOutlinedRow(mask([10, 10, 10]), 'normal', [10, 10, 10])[0];
  const read = (label, crop, recheck = true, resolveCloseSix = false) => suggestOutlinedRow(query, 'normal',
    [ten, ...learned.map(example => ({...example, level:label}))],
    {recheck, resolveCloseSix, crop:() => crop, uncertain:() => assert.fail('The glyph has a clear shape')});

  assert.deepEqual(read(5, goldLoops(false, false)), [5, 5, 5]);
  assert.deepEqual(read(5, goldLoops(false, true)), [6, 6, 6]);
  assert.deepEqual(read(9, goldLoops(true, false)), [9, 9, 9]);
  assert.deepEqual(read(9, goldLoops(true, true)), [8, 8, 8]);
  assert.deepEqual(read(5, goldLoops(false, true), false), [5, 5, 5]);
  assert.deepEqual(read(5, goldLoops(false, true), false, true), [6, 6, 6]);
  assert.deepEqual(read(5, goldLoops(false, false), false, true), [5, 5, 5]);
});

test('append checks a resolved eight for a lower loop and withholds conflicting values', () => {
  const layout = 'append';
  const labels = [0, 0, 0, 8, 0];
  const source = mask([0, 0, 0, 9, 0], 0, 0, layout);
  const samples = trainOutlinedRow(source, layout, labels);
  const eight = samples.find(sample => sample.level === 8);
  let removed = 0;
  const six = eight.pixels.map((pixel, i) =>
    pixel && i % 11 >= 2 && i % 11 <= 8 && i >= 22 && i < 121 && removed++ < 3 ? 0 : pixel);
  const examples = [...samples, {level:6, pixels:six}];
  const lowerLoop = goldLoops(false, true), twoLoops = goldLoops(true, true);
  const uncertain = [];

  assert.deepEqual(suggestOutlinedRow(source, layout, examples), labels);
  const check = {
    crop:() => lowerLoop,
    uncertain:(slot, candidates) => uncertain.push([slot, candidates]),
  };
  assert.deepEqual(suggestOutlinedRow(source, layout, examples, check), [0, 0, 0, 6, 0]);
  const faintLowerLoop = goldLoops(false, true, {ink:[180, 160, 127, 255]});
  assert.deepEqual(suggestOutlinedRow(source, layout, examples, {...check, crop:() => faintLowerLoop}), [0, 0, 0, 6, 0]);
  assert.deepEqual(suggestOutlinedRow(source, layout, examples, {...check, crop:() => twoLoops}), labels);
  assert.deepEqual(uncertain, []);

  const crops = [lowerLoop, lowerLoop, twoLoops];
  assert.deepEqual(suggestOutlinedRow(source, layout, examples, {...check, crop:() => crops.shift()}), [0, 0, 0, null, 0]);
  assert.deepEqual(uncertain, [[3, [8, 6]]]);

  const smallUpperLoop = goldLoops(true, true, {smallUpper:true});
  uncertain.length = 0;
  assert.deepEqual(suggestOutlinedRow(source, layout, examples, {...check, crop:() => smallUpperLoop}), [0, 0, 0, null, 0]);
  assert.deepEqual(uncertain, [[3, [8, 6]]]);

  removed = 0;
  const moreDistantSix = eight.pixels.map((pixel, i) =>
    pixel && i % 11 >= 2 && i % 11 <= 8 && i >= 22 && i < 121 && removed++ < 5 ? 0 : pixel);
  const distantExamples = [...samples, {level:6, pixels:moreDistantSix}];
  uncertain.length = 0;
  assert.deepEqual(suggestOutlinedRow(source, layout, distantExamples, check), [0, 0, 0, null, 0]);
  assert.deepEqual(uncertain, [[3, [8, 6]]]);
  assert.deepEqual(suggestOutlinedRow(source, layout, distantExamples, {...check, crop:() => twoLoops}), labels);
});

const decodeAppendMask = rows => rows.flatMap(row => Array.from({length:11}, (_, x) => row >> x & 1));

function appendRowFromMasks(digits, {right = 110, baseline = 91, anchored = 4, neighborOffset = 0} = {}) {
  const width = 122, height = 134;
  const outline = {width, height, white:new Uint8Array(width * height), gold:new Uint8Array(width * height)};
  const mark = (plane, x, y) => { plane[Math.round(y) * width + Math.round(x)] = 1; };
  for (const [slot, pixels] of digits.entries()) {
    const x = right - (4 - slot) * 18.5;
    const y = baseline + (slot < anchored ? neighborOffset : 0);
    for (const [i, pixel] of pixels.entries()) {
      if (pixel) mark(outline.gold, x - 5 + i % 11, y - 6 + Math.floor(i / 11));
    }
    if (slot > 0) for (let dy = -3; dy <= 3; dy++)
      mark(outline.white, x - 9.25 - dy * .53, baseline + neighborOffset + dy);
  }
  return outline;
}

test('append checks a five one pixel lower even when the six is distant or absent', () => {
  const [five, six, nine] = [5, 6, 9].map(level => appendDigitTemplates.find(example => example.level === level));
  const eight = {level:8, pixels:[...Array(11).fill(0), ...five.pixels.slice(0, -11)]};
  const row = (neighborOffset = 0) =>
    appendRowFromMasks([nine.pixels, nine.pixels, nine.pixels, nine.pixels, eight.pixels], {neighborOffset});
  const openFive = goldLoops(false, false);
  for (const [i, pixel] of eight.pixels.entries()) {
    if (!pixel) continue;
    const x = (i % 11) * 3, y = Math.floor(i / 11) * 3;
    for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++)
      openFive.data.set([241, 217, 91, 255], ((y + dy) * openFive.width + x + dx) * 4);
  }
  assert.deepEqual(suggestOutlinedRow(row(1), 'append', [five, six, eight, nine]), [9, 9, 9, 9, 5]);

  for (const examples of [[five, six, eight, nine], [five, eight, nine]]) {
    const uncertain = [];
    const check = {crop:() => openFive, uncertain:(slot, levels) => uncertain.push([slot, levels])};
    assert.deepEqual(suggestOutlinedRow(row(), 'append', examples), [9, 9, 9, 9, 8]);
    assert.deepEqual(suggestOutlinedRow(row(), 'append', examples, check), [9, 9, 9, 9, 5]);
    const interrupted = row();
    interrupted.gold[88 * interrupted.width + 113] = 1;
    assert.deepEqual(suggestOutlinedRow(interrupted, 'append', examples, check), [9, 9, 9, 9, null]);
    assert.deepEqual(uncertain, [[4, [8, 5]]]);
    assert.deepEqual(suggestOutlinedRow(row(), 'append', examples, {...check, crop:() => goldLoops(true, true)}),
      [9, 9, 9, 9, 8]);
  }
});

test('Edge diagnostic masks recover all six reported slots in calculator and verification', () => {
  const reportedMasks = [
    [0, 248, 252, 12, 12, 124, 252, 384, 384, 390, 206, 252, 0],
    [0, 248, 248, 12, 12, 252, 508, 384, 384, 390, 460, 252, 0],
  ].map(decodeAppendMask);
  // The diagnostic provides two masks, zero loops, and the slot locations.
  // Recreate the other slots and separators, with zeros outside the reported masks.
  const nine = appendDigitTemplates.find(example => example.level === 9).pixels;
  const outline = appendRowFromMasks([nine, nine, nine, ...reportedMasks], {right:109, baseline:90});
  const examples = [...appendDigitTemplates, ...appendAngularTemplates];
  const noLoops = goldLoops(false, false);
  const want = [9, 9, 9, 5, 5];
  assert.deepEqual(suggestOutlinedRow(outline, 'append', examples), [9, 9, 9, 8, 8]);
  assert.deepEqual(suggestOutlinedRow(outline, 'append', examples, {
    crop:() => noLoops,
    uncertain:() => assert.fail('Both displaced fives have shape evidence'),
  }), want);

  // A gold dash in the first slot makes the exchange pass fill more slots.
  const goldDash = Array.from({length:143}, (_, i) => Number(i >= 67 && i <= 73));
  const exchangePreferred = appendRowFromMasks([goldDash, nine, nine, ...reportedMasks], {right:109, baseline:90});
  const pack = emptyLearning();
  for (const mode of ['calculator', 'verification']) {
    for (const [mask, layout, levels] of [[outline, 'append', want], [exchangePreferred, 'exchange', [0, ...want.slice(1)]]]) {
      const row = {screen:'append', outline:mask, portrait:{}, code:'1', nameVerified:true, values:Array(5).fill(null)};
      suggestReading(row, pack, false, () => noLoops, mode);
      assert.equal(row.outlineScreen, layout);
      assert.deepEqual(row.readLevels, levels);
      assert.deepEqual(row.levelCandidates, Array(5).fill(null));
      suggestReading(row, pack);
      assert.deepEqual(row.readLevels, levels, 'Review without source pixels preserves the corrected digits');
    }
  }
  pack.append.examples = examples.filter(example => example.level !== 5);
  const learned = {screen:'append', outline, portrait:{}, code:'1', nameVerified:true, values:Array(5).fill(null)};
  suggestReading(learned, pack, false, () => noLoops, 'calculator');
  assert.deepEqual(learned.readLevels, want, 'A local template bank without fives uses the built-in five for the second pass');

  const reports = [
    {baseline:90, expected:[6, 5], masks:[
      [0, 120, 252, 396, 6, 126, 206, 398, 390, 460, 252, 120, 0],
      [0, 248, 252, 12, 12, 252, 460, 384, 384, 398, 252, 120, 0],
    ], loops:[[[.70075, 85], [.69943, 90], [.70287, 85]], []]},
    {baseline:91, expected:[6, 6], masks:[
      [0, 120, 252, 140, 6, 254, 206, 398, 390, 460, 252, 120, 0],
      [0, 240, 248, 140, 4, 254, 462, 398, 388, 396, 252, 112, 0],
    ], loops:[[[.69376, 88], [.69288, 89], [.69648, 86]], [[.69372, 91], [.69562, 93], [.69509, 92]]]},
  ];
  for (const {baseline, expected, masks, loops} of reports) {
    const pixels = masks.map(decodeAppendMask);
    const outline = appendRowFromMasks([nine, nine, nine, ...pixels], {right:109, baseline});
    // The original RGB crop is unavailable. Draw a hole with the reported
    // area and nearest raster center at each of the three measured positions.
    const glyphs = loops.map(probes => probes.map(([y, area]) => {
      const glyph = goldLoops(false, false);
      const rows = Math.ceil(area / 10);
      const top = Math.round(y * glyph.height - (rows - 1) / 2);
      const hole = new Set(Array.from({length:area}, (_, i) =>
        (top + Math.floor(i / 10)) * glyph.width + 11 + i % 10));
      for (const pixel of hole) for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) {
        const neighbor = pixel + dy * glyph.width + dx;
        if (!hole.has(neighbor)) glyph.data.set([241, 217, 91, 255], neighbor * 4);
      }
      return glyph;
    }));
    const crop = x => {
      const slot = x < 100 ? 0 : 1;
      const center = slot === 0 ? 90.5 : 109;
      const probe = x < center ? 1 : x > center ? 2 : 0;
      return x > 80 ? glyphs[slot][probe] ?? noLoops : noLoops;
    };
    assert.deepEqual(suggestOutlinedRow(outline, 'append', examples), [9, 9, 9, 8, 8]);
    const mixed = [];
    const partial = suggestOutlinedRow(outline, 'append', examples, {
      crop: x => x > 90.5 && x < 100 ? noLoops : crop(x),
      uncertain: (slot, levels) => mixed.push([slot, levels]),
    });
    assert.equal(partial[3], null);
    assert.ok(mixed.some(([slot, levels]) => slot === 3 && levels.includes(8) && levels.includes(6)));
    for (const mode of ['calculator', 'verification']) {
      const row = {screen:'append', outline, portrait:{}, code:'1', nameVerified:true, values:Array(5).fill(null)};
      suggestReading(row, emptyLearning(), false, crop, mode);
      assert.deepEqual(row.readLevels, [9, 9, 9, ...expected]);
      assert.deepEqual(row.levelCandidates, Array(5).fill(null));
    }
  }
});

test('independent eights and nines survive vertical offsets and a broken upper loop stays under review', () => {
  const draw = rows => rows.flatMap(row => Array.from(row, pixel => Number(pixel === '#')));
  const eight = draw([
    '...........', '...#####...', '..##...##..', '..##...##..', '..##...##..', '...#####...',
    '..##...##..', '..##...##..', '..##...##..', '..##...##..', '...#####...', '...........', '...........',
  ]);
  const nine = draw([
    '...........', '....####...', '...######..', '..##..###..', '..##...##..', '...##.###..',
    '...######..', '.......##..', '......##...', '...#####...', '...####....', '...........', '...........',
  ]);
  const brokenEight = eight.slice();
  brokenEight[4 * 11 + 7] = brokenEight[4 * 11 + 8] = 0;
  const examples = [...appendDigitTemplates, ...appendAngularTemplates];
  const anchor = examples.find(example => example.level === 9).pixels;
  const bothLoops = goldLoops(true, true), upperLoop = goldLoops(true, false), lowerLoop = goldLoops(false, true);
  for (const baseline of [90, 91, 92]) {
    const intact = appendRowFromMasks([anchor, anchor, anchor, eight, nine], {baseline});
    const broken = appendRowFromMasks([anchor, anchor, anchor, brokenEight, nine], {baseline});
    assert.deepEqual(suggestOutlinedRow(intact, 'append', examples, {
      crop: x => x > 100 ? upperLoop : bothLoops,
      uncertain: () => assert.fail('The intact digits are distinct'),
    }), [9, 9, 9, 8, 9]);
    const review = [];
    assert.deepEqual(suggestOutlinedRow(broken, 'append', examples, {
      crop: x => x > 100 ? upperLoop : lowerLoop,
      uncertain: (slot, levels) => review.push([slot, levels]),
    }), [9, 9, 9, null, 9]);
    assert.deepEqual(review, [[3, [8, 6]]]);
    for (const mode of ['calculator', 'verification']) {
      const row = {screen:'append', outline:broken, portrait:{}, code:'1', nameVerified:true, values:Array(5).fill(null)};
      suggestReading(row, emptyLearning(), false, x => x > 100 ? upperLoop : lowerLoop, mode);
      assert.deepEqual(row.readLevels, [9, 9, 9, null, 9]);
      assert.deepEqual(row.levelCandidates[3], [8, 6]);
    }
  }
});

test('verification rechecks only the ambiguous normal digit and offers both levels', () => {
  const source = mask([0, 9, 10]);
  const training = trainOutlinedRow(source, 'normal', [0, 9, 10]);
  const digit = training.find(example => example.level === 9);
  let removed = 0;
  const other = digit.pixels.map((pixel, i) =>
    pixel && i % 11 >= 2 && i % 11 <= 8 && i >= 22 && i < 121 && removed++ < 2 ? 0 : pixel);
  const examples = [...training.filter(example => example.level !== 9),
    {...digit, level:6}, {level:8, pixels:other}];
  const crops = [], uncertain = [];
  const check = {
    crop: (x, y) => {
      crops.push([x, y]);
      return {width:33, height:39, data:new Uint8ClampedArray(33 * 39 * 4)};
    },
    uncertain: (slot, candidates) => uncertain.push([slot, candidates]),
  };
  assert.deepEqual(suggestOutlinedRow(source, 'normal', examples, check), [0, 6, 10]);
  assert.deepEqual(suggestOutlinedRow(source, 'normal', examples, {...check, recheck:true}), [0, null, 10]);
  assert.deepEqual(uncertain, [[1, [6, 8]]]);
  assert.equal(new Set(crops.map(point => point.join(','))).size, 5);
});

test('the extra normal nine check needs a clear lower-right stroke at both color thresholds', () => {
  const width = 33, height = 39;
  const data = new Uint8ClampedArray(width * height * 4);
  const glyph = {data, width, height};
  const fill = (left, top, right, bottom, color) => {
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++)
      data.set(color, (y * width + x) * 4);
  };
  fill(13, 10, 24, 13, [240, 215, 90, 255]);
  assert.equal(hasNormalNineTail(glyph), false);
  fill(22, 24, 25, 32, [180, 160, 70, 255]);
  assert.equal(hasNormalNineTail(glyph), false);
  fill(22, 24, 25, 32, [245, 220, 98, 255]);
  assert.equal(hasNormalNineTail(glyph), true);
  fill(12, 24, 15, 32, [245, 220, 98, 255]);
  assert.equal(hasNormalNineTail(glyph), false);
});

test('the white normal skill pass needs neutral ink and a visible separator', () => {
  const levels = [9, 9, 9];
  const source = mask(levels);
  const outline = {
    ...source,
    gold: new Uint8Array(width * height),
    white: Uint8Array.from(source.white, (value, i) => value || source.gold[i]),
  };
  const withoutSeparators = {...outline, white: source.gold};
  const examples = [...trainOutlinedRow(source, 'normal', levels),
    ...trainOutlinedRow(mask([0, 0, 0]), 'normal', [0, 0, 0])];
  const glyph = color => {
    const data = new Uint8ClampedArray(33 * 39 * 4);
    for (let y = 10; y < 31; y++) for (let x = 13; x < 23; x++)
      data.set(color, (y * 33 + x) * 4);
    return {width:33, height:39, data};
  };
  const white = {whiteDigits:true, crop:() => glyph([242,242,242,255]), uncertain:() => {}};
  const yellow = {...white, crop:() => glyph([242,232,80,255])};
  assert.deepEqual(suggestOutlinedRow(outline, 'normal', examples, white), levels);
  assert.deepEqual(suggestOutlinedRow(outline, 'normal', examples, yellow), [null,null,null]);
  assert.deepEqual(suggestOutlinedRow(withoutSeparators, 'normal', examples, white), [null,null,null]);
});

test('a white eight with a faint loop is recovered only in requested blank slots', () => {
  const source = mask([9, 9, 9]);
  const samples = trainOutlinedRow(source, 'normal', [8, 8, 8]);
  const pixels = [...samples[0].pixels];
  pixels[pixels.findIndex((value, index) => value && index >= 22)] = 0;
  const examples = [...samples, {level:9, pixels}];
  const outline = {...source, white:Uint8Array.from(source.white, (value, i) => value || source.gold[i])};
  const glyph = goldLoops(true, true, {ink:[235,235,235,255]});
  for (const x of [15, 16]) glyph.data.set([128,128,128,255], (9 * glyph.width + x) * 4);
  const check = {whiteDigits:true, crop:() => glyph, uncertain:() => {}};
  assert.deepEqual(suggestOutlinedRow(outline, 'normal', examples, check), [null, null, null]);
  assert.deepEqual(suggestOutlinedRow(outline, 'normal', examples, {...check, blankSlots:[true,false,true]}), [8, null, 8]);

  const review = {...check, reviewWhiteEightSlots:[false,true,false]};
  assert.deepEqual(suggestOutlinedRow(outline, 'normal', examples, review), [null, 8, null]);
  const yellowNine = goldLoops(true, false);
  let cropCount = 0;
  const singleWhiteCrop = {...review, crop:() => ++cropCount === 4 ? glyph : yellowNine};
  assert.deepEqual(suggestOutlinedRow(outline, 'normal', examples, singleWhiteCrop), [null, null, null]);
});

test('faint yellow strokes can recover a clear normal seven with separators', () => {
  const levels = [7, 7, 7];
  const source = mask(levels);
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < source.white.length; i++) {
    if (source.white[i]) rgba.set([230,230,230,255], 4 * i);
    if (source.gold[i]) rgba.set([175,148,132,255], 4 * i);
  }
  const examples = [...trainOutlinedRow(source, 'normal', levels),
    ...trainOutlinedRow(mask([9, 9, 9]), 'normal', [9, 9, 9])];
  const faint = {faintSeven:true, crop:() => assert.fail('The seven uses the outlined strokes'), uncertain:() => {}};
  assert.deepEqual(suggestOutlinedRow(outlinedPixels(rgba, width, height), 'normal', examples, faint), [null,null,null]);
  assert.deepEqual(suggestOutlinedRow(outlinedPixels(rgba, width, height, true), 'normal', examples, faint), levels);
});

test('only bright strokes with a dark outline contribute to the mask', () => {
  const width = 22, height = 16;
  const pixels = new Uint8ClampedArray(width * height * 4).fill(245);
  for (let y = 4; y < 12; y++) for (let x = 4; x < 18; x++) {
    const fill = x >= 9 && x <= 11 && y >= 6 && y <= 9 ? [245, 224, 47, 255] : [38, 38, 38, 255];
    pixels.set(fill, (y * width + x) * 4);
  }
  const outline = outlinedPixels(pixels, width, height);
  assert.equal(outline.gold[7 * width + 10], 1);
  assert.equal(outline.white[8 * width + 6], 0);
  assert.equal(outline.white[8 * width + 16], 0);
});

test('coin recognition waits for all digits and rejects incompatible packs', () => {
  assert.equal(suggestOutlinedCoins(mask([0, 9, 10]), emptyOutlineCoins()), null);
  assert.throws(() => validateOutlineCoins({ algorithm: 'outlined-coin-v1', examples: [{ char: '0', pixels: [1] }] }), /不正/);
});

test('limited gold examples leave a close unseen shape unknown while a clear dash survives background noise', () => {
  const row = [9, 10, 0];
  const pack = addOutlineExamples(emptyOutlinePack('normal'), trainOutlinedRow(mask(row), 'normal', row));
  const unknown = mask(row);
  for (let y = 86; y <= 90; y++) for (let x = 56; x <= 60; x++) unknown.gold[y * width + x] = 1;
  assert.deepEqual(suggestOutlinedRow(unknown, 'normal', pack.examples), [null, 10, 0]);

  const noisy = mask(row);
  for (const y of [82, 83, 93]) for (let x = 99; x <= 109; x++) noisy.white[y * width + x] = 1;
  assert.deepEqual(suggestOutlinedRow(noisy, 'normal', pack.examples), row);
});

function coinMask(text, dx = 0, dy = 0) {
  const width = 122, height = 134;
  const white = new Uint8Array(width * height), gold = new Uint8Array(width * height);
  const patterns = [
    '111101101101111', '010110010010111', '111001111100111', '111001111001111',
    '101101111001001', '111100111001111', '111100111101111', '111001001001001',
    '111101111101111', '111101111001111',
  ];
  let xCenter = width - 16;
  for (const digit of [...text].reverse()) {
    const center = Math.round(xCenter);
    if (digit === ',') {
      for (let y = 111; y <= 115; y++) for (let x = 0; x < 2; x++)
        white[(y + dy) * width + center + dx + x] = 1;
      xCenter -= 5;
      continue;
    }
    xCenter -= 10.5;
    for (const [i, value] of [...patterns[Number(digit)]].entries()) {
      if (value !== '1') continue;
      const x = center - 2 + i % 3 * 2 + dx, y = 105 + Math.floor(i / 3) * 2 + dy;
      white[y * width + x] = white[y * width + x + 1] = 1;
      white[(y + 1) * width + x] = white[(y + 1) * width + x + 1] = 1;
    }
  }
  return { width, height, white, gold };
}

test('coin reading finds shifted supported digits and leaves a lone match or blank unknown', () => {
  const examples = ['123', '456', '789', '90'].flatMap((text) => trainOutlinedCoins(coinMask(text), text));
  const pack = addOutlinedCoins(emptyOutlineCoins(), examples);
  assert.equal(suggestOutlinedCoins(coinMask('247', 1, 1), pack), '247');
  assert.equal(suggestOutlinedCoins(coinMask('7'), pack), null);
  assert.equal(suggestOutlinedCoins(coinMask(''), pack), null);
});

test('append leaves a close unseen gold glyph unknown until a matching example is registered', () => {
  const known = [0, 0, 0, 9, 0], revised = [0, 0, 0, 8, 0];
  const original = mask(known, 0, 0, 'append');
  const query = mask(known, 0, 0, 'append');
  for (let y = 89; y <= 93; y++) for (let x = 88; x <= 92; x++) query.gold[y * query.width + x] = 1;
  const pack = addOutlineExamples(emptyOutlinePack('append'), trainOutlinedRow(original, 'append', known));
  assert.deepEqual(suggestOutlinedRow(query, 'append', pack.examples), [0, 0, 0, null, 0]);
  const expanded = addOutlineExamples(pack, trainOutlinedRow(query, 'append', revised));
  assert.deepEqual(suggestOutlinedRow(query, 'append', expanded.examples), revised);
  assert.deepEqual(suggestOutlinedRow(original, 'append', expanded.examples), known);
});

test('a corrected label replaces the earlier label for the identical digit crop', () => {
  const capture = mask([9, 0, 0, 0, 0], 0, 0, 'append');
  const digit = trainOutlinedRow(capture, 'append', [9, 0, 0, 0, 0]).find(example => example.level === 9);
  const original = addOutlineExamples(emptyOutlinePack('append'), [{...digit, level:8}]);
  const corrected = addOutlineExamples(original, [digit]);
  assert.deepEqual(corrected.examples, [digit]);
});

test('an isolated center dash remains readable against a bright append card', () => {
  const query = mask([null, null, null, null, null], 0, 0, 'append');
  const mark = (x, y) => { query.white[y * query.width + Math.round(x)] = 1; };
  for (let slot = 0; slot < 5; slot++) {
    const x = query.width - 12 - 18.5 * slot;
    for (let dx = -2; dx <= 3; dx++) mark(x + dx, 91);
  }
  for (let x = 68; x <= 78; x++) for (const y of [85, 86, 94, 95, 96, 97]) mark(x, y);
  for (let y = 87; y <= 95; y++) mark(68, y);
  const dash = (left, size) => ({level:0, pixels:Array.from({length:143}, (_, i) =>
    Number(i >= 66 + left && i < 66 + left + size))});
  const nine = trainOutlinedRow(mask([9, 0, 0, 0, 0], 0, 0, 'append'), 'append', [9, 0, 0, 0, 0])
    .find(example => example.level === 9);
  const examples = [dash(3, 5), dash(2, 6), nine];
  assert.deepEqual(suggestOutlinedRow(query, 'append', examples), [0, 0, 0, 0, 0]);
  query.white.fill(0, 91 * query.width + 71, 91 * query.width + 77);
  assert.deepEqual(suggestOutlinedRow(query, 'append', examples), [0, 0, null, 0, 0]);
});

test('exchange matches gold dashes and tens using append examples while leaving blank slots unknown', () => {
  const levels = [0, 10, 9, 0, 0];
  const sample = mask(levels, 0, 0, 'append');
  const pack = addOutlineExamples(emptyOutlinePack('append'), trainOutlinedRow(sample, 'append', levels));
  const switchMask = { ...sample, white: new Uint8Array(sample.white.length),
    gold: Uint8Array.from(sample.gold, (pixel, i) => pixel || sample.white[i]) };
  assert.deepEqual(suggestOutlinedRow(switchMask, 'exchange', pack.examples), levels);
  const blank = { ...switchMask, gold: new Uint8Array(sample.gold.length) };
  assert.deepEqual(suggestOutlinedRow(blank, 'exchange', pack.examples), [null, null, null, null, null]);
  const examples = trainOutlinedRow(switchMask, 'exchange', levels);
  assert.equal(examples.length, 5);
  assert.deepEqual(addOutlineExamples(emptyOutlinePack('append'), examples), pack);
});

test('exchange with missing templates abstains on a similar unregistered numeral', () => {
  const glyphs = {
    6: ['01110', '11000', '11000', '11110', '11011', '11011', '01110'],
    8: ['01110', '11011', '11011', '01110', '11011', '11011', '01110'],
    9: ['01110', '11011', '11011', '01111', '00011', '00011', '01110'],
  };
  const values = (level) => [0, 0, level, 0, 0];
  const paint = (level) => {
    const row = mask([0, 0, null, 0, 0], 0, 0, 'append');
    for (const [y, pixels] of glyphs[level].entries()) {
      for (const [x, pixel] of [...pixels].entries()) row.gold[(88 + y) * row.width + 71 + x] = Number(pixel);
    }
    return row;
  };
  const switching = (level) => {
    const row = paint(level);
    return { ...row, white: new Uint8Array(row.white.length), gold: Uint8Array.from(row.gold, (pixel, i) => pixel || row.white[i]) };
  };
  const templates = (levels) => levels.flatMap((level) => trainOutlinedRow(paint(level), 'append', values(level)));
  const known = templates([8, 9]);
  assert.deepEqual(suggestOutlinedRow(switching(6), 'exchange', known), values(null));
  assert.deepEqual(suggestOutlinedRow(switching(6), 'exchange', templates([8])), values(null));
  assert.deepEqual(suggestOutlinedRow(switching(8), 'exchange', templates([8])), values(8));
  assert.deepEqual(suggestOutlinedRow(switching(8), 'exchange', known), values(8));
  assert.deepEqual(suggestOutlinedRow(switching(6), 'exchange', templates([6, 8, 9])), values(6));
});

test('gold numeral matching tolerates portrait detail along the outer rows', () => {
  const levels = [9, 10, 0];
  const pack = addOutlineExamples(emptyOutlinePack('normal'), trainOutlinedRow(mask(levels), 'normal', levels));
  const query = mask(levels);
  for (const y of [82, 83, 93, 94]) {
    for (let x = 55; x <= 64; x++) query.gold[y * query.width + x] = 1;
  }
  assert.deepEqual(suggestOutlinedRow(query, 'normal', pack.examples), levels);
});

test('close 6/8 and 8/9 matches use the original digit or return both candidates', () => {
  const glyph = level => {
    const width = 33, height = 39, data = new Uint8ClampedArray(width * height * 4);
    const ring = (top, bottom) => {
      for (let y = top; y <= bottom; y++) for (let x = 10; x <= 22; x++) {
        if (Math.min(x - 10, 22 - x, y - top, bottom - y) < 2)
          data.set([245, 224, 47, 255], (y * width + x) * 4);
      }
    };
    if (level === 8 || level === 9) ring(8, 19);
    if (level === 6 || level === 8) ring(20, 34);
    return {width, height, data};
  };
  for (const [mode, input, pair] of [['normal', [0, 9, 10], [6, 8]], ['append', [0, 0, 9, 0, 10], [8, 9]]]) {
    const source = mask(input, 0, 0, mode);
    const examples = trainOutlinedRow(source, mode, input);
    const slot = input.indexOf(9), digit = examples.find(row => row.level === 9);
    const base = examples.filter(row => row.level !== 9);
    base.push({...digit, level: pair[0]});
    const fallbackExamples = [{...digit, level: pair[1]}];
    for (const level of [...pair, null]) {
      const uncertain = [];
      const values = suggestOutlinedRow(source, mode, base, {
        crop: () => glyph(level), fallbackExamples, uncertain: (i, candidates) => uncertain.push([i, candidates]),
      });
      const expected = [...input];
      expected[slot] = level;
      assert.deepEqual(values, expected);
      assert.deepEqual(uncertain, level === null ? [[slot, pair]] : []);
    }
  }
});

test('normal level ten stays readable when the strip contains background near its outside rows', () => {
  const levels = [9, 9, 10];
  const pack = addOutlineExamples(emptyOutlinePack('normal'), trainOutlinedRow(mask(levels), 'normal', levels));
  const query = mask(levels);
  for (const y of [82, 83, 93, 94]) {
    for (let x = 91; x <= 108; x++) query.white[y * query.width + x] = 1;
  }
  assert.deepEqual(suggestOutlinedRow(query, 'normal', pack.examples), levels);
});

test('small normal digits with competing stencil and source shapes are sent to review', () => {
  const known = [10, 9, 10];
  const source = mask(known);
  const examples = trainOutlinedRow(source, 'normal', known);
  const pixels = [...examples.find(example => example.level === 9).pixels];
  for (const index of [24, 25, 34]) pixels[index] = 1 - pixels[index];
  examples.push({level:8, pixels});
  const uncertain = [];
  const options = {crop:() => goldLoops(true, true), uncertain:(slot, rivals) => uncertain.push([slot,rivals])};
  assert.deepEqual(suggestOutlinedRow(source, 'normal', examples, options), known);
  assert.deepEqual(suggestOutlinedRow(source, 'normal', examples, {...options, guardSmallDigits:true}), [10, null, 10]);
  assert.deepEqual(uncertain, [[1,[9,8]]]);
});

test('coin recognition rejects truncated prefixes, including when the comma is unknown', () => {
  const examples = ['123', '456', '789', '90'].flatMap(text => trainOutlinedCoins(coinMask(text), text));
  const digits = addOutlinedCoins(emptyOutlineCoins(), examples);
  const full = addOutlinedCoins(digits, trainOutlinedCoins(coinMask('5,678'), '5,678'));
  for (const value of ['1,247', '1,234', '4,321', '9,876', '12,345', '5,432', '10,988']) {
    for (const [dx,dy] of [[0,0],[-2,2],[2,-2]]) {
      const sample = coinMask(value,dx,dy);
      assert.equal(suggestOutlinedCoins(sample, digits), null, value);
      assert.equal(suggestOutlinedCoins(sample, full), value);
      assert.equal(suggestOutlinedCoins(sample, full, 80), null);
    }
  }
  assert.equal(suggestOutlinedCoins(coinMask('247'), digits, 90), null);
  assert.equal(suggestOutlinedCoins(coinMask('47'), digits, 90), '47');
});

test('coin recognition rejects a digit left of a valid four- or five-digit suffix', () => {
  const examples = ['123', '456', '789', '90', '5,678'].flatMap(text => trainOutlinedCoins(coinMask(text), text));
  const pack = addOutlinedCoins(emptyOutlineCoins(), examples);
  assert.equal(suggestOutlinedCoins(coinMask('2,345'), pack, 65), '2,345');
  assert.equal(suggestOutlinedCoins(coinMask('12,345'), pack, 65), null);
  assert.equal(suggestOutlinedCoins(coinMask('10,988'), pack), '10,988');
  for (const value of ['110,988', '112,345', '234,567', '1,112,345']) {
    for (const [dx, dy] of [[0, 0], [-2, 2], [2, -2]]) {
      assert.equal(suggestOutlinedCoins(coinMask(value, dx, dy), pack), null, value);
    }
  }
});
