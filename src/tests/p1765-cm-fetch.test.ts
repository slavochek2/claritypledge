/**
 * P1765: the build reads the calendar once, with a total time limit and a size cap. A calendar
 * that hangs, errors, is broken or truncated must make the read throw (the build then leaves /cm
 * as the plain frame). Runs against a real local HTTP server.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { calendarUrl, fetchCalendar, readSampleCalendar, SAMPLE_NOW_MS } from '../../scripts/prerender/cm-fetch';
import { parseCmEvents } from '../../scripts/prerender/cm-events';

const GOOD = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n';
let server: http.Server;
let base: string;
const open: http.ServerResponse[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    open.push(res);
    switch (req.url) {
      case '/ok':
        res.writeHead(200, { 'Content-Type': 'text/calendar' });
        res.end(GOOD);
        break;
      case '/hang-headers':
        break; // never answers
      case '/hang-body':
        res.writeHead(200);
        res.write('BEGIN:VCALENDAR\r\n'); // then silence
        break;
      case '/slow-drip': {
        res.writeHead(200);
        const t = setInterval(() => res.write('X-LINE:1\r\n'), 20);
        res.on('close', () => clearInterval(t));
        break;
      }
      case '/500':
        res.writeHead(500);
        res.end('boom');
        break;
      case '/broken':
        res.writeHead(200);
        res.end('<html>this is not a calendar</html>');
        break;
      case '/truncated':
        res.writeHead(200);
        res.end('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:cut off');
        break;
      case '/big':
        res.writeHead(200);
        res.end(`BEGIN:VCALENDAR\r\n${'A'.repeat(5000)}\r\nEND:VCALENDAR`);
        break;
      case '/junk-around':
        res.writeHead(200);
        res.end('<html>BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR</html>');
        break;
      case '/two-calendars':
        res.writeHead(200);
        res.end(`${GOOD}${GOOD}`);
        break;
      case '/mismatched':
        res.writeHead(200);
        res.end('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nEND:VALARM\r\nEND:VCALENDAR\r\n');
        break;
      default:
        res.writeHead(404);
        res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  open.forEach((r) => r.destroy());
  await new Promise<void>((r) => server.close(() => r()));
});

describe('reading the calendar', () => {
  it('returns the text of a good calendar', async () => {
    expect(await fetchCalendar(`${base}/ok`)).toBe(GOOD);
  });

  it('gives up on a server that never answers', async () => {
    const t0 = Date.now();
    await expect(fetchCalendar(`${base}/hang-headers`, { timeoutMs: 150 })).rejects.toThrow(/longer than 150/);
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('gives up on a body that stops arriving', async () => {
    await expect(fetchCalendar(`${base}/hang-body`, { timeoutMs: 150 })).rejects.toThrow();
  });

  it('the limit covers the whole body, not just the connection', async () => {
    const t0 = Date.now();
    await expect(fetchCalendar(`${base}/slow-drip`, { timeoutMs: 200, maxBytes: 10 ** 9 })).rejects.toThrow(/longer than 200/);
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('rejects a 500', async () => {
    await expect(fetchCalendar(`${base}/500`)).rejects.toThrow(/500/);
  });

  it('rejects an answer that is not a calendar, and a truncated one', async () => {
    await expect(fetchCalendar(`${base}/broken`)).rejects.toThrow(/not a calendar/);
    await expect(fetchCalendar(`${base}/truncated`)).rejects.toThrow(/not a calendar/);
  });

  it('rejects text that only contains the two words, and a calendar whose structure is wrong', async () => {
    for (const route of ['/junk-around', '/two-calendars', '/mismatched']) {
      await expect(fetchCalendar(`${base}${route}`), route).rejects.toThrow(/not a calendar/);
    }
  });

  it('rejects a body over the size cap', async () => {
    await expect(fetchCalendar(`${base}/big`, { maxBytes: 1000 })).rejects.toThrow(/limit/);
  });

  it('rejects a connection that cannot be made', async () => {
    await expect(fetchCalendar('http://127.0.0.1:1/x', { timeoutMs: 500 })).rejects.toThrow();
  });
});

describe('the production address and the sample', () => {
  it('builds the public iCal address from the calendar id', () => {
    expect(calendarUrl('abc@group.calendar.google.com')).toBe(
      'https://calendar.google.com/calendar/ical/abc%40group.calendar.google.com/public/basic.ics',
    );
  });

  it('the saved sample parses to three obviously fake events with a fixed clock', () => {
    const events = parseCmEvents(readSampleCalendar(), SAMPLE_NOW_MS);
    expect(events.map((e) => e.title)).toEqual(['Sample event one', 'Sample event two', 'Sample event three']);
    expect(events.every((e) => e.link.startsWith('https://todo.today/chiang-mai/2026/01/'))).toBe(true);
  });
});
