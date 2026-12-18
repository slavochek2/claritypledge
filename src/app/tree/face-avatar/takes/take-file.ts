/**
 * @file take-file.ts
 * @description One recording is one file: a first line, the prompt times as JSON, then the video exactly as recorded.
 * The two cannot be separated, and the ending `.facetake` is no video type to the phone's photo apps.
 */
import type { Stats } from '../face-loop';
import type { TakeId } from './take-plan';

const MAGIC = 'FACETAKE1';
/** "FACETAKE1 " + at most 9 digits + newline. */
const FIRST_LINE_MAX = 20;

/** When one prompt ran, in ms from the first recorded frame: from `read` the person relaxes, from `from` to `to` they do it. */
export interface Mark { id: string; read: number; from: number; to: number }

export interface TakeMeta {
  take: TakeId;
  mime: string;
  /** Phone or computer model, as far as the browser tells. No name, no account. */
  device: string;
  camera: { width: number; height: number; larger: boolean };
  /** The page's meters just before the take. During the take the reader is paused. */
  before: Pick<Stats, 'readings' | 'frames' | 'ms' | 'camera'>;
  marks: Mark[];
}

export function packTake(meta: TakeMeta, video: Blob[]): Blob {
  const json = new TextEncoder().encode(JSON.stringify(meta));
  return new Blob([`${MAGIC} ${json.length}\n`, json, ...video], { type: 'application/octet-stream' });
}

/** The prompt times, and the byte at which the video starts. Throws on anything that is not a complete take. */
export function unpackHead(bytes: Uint8Array): { meta: TakeMeta; videoStart: number } {
  const line = new TextDecoder().decode(bytes.subarray(0, FIRST_LINE_MAX)).split('\n')[0] ?? '';
  const size = new RegExp(`^${MAGIC} (\\d+)$`).exec(line)?.[1];
  if (!size) throw new Error('This is not a face take.');
  const start = line.length + 1;
  const videoStart = start + Number(size);
  if (bytes.length <= videoStart) throw new Error('This face take is cut off.');
  return { meta: JSON.parse(new TextDecoder().decode(bytes.subarray(start, videoStart))) as TakeMeta, videoStart };
}

export const takeFileName = (id: TakeId, now: Date): string => {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${id}-${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}.facetake`;
};
