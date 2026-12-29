import { useState, useEffect, useRef } from "react";

/** The two-state loop of the illusion Venns: `verified` flips once the diagram is on screen. */
export function useVennLoop() {
  const [verified, setVerified] = useState(false);
  const [inView, setInView] = useState(false);
  const ref = useRef<SVGSVGElement>(null);

  // Start the loop only once the diagram is actually on screen — otherwise the
  // first transition fires before anyone is looking and goes unnoticed.
  // Observe-once (disconnect after first entry): re-arming on every scroll
  // crossing resets the 1.6s first-flip timer and leaves the dot stuck in
  // whatever state the teardown caught (review finding).
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setInView(true);
          observer.disconnect();
        }
      },
      { threshold: 0.5 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!inView) return;
    // first flip soon after it's visible, then a slower steady loop
    const first = setTimeout(() => setVerified(true), 1600);
    const interval = setInterval(() => setVerified((v) => !v), 3500);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [inView]);

  return { verified, ref };
}
