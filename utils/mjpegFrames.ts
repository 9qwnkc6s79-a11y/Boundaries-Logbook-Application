/**
 * Pull JPEG frames out of an MJPEG byte stream.
 * JPEG byte-stuffing means a real frame ends at FF D9, so a straight scan works.
 */

import { MAX_JPEG_BUFFER } from './cameraTiming';

export interface JpegScan {
  frames: Uint8Array[];
  rest: Uint8Array;
}

export function takeJpegs(input: Uint8Array): JpegScan {
  const frames: Uint8Array[] = [];
  let start = -1;
  let i = 0;
  while (i < input.length - 1) {
    const marker = input[i] === 0xff;
    if (marker && start < 0 && input[i + 1] === 0xd8) {
      start = i;
      i += 2;
      continue;
    }
    if (marker && start >= 0 && input[i + 1] === 0xd9) {
      frames.push(input.slice(start, i + 2));
      start = -1;
      i += 2;
      continue;
    }
    i += 1;
  }
  if (start >= 0) return { frames, rest: input.slice(start) };
  if (input.length > 0 && input[input.length - 1] === 0xff) {
    return { frames, rest: input.slice(input.length - 1) };
  }
  return { frames, rest: new Uint8Array() };
}

export function pushMjpegChunk(rest: Uint8Array, chunk: Uint8Array): { frames: Uint8Array[]; rest: Uint8Array } {
  const combined = new Uint8Array(rest.length + chunk.length);
  combined.set(rest, 0);
  combined.set(chunk, rest.length);
  const scanned = takeJpegs(combined);
  if (scanned.rest.length > MAX_JPEG_BUFFER) {
    return { frames: scanned.frames, rest: new Uint8Array() };
  }
  return scanned;
}
