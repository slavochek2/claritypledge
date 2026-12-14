/**
 * @file cdp-window.ts
 * @description P1847: a Chromium whose windows can really be hidden. Playwright reports every page it drives as visible
 * (it turns focus emulation on), so a page under Playwright can only pretend to be hidden. This drives Chromium over the
 * DevTools protocol directly: minimising a window, or putting another tab in front, gives the page the browser's own
 * `visibilityState === 'hidden'`. Headless, so no window opens on the machine's screen.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

type Json = Record<string, unknown>;
interface Reply { id?: number; method?: string; params?: Json; result?: Json; error?: { message: string }; sessionId?: string }

export interface SentRequest { at: number; method: string; path: string }

export class CdpBrowser {
  private next = 0;
  private waiting = new Map<number, (r: Reply) => void>();
  private listeners = new Map<string, (r: Reply) => void>();
  private constructor(private proc: ChildProcess, private ws: WebSocket, private dir: string) {
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as Reply;
      if (m.id !== undefined) {
        this.waiting.get(m.id)?.(m);
        this.waiting.delete(m.id);
      } else if (m.sessionId) this.listeners.get(m.sessionId)?.(m);
    };
  }

  static async launch(executable: string): Promise<CdpBrowser> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-window-'));
    const proc = spawn(executable, [
      '--headless=new', '--use-mock-keychain', '--password-store=basic', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check',
      '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required',
      'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    try {
      return new CdpBrowser(proc, await CdpBrowser.connect(proc), dir);
    } catch (e) {
      proc.kill('SIGKILL');
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      throw e;
    }
  }

  private static async connect(proc: ChildProcess): Promise<WebSocket> {
    const url = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('cdp-window: Chromium gave no DevTools address in 30 s')), 30_000);
      proc.once('error', reject);
      let text = '';
      proc.stderr?.on('data', (d: Buffer) => {
        text += d.toString();
        const m = /DevTools listening on (ws:\/\/\S+)/.exec(text);
        if (m) { clearTimeout(timer); resolve(m[1]); }
      });
    });
    const ws = new WebSocket(url);
    await new Promise<void>((resolve, reject) => { ws.onopen = () => resolve(); ws.onerror = () => reject(new Error('cdp-window: no connection')); });
    return ws;
  }

  async send<T = Json>(method: string, params: Json = {}, sessionId?: string): Promise<T> {
    const id = ++this.next;
    const reply = await new Promise<Reply>((resolve) => {
      this.waiting.set(id, resolve);
      this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
    if (reply.error) throw new Error(`cdp-window ${method}: ${reply.error.message}`);
    return reply.result as T;
  }

  /** A window of its own in a profile of its own (its own storage), with `storage` written before the app's first script. */
  async openWindow(url: string, storage: Record<string, string>): Promise<CdpWindow> {
    const { browserContextId } = await this.send<{ browserContextId: string }>('Target.createBrowserContext');
    const { targetId } = await this.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank', browserContextId, newWindow: true, width: 1280, height: 800 });
    const { sessionId } = await this.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
    const win = new CdpWindow(this, targetId, sessionId, browserContextId);
    this.listeners.set(sessionId, (r) => win.onEvent(r));
    await this.send('Network.enable', {}, sessionId);
    await this.send('Page.enable', {}, sessionId);
    const source = `for (const [k, v] of Object.entries(${JSON.stringify(storage)})) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);`;
    await this.send('Page.addScriptToEvaluateOnNewDocument', { source }, sessionId);
    await this.send('Page.navigate', { url }, sessionId);
    return win;
  }

  async close(): Promise<void> {
    this.ws.close();
    if (this.proc.exitCode === null && this.proc.signalCode === null) {
      const gone = new Promise<void>((r) => this.proc.once('exit', () => r()));
      this.proc.kill();
      const force = setTimeout(() => this.proc.kill('SIGKILL'), 5000);
      await gone;
      clearTimeout(force);
    }
    fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

export class CdpWindow {
  /** Every request the page sent, preflights left out. */
  readonly requests: SentRequest[] = [];
  private cover: string | null = null;
  constructor(private b: CdpBrowser, private targetId: string, private sessionId: string, private contextId: string) {}

  onEvent(r: Reply) {
    if (r.method !== 'Network.requestWillBeSent') return;
    const q = (r.params as { request: { url: string; method: string } }).request;
    if (q.method === 'OPTIONS' || !q.url.startsWith('http')) return;
    this.requests.push({ at: Date.now(), method: q.method, path: new URL(q.url).pathname });
  }

  async eval<T>(expression: string): Promise<T> {
    const r = await this.b.send<{ result: { value: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>(
      'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }, this.sessionId);
    if (r.exceptionDetails) throw new Error(`page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  }

  visibility = () => this.eval<string>('document.visibilityState');
  has = (testId: string) => this.eval<boolean>(`!!document.querySelector('[data-testid="${testId}"]')`);

  async until(what: string, expression: string, ms: number): Promise<number> {
    const start = Date.now();
    for (;;) {
      if (await this.eval<boolean>(expression).catch(() => false)) return Date.now() - start;
      if (Date.now() - start > ms) throw new Error(`not within ${ms} ms: ${what}. The page: ${await this.describe()}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  async click(testId: string, ms = 30_000): Promise<void> {
    const q = `document.querySelector('[data-testid="${testId}"]')`;
    await this.until(`${testId} on screen`, `!!${q} && !${q}.disabled`, ms);
    await this.eval(`${q}.click()`);
  }

  /** What the page shows, for a failure's message. */
  describe = () => this.eval<string>(`location.pathname + ' | ' + document.visibilityState + ' | ' + document.body.innerText.replace(/\\s+/g, ' ').slice(0, 300)`).catch(() => 'the page did not answer');

  /** Really hidden: the window is minimised. */
  async minimise(): Promise<void> {
    await this.setState('minimized');
    await this.until('the page hidden', `document.visibilityState === 'hidden'`, 5000);
  }

  async restore(): Promise<void> {
    await this.setState('normal');
    await this.until('the page visible', `document.visibilityState === 'visible'`, 5000);
  }

  /** Really hidden: another tab of the same window is in front. */
  async coverWithTab(): Promise<void> {
    this.cover = (await this.b.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank', browserContextId: this.contextId })).targetId;
    await this.until('the page hidden', `document.visibilityState === 'hidden'`, 5000);
  }

  async uncover(): Promise<void> {
    if (this.cover) await this.b.send('Target.closeTarget', { targetId: this.cover });
    this.cover = null;
    await this.b.send('Target.activateTarget', { targetId: this.targetId });
    await this.until('the page visible', `document.visibilityState === 'visible'`, 5000);
  }

  private async setState(windowState: 'minimized' | 'normal') {
    const { windowId } = await this.b.send<{ windowId: number }>('Browser.getWindowForTarget', { targetId: this.targetId });
    await this.b.send('Browser.setWindowBounds', { windowId, bounds: { windowState } });
  }
}
