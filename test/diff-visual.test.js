import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pngjs from 'pngjs';
import { diffScreenshots } from '../lib/diff-visual.js';

const { PNG } = pngjs;

function makePngBuffer(width, height, fill = [255, 255, 255, 255], paintRect = null) {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const inRect =
        paintRect &&
        x >= paintRect.x &&
        x < paintRect.x + paintRect.w &&
        y >= paintRect.y &&
        y < paintRect.y + paintRect.h;
      const color = inRect ? paintRect.color : fill;
      png.data[idx] = color[0];
      png.data[idx + 1] = color[1];
      png.data[idx + 2] = color[2];
      png.data[idx + 3] = color[3] ?? 255;
    }
  }
  return PNG.sync.write(png);
}

describe('diffScreenshots', () => {
  it('returns unavailable when either buffer is missing', () => {
    const valid = makePngBuffer(10, 10, [20, 20, 20, 255]);
    const res1 = diffScreenshots(null, valid);
    assert.equal(res1.available, false);
    assert.match(res1.warning, /missing/i);

    const res2 = diffScreenshots(valid, undefined);
    assert.equal(res2.available, false);
    assert.match(res2.reason, /could not be captured/i);
  });

  it('returns unavailable when a buffer is not a valid PNG', () => {
    const valid = makePngBuffer(10, 10, [20, 20, 20, 255]);
    const corrupt = Buffer.from('not-a-png');

    const res = diffScreenshots(corrupt, valid);
    assert.equal(res.available, false);
    assert.match(res.warning, /Could not decode/i);
  });

  it('reports zero mismatches and no regions for identical non-blank PNGs', () => {
    const img = makePngBuffer(40, 40, [255, 255, 255, 255], {
      x: 5,
      y: 5,
      w: 20,
      h: 20,
      color: [30, 60, 120, 255],
    });

    const res = diffScreenshots(img, img);
    assert.equal(res.available, true);
    assert.equal(res.width, 40);
    assert.equal(res.height, 40);
    assert.equal(res.mismatchPixels, 0);
    assert.equal(res.totalPixels, 1600);
    assert.equal(res.ratio, 0);
    assert.equal(res.local.blank, false);
    assert.equal(res.staging.blank, false);
    assert.equal(res.truncated, false);
    assert.equal(res.warning, null);

    const white = makePngBuffer(40, 40, [255, 255, 255, 255]);
    const whiteRes = diffScreenshots(white, white);
    assert.equal(whiteRes.bbox, null);
    assert.deepEqual(whiteRes.regions, []);
  });

  it('detects pixel differences, bounding box, and vertical regions', () => {
    const staging = makePngBuffer(50, 50, [255, 255, 255, 255]);
    const local = makePngBuffer(50, 50, [255, 255, 255, 255], {
      x: 10,
      y: 20,
      w: 10,
      h: 10,
      color: [0, 180, 0, 255],
    });

    const res = diffScreenshots(local, staging);
    assert.equal(res.available, true);
    assert.equal(res.mismatchPixels, 100);
    assert.equal(res.ratio, 100 / 2500);
    assert.deepEqual(res.bbox, { x: 10, y: 20, width: 10, height: 10 });
    assert.deepEqual(res.regions, [{ y: 20, height: 10, pixels: 100 }]);
  });

  it('pads smaller screenshots to the larger dimensions on white background', () => {
    const small = makePngBuffer(20, 20, [10, 10, 10, 255]);
    const larger = makePngBuffer(30, 25, [10, 10, 10, 255]);

    const res = diffScreenshots(small, larger);
    assert.equal(res.available, true);
    assert.equal(res.width, 30);
    assert.equal(res.height, 25);
    assert.equal(res.local.width, 20);
    assert.equal(res.local.height, 20);
    assert.equal(res.staging.width, 30);
    assert.equal(res.staging.height, 25);
    assert.equal(res.mismatchPixels, 30 * 25 - 20 * 20);
  });

  it('warns when local or staging screenshots are nearly blank', () => {
    const blank = makePngBuffer(50, 50, [255, 255, 255, 255]);
    const nonBlank = makePngBuffer(50, 50, [20, 20, 20, 255]);

    const res = diffScreenshots(blank, nonBlank);
    assert.equal(res.available, true);
    assert.equal(res.local.blank, true);
    assert.equal(res.staging.blank, false);
    assert.match(res.warning, /local screenshot is almost blank/i);
  });

  it('caps comparison height at 12000px and emits truncation warning', () => {
    const tallA = makePngBuffer(2, 12050, [0, 0, 0, 255]);
    const tallB = makePngBuffer(2, 12050, [0, 0, 0, 255]);

    const res = diffScreenshots(tallA, tallB);
    assert.equal(res.available, true);
    assert.equal(res.height, 12000);
    assert.equal(res.truncated, true);
    assert.match(res.warning, /12000px/);
  });

  it('writes diff PNG output when outputPath is provided', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'difflens-visual-test-'));
    const outPath = path.join(tmpDir, 'diff.png');

    try {
      const staging = makePngBuffer(30, 30, [20, 20, 20, 255]);
      const local = makePngBuffer(30, 30, [20, 20, 20, 255], {
        x: 5,
        y: 5,
        w: 5,
        h: 5,
        color: [255, 255, 255, 255],
      });

      const res = diffScreenshots(local, staging, { outputPath: outPath });
      assert.equal(res.available, true);
      assert.ok(fs.existsSync(outPath));

      const written = PNG.sync.read(fs.readFileSync(outPath));
      assert.equal(written.width, 30);
      assert.equal(written.height, 30);

      // Verify diff pixel at (6, 6) is painted hot pink [255, 42, 109]
      const idx = (6 * 30 + 6) * 4;
      assert.equal(written.data[idx], 255);
      assert.equal(written.data[idx + 1], 42);
      assert.equal(written.data[idx + 2], 109);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
