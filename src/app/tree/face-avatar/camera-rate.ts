/**
 * @file camera-rate.ts
 * @description Counts the frames the browser really receives from the camera, apart from the face reader (which light
 * mode slows down) and from the camera's reported setting (which is only a wish).
 */

type FrameVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, metadata: { presentedFrames: number }) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

/** `onFrames(n, nowMs)` is called with the number of new frames each time some arrive. Returns the function that stops it. */
export function watchCameraRate(video: HTMLVideoElement, onFrames: (n: number, nowMs: number) => void): () => void {
  const v: FrameVideo = video;
  let stopped = false;

  if (typeof v.requestVideoFrameCallback === 'function') {
    let handle = 0;
    let last = -1;
    const onFrame = (_now: number, metadata: { presentedFrames: number }) => {
      if (stopped) return;
      // One callback can stand for several frames. A counter that went back means a new stream: count this one frame.
      const n = last >= 0 && metadata.presentedFrames > last ? metadata.presentedFrames - last : 1;
      last = metadata.presentedFrames;
      onFrames(n, performance.now());
      handle = v.requestVideoFrameCallback?.(onFrame) ?? 0;
    };
    handle = v.requestVideoFrameCallback(onFrame);
    return () => {
      stopped = true;
      v.cancelVideoFrameCallback?.(handle);
    };
  }

  // No frame callback in this browser: a new picture time on an animation frame is a new frame.
  let raf = 0;
  let lastTime = video.currentTime;
  const poll = () => {
    if (stopped) return;
    if (video.currentTime !== lastTime) {
      lastTime = video.currentTime;
      onFrames(1, performance.now());
    }
    raf = requestAnimationFrame(poll);
  };
  raf = requestAnimationFrame(poll);
  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
  };
}
