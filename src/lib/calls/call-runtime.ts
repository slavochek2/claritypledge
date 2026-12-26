/**
 * @file call-runtime.ts
 * @description P1749: the one door to the call engine. Everything that needs 'livekit-client' at runtime is reached
 * through this module, which use-call.ts loads with a dynamic import() when a call joins. Visitors who never join a
 * call never download the engine, and the app shell's precache (P1369) holds only the shell's own JS.
 *
 * Keep it that way: no module the app shell imports statically may import this file, call-engine.ts, call-join.ts,
 * call-mic.ts, call-session.ts or 'livekit-client' itself (type-only imports are fine; they vanish at build).
 */
import { LogLevel, LocalAudioTrack, Room, setLogLevel } from 'livekit-client';

// The engine's debug lines can carry connection details; keep it to warnings and errors. Runs when this chunk loads,
// before any room exists, so the engine never writes a line above warn level.
setLogLevel(LogLevel.warn);

export { LocalAudioTrack, Room };
export { startCallLimits, wireRoomEvents } from './call-join';
export { openJoinMic } from './call-join-mic';
export { moveSteps, placeOf } from './call-move';
export { bindCamera, cameraOnSteps, muteSteps, publishMic, reacquireMicSteps, switchCameraAlone, switchCameraSteps, switchMicSteps } from './call-mic';
export { resizeCamera } from './call-camera-size';
export { hostMuteSteps, publishCamera, releaseCamera, releaseLate, releaseSession } from './call-session';
export { tilesOf } from './call-engine';
export { shareOf, startShare, stopShare } from './call-share';
