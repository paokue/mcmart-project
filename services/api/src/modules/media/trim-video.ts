import { execFile } from 'node:child_process';
import { rename } from 'node:fs/promises';
import { promisify } from 'node:util';
import { Logger } from '@nestjs/common';
import { discardTempFile } from './temp-file-storage.js';

const run = promisify(execFile);
const logger = new Logger('TrimVideo');
let missingWarned = false;

/** The video's length in seconds, or null when ffprobe isn't installed or can't read it. */
async function videoSeconds(path: string): Promise<number | null> {
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path], { timeout: 30_000 });
    const s = Number.parseFloat(stdout.trim());
    return Number.isFinite(s) ? s : null;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT' && !missingWarned) {
      missingWarned = true;
      logger.warn('ffprobe/ffmpeg not installed: long videos are stored uncut');
    }
    return null;
  }
}

/**
 * Cuts the uploaded temp file in place to its first `maxSeconds` when it's longer.
 * The phone app can't cut videos itself (the websites do, in the browser), so the server does.
 * Stream copy: no re-encoding, so it takes a second even for big files; the cut lands on the
 * nearest keyframe. `ext` keeps the same container (mp4, mov, webm). Returns whether it cut.
 */
export async function trimVideo(path: string, ext: string, maxSeconds: number): Promise<boolean> {
  const seconds = await videoSeconds(path);
  if (seconds === null || seconds <= maxSeconds + 0.5) return false;
  const out = `${path}-cut.${ext}`;
  try {
    const args = ['-v', 'error', '-y', '-i', path, '-t', String(maxSeconds), '-map', '0:v', '-map', '0:a?', '-c', 'copy'];
    if (ext !== 'webm') args.push('-movflags', '+faststart');
    await run('ffmpeg', [...args, out], { timeout: 120_000 });
    await rename(out, path);
    return true;
  } catch (e) {
    await discardTempFile(out);
    logger.warn(`Video not cut, stored as is: ${String(e)}`);
    return false;
  }
}
