import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  GIF_LIMIT_BYTES,
  GIF_WIDTH,
  gifArgs,
  mp4Args,
  assemble,
  runFfmpeg,
} from '../../scripts/lib/walkthrough-video.js';

const options = { framesDir: '/frames', outFile: '/out/walkthrough.gif', fps: 10 };

/**
 * Puts a stand-in `ffmpeg` first on PATH that logs its arguments to a file and exits with the code
 * in FFMPEG_EXIT, so runFfmpeg can be tested without the real encoder.
 * @param {{ mode: 'fake' | 'missing' }} options
 * @returns {{ logFile: string, restore: () => void }}
 */
function useFfmpeg({ mode }) {
  const dir = mkdtempSync(join(tmpdir(), 'xaeo-ffmpeg-'));
  const logFile = join(dir, 'calls.log');
  if (mode === 'fake') {
    const script = join(dir, 'ffmpeg');
    writeFileSync(
      script,
      '#!/bin/sh\nprintf "%s\\n" "$*" >> "$FFMPEG_LOG"\nexit "${FFMPEG_EXIT:-0}"\n',
    );
    chmodSync(script, 0o755);
  }
  const saved = { PATH: process.env.PATH, FFMPEG_LOG: process.env.FFMPEG_LOG };
  process.env.PATH = dir;
  process.env.FFMPEG_LOG = logFile;
  return {
    logFile,
    restore() {
      process.env.PATH = saved.PATH;
      if (saved.FFMPEG_LOG === undefined) delete process.env.FFMPEG_LOG;
      else process.env.FFMPEG_LOG = saved.FFMPEG_LOG;
      delete process.env.FFMPEG_EXIT;
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('runFfmpeg passes the arguments to ffmpeg after the quiet flags', async (t) => {
  const ffmpeg = useFfmpeg({ mode: 'fake' });
  t.after(ffmpeg.restore);
  await runFfmpeg(['-y', 'out.gif']);
  assert.equal(
    readFileSync(ffmpeg.logFile, 'utf8').trim(),
    '-hide_banner -loglevel error -y out.gif',
  );
});

test('runFfmpeg rejects with the exit code when ffmpeg fails', async (t) => {
  const ffmpeg = useFfmpeg({ mode: 'fake' });
  t.after(ffmpeg.restore);
  process.env.FFMPEG_EXIT = '3';
  await assert.rejects(runFfmpeg(['-y']), { message: 'ffmpeg exited with 3' });
});

test('assemble builds the GIF first, then the MP4, and returns both paths', async (t) => {
  const ffmpeg = useFfmpeg({ mode: 'fake' });
  t.after(ffmpeg.restore);
  const result = await assemble({ framesDir: '/frames', outDir: '/out', fps: 8 });
  assert.deepEqual(result, { gif: '/out/walkthrough.gif', mp4: '/out/walkthrough.mp4' });
  const calls = readFileSync(ffmpeg.logFile, 'utf8').trim().split('\n');
  assert.equal(calls.length, 2);
  assert.match(calls[0], /-framerate 8 .* \/out\/walkthrough\.gif$/);
  assert.match(calls[1], /-framerate 8 .* \/out\/walkthrough\.mp4$/);
});

test('assemble stops after the GIF when ffmpeg fails', async (t) => {
  const ffmpeg = useFfmpeg({ mode: 'fake' });
  t.after(ffmpeg.restore);
  process.env.FFMPEG_EXIT = '1';
  await assert.rejects(assemble({ framesDir: '/frames', outDir: '/out', fps: 8 }), /exited with 1/);
  assert.equal(readFileSync(ffmpeg.logFile, 'utf8').trim().split('\n').length, 1);
});

test('runFfmpeg names ffmpeg in the error when it is not installed', async (t) => {
  const ffmpeg = useFfmpeg({ mode: 'missing' });
  t.after(ffmpeg.restore);
  await assert.rejects(runFfmpeg(['-y']), /ffmpeg was not found on PATH/);
});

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
