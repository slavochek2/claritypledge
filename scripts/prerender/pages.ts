/** The pages whose filled copy the build makes. vercel.json carries one rewrite per entry
 *  (src/tests/p1765-vercel-and-pwa.test.tsx keeps the two lists equal). */
export const FILLED_PAGE_PATHS = [
  '/builders',
  '/communities',
  '/hiring',
  '/founder',
  '/coach',
  '/manifesto',
  '/about',
  '/pricing',
  '/cm',
] as const;

export const FILLED_DIR = 'filled';

export function filledName(path: string): string {
  return path.replace(/^\//, '');
}

export function filledFile(path: string): string {
  return `/${FILLED_DIR}/${filledName(path)}.html`;
}
