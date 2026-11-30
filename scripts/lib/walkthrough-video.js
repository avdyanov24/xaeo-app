// Turns the numbered PNG frames of the walkthrough into docs/media/walkthrough.gif and
// walkthrough.mp4 with ffmpeg. The argument lists are built by pure functions so they can be tested
// without running ffmpeg.
import { spawn } from 'node:child_process';
import { join } from 'node:path';

/** The README shows the GIF inline, so GitHub's comfortable size for it is the ceiling. */
export const GIF_LIMIT_BYTES = 8 * 1024 * 1024;
export const GIF_WIDTH = 1280;

/**
 * ffmpeg arguments for the GIF: one palette is built from all frames, then used to colour them,
 * which keeps the flat interface colours clean.
 * @param {{ framesDir: string, outFile: string, fps: number, width?: number }} options
 * @returns {string[]}
 */
export function gifArgs({ framesDir, outFile, fps, width = GIF_WIDTH }) {
  const scale = `fps=${fps},scale=${width}:-1:flags=lanczos`;
  return [
    '-y',
    '-framerate',
    String(fps),
    '-i',
    join(framesDir, '%05d.png'),
    '-filter_complex',
    `[0:v]${scale},split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`,
    '-loop',
    '0',
    outFile,
  ];
}

/**
 * ffmpeg arguments for the MP4: H.264 in yuv420p so it plays in every browser and player, with an
 * even width and height as that format needs.
 * @param {{ framesDir: string, outFile: string, fps: number, width?: number }} options
 * @returns {string[]}
 */
export function mp4Args({ framesDir, outFile, fps, width = GIF_WIDTH }) {
  return [
    '-y',
    '-framerate',
    String(fps),
    '-i',
    join(framesDir, '%05d.png'),
    '-vf',
    `scale=${width}:-2:flags=lanczos,format=yuv420p`,
    '-c:v',
    'libx264',
    '-crf',
    '20',
    '-movflags',
    '+faststart',
    outFile,
  ];
}

/** Runs ffmpeg and resolves when it exits with 0; the message names ffmpeg when it is missing. */
export function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], {
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    child.on('error', (err) =>
      reject(
        err.code === 'ENOENT'
          ? new Error('ffmpeg was not found on PATH; install it to assemble the walkthrough')
          : err,
      ),
    );
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code}`)),
    );
  });
}

/**
 * Builds walkthrough.gif and walkthrough.mp4 in `outDir` from the frames in `framesDir`.
 * @param {{ framesDir: string, outDir: string, fps: number }} options
 * @returns {Promise<{ gif: string, mp4: string }>}
 */
export async function assemble({ framesDir, outDir, fps }) {
  const gif = join(outDir, 'walkthrough.gif');
  const mp4 = join(outDir, 'walkthrough.mp4');
  await runFfmpeg(gifArgs({ framesDir, outFile: gif, fps }));
  await runFfmpeg(mp4Args({ framesDir, outFile: mp4, fps }));
  return { gif, mp4 };
}
