import '@testing-library/jest-dom';
import { afterEach, vi } from 'vitest';
import { clearListReturnCache } from '@/lib/list-return-cache';
import { __savedPositionsForTest } from '@/lib/scroll-positions';
import { __returnStateForTest } from '@/lib/return-state';
import { clearCallPanelMemory } from '@/app/components/calls/call-panel-memory';

// P1364: the Back caches are module state by design (a module Map, per the spec). A
// MemoryRouter's first render is a POP — the navigation the list cache serves — so without a
// reset one test's rows would be served to the next test's page. Isolation, not behaviour.
afterEach(() => {
  clearCallPanelMemory(); // P1725: the call screen's side panel is kept per call across a minimise
  clearListReturnCache();
  __savedPositionsForTest().clear();
  __returnStateForTest().clear();
});

// P1875: a point card watches its point in the live positions store, which opens a Realtime channel a moment later. Many tests mock
// supabase without working realtime; one still running when the store subscribes (it depends on machine load) threw from a timer, and
// the run exited 1 with every test passing. Here such a test gets an inert channel instead, as if the store had never joined: no reads,
// nothing thrown. A mock WITH realtime still gets the real subscription, any other error is rethrown, and the check is made on every
// call because a test may change its mock after import. A test file that mocks this service itself replaces this mock.
vi.mock('@/app/data/live-point-positions-service', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/app/data/live-point-positions-service')>();
  // A realtime-less mock fails one of two ways: a TypeError on a missing function, or vitest refusing a missing `supabase` export.
  const noRealtime = (e: unknown) => e instanceof TypeError || /No "supabase" export is defined on the .* mock/.test(String(e));
  const guarded = (call: () => void) => {
    try {
      call();
    } catch (e) {
      if (!noRealtime(e)) throw e;
    }
  };
  return {
    ...real,
    subscribeToPositions: (...args: Parameters<typeof real.subscribeToPositions>) => {
      let stop: () => void = () => undefined;
      guarded(() => {
        stop = real.subscribeToPositions(...args);
      });
      return () => guarded(stop);
    },
  };
});

// Mock react-helmet-async to prevent "Cannot read properties of undefined (reading 'add')" errors
// This happens because Helmet requires HelmetProvider context which isn't present in isolated tests
vi.mock('react-helmet-async', () => ({
  Helmet: ({ children }: { children?: React.ReactNode }) => children,
  HelmetProvider: ({ children }: { children: React.ReactNode }) => children,
}));


// Mock IntersectionObserver
class IntersectionObserverMock {
  readonly root: Element | null = null;
  readonly rootMargin: string = '';
  readonly thresholds: ReadonlyArray<number> = [];

  disconnect = vi.fn();
  observe = vi.fn();
  takeRecords = vi.fn();
  unobserve = vi.fn();
}

vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);

// Mock ResizeObserver (not available in JSDOM)
class ResizeObserverMock {
  disconnect = vi.fn();
  observe = vi.fn();
  unobserve = vi.fn();
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);

// Mock window.matchMedia
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation(query => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(), // deprecated
    removeListener: vi.fn(), // deprecated
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

// Mock window.scrollTo
window.scrollTo = vi.fn();

// Mock HTMLElement.prototype.scrollTo for carousel tests
HTMLElement.prototype.scrollTo = vi.fn();

// Mock localStorage (jsdom's implementation can be incomplete)
const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] || null,
    setItem: (key: string, value: string) => { store[key] = value; },
    removeItem: (key: string) => { Reflect.deleteProperty(store, key); },
    clear: () => { store = {}; },
    get length() { return Object.keys(store).length; },
    key: (index: number) => Object.keys(store)[index] || null,
  };
})();
Object.defineProperty(window, 'localStorage', { value: localStorageMock });
