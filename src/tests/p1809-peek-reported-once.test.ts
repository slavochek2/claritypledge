/** P1809 review round 12: the waiting screen reads the meeting every 4 s; a lasting failure is reported once per link (P1730). */
import { expect, it, vi } from 'vitest';

const sb = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: sb }));
const log = vi.hoisted(() => ({ logDbError: vi.fn(), throwDbError: vi.fn((what: string, e: unknown, m: string) => { log.logDbError(what, e); throw new Error(m); }) }));
vi.mock('@/app/data/db-error-logger', () => log);

import { peekMeeting } from '@/app/data/meeting-service';

const read = (code: string) => expect(peekMeeting(code)).rejects.toThrow("Couldn't reach the meeting");

it('a lasting failure is reported once per link; one the logger did not report does not use that up', async () => {
  sb.rpc.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'broken' } });
  log.logDbError.mockReturnValueOnce(false).mockReturnValue(true);
  await read('a'); // a network blip: not reported
  await read('a');
  await read('a');
  await read('a');
  expect(log.logDbError).toHaveBeenCalledTimes(2);
  await read('b');
  expect(log.logDbError).toHaveBeenCalledTimes(3);
});
