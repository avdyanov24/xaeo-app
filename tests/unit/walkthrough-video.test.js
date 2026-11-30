import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  GIF_LIMIT_BYTES,
  GIF_WIDTH,
  gifArgs,
  mp4Args,
} from '../../scripts/lib/walkthrough-video.js';

const options = { framesDir: '/frames', outFile: '/out/walkthrough.gif', fps: 10 };

test('the GIF is limited to 8 MB and 1280 pixels wide', () => {
  assert.equal(GIF_LIMIT_BYTES, 8 * 1024 * 1024);
  assert.equal(GIF_WIDTH, 1280);
});

test('gifArgs reads the numbered frames at the given rate and loops forever', () => {
  const args = gifArgs(options);
  assert.deepEqual(args.slice(0, 5), ['-y', '-framerate', '10', '-i', '/frames/%05d.png']);
  assert.equal(args[args.indexOf('-loop') + 1], '0');
  assert.equal(args.at(-1), '/out/walkthrough.gif');
});

test('gifArgs builds one palette from all frames and scales to the width', () => {
  const filter = gifArgs(options)[gifArgs(options).indexOf('-filter_complex') + 1];
  assert.match(filter, /scale=1280:-1/);
  assert.match(filter, /palettegen/);
  assert.match(filter, /paletteuse/);
});

test('gifArgs uses a custom width when one is given', () => {
  const args = gifArgs({ ...options, width: 960 });
  assert.match(args[args.indexOf('-filter_complex') + 1], /scale=960:-1/);
});

test('mp4Args encodes H.264 in yuv420p with an even height', () => {
  const args = mp4Args({ ...options, outFile: '/out/walkthrough.mp4' });
  assert.equal(args[args.indexOf('-c:v') + 1], 'libx264');
  assert.match(args[args.indexOf('-vf') + 1], /scale=1280:-2.*format=yuv420p/);
  assert.equal(args[args.indexOf('-movflags') + 1], '+faststart');
  assert.equal(args.at(-1), '/out/walkthrough.mp4');
});
