import { useEffect } from "react";
import { useLocation } from "react-router-dom";

/** Calls `close(false)` whenever the route changes (bottom nav, back button, page links). Moved out of SimpleNavigation (P1828, size limit). */
export function useCloseOnRouteChange(close: (open: false) => void): void {
  const { pathname } = useLocation();
  useEffect(() => {
    close(false);
  }, [pathname, close]);
}
