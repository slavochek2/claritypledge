/**
 * @file room-capture-upload-io.ts
 * @description The live capture's upload wiring (server-issued chunk numbers, the upload, the report that the last chunk is done),
 * split out of room-capture-context.tsx (its size limit). Kept apart from room-capture-uploads.ts so that module stays free of the
 * data layer and its tests need none of it.
 */
import { reserveRoomChunkNumber } from '@/app/data/transcribe-service';
import { reportAudioFlushed } from '@/app/data/transcribe-capture-status';
import { uploadRoomAudioChunk } from '@/app/data/api';
import type { MediaHandles } from './room-capture-handles';
import { afterLiveTail } from './room-capture-live-run';
import type { UploadIo } from './room-capture-uploads';

/**
 * The live capture's upload wiring: server-issued chunk numbers, the upload itself, and the report that the last chunk is done.
 * P1861: the report also waits (bounded) for the stopped run's final live piece, because it tells the server this device has
 * finished. The archive upload itself never waits for it.
 */
export function makeUploadIo(
  handlers: Pick<UploadIo, 'onHardStop' | 'onDropped' | 'currentRoomId' | 'onStuck'>,
  h: MediaHandles,
): UploadIo {
  return {
    reserve: reserveRoomChunkNumber,
    upload: uploadRoomAudioChunk,
    ...handlers,
    flushed: (roomId) => {
      const report = () => { try { void reportAudioFlushed(roomId); } catch { /* the pass then waits its full bound */ } };
      // No final piece to wait for: report at once, exactly as before.
      if (h.liveTail) void afterLiveTail(h).then(report);
      else report();
    },
  };
}
