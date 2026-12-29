/**
 * @file filled-head-cleanup.tsx
 * @description P1765: a page the build filled in carries that page's head. When the visitor moves
 * to another address, those values must go even if the next page has no SEO of its own.
 * Renders nothing; lives inside the router.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { clearFilledHead } from '@/app/components/seo-head';

export function FilledHeadCleanup() {
  useLanguage();
  const { pathname } = useLocation();
  const first = useRef(pathname);
  useEffect(() => {
    if (pathname !== first.current) clearFilledHead();
  }, [pathname]);
  return null;
}
