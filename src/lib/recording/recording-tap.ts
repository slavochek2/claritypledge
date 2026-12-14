/**
 * @file recording-tap.ts
 * @description P1799: how a call tells the recording what its tracks are doing. The call (use-call.ts) holds at most one
 * tap and calls it in the same step as it changes a track, so the recording's copies never outlive the call's own
 * (invariant "One microphone and one camera opening per tab"). The tap never opens a device and never stops the call's
 * tracks; it takes copies.
 */

/** Changes the call's camera to this size, the call's own copy with it; false when that camera is no longer on. */
export type CameraResize = (want: MediaTrackConstraints) => Promise<boolean>;

export interface RecordingTap {
  /** The call's microphone track (P1688's owner), or null when there is none. A switch calls this with the new one. */
  mic(track: MediaStreamTrack | null): void;
  /** The call's mute; muted means not recorded. */
  muted(muted: boolean): void;
  /**
   * The camera's SOURCE (the tab's one opening; the call publishes its own copy held at 640x360), or null when the camera
   * goes off, is switched or released. Called before the call stops its tracks, so the copy stops in the same step.
   * `resize` changes the camera's size; every copy the recording holds must be stopped before it is called
   * (call-camera-size.ts).
   */
  camera(source: MediaStreamTrack | null, resize: CameraResize | null): void;
  /** The call ended on this device (any exit). */
  ended(): void;
}
