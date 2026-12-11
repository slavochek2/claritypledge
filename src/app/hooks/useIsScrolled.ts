import { useEffect, useState } from "react";

/** True once the page has scrolled past `threshold` px. Moved out of SimpleNavigation (P1828, size limit). */
export function useIsScrolled(threshold = 20): boolean {
  const [isScrolled, setIsScrolled] = useState(false);
  useEffect(() => {
    const handleScroll = () => setIsScrolled(window.scrollY > threshold);
    handleScroll(); // a page restored mid-scroll starts in the right state
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, [threshold]);
  return isScrolled;
}
