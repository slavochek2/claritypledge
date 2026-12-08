import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { CalibrationResult } from '@/app/types';

const mockSelect = vi.fn();
const mockRpc = vi.fn();
const mockFrom = vi.fn(() => ({
  select: mockSelect,
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (_table: string) => mockFrom(_table),
    rpc: (fn: string, params: Record<string, unknown>) => mockRpc(fn, params),
    auth: { getUser: vi.fn() },
  },
}));

describe('P826: calibration listener-only threshold', () => {
  let getCalibration: (userId: string) => Promise<CalibrationResult>;

  beforeEach(async () => {
    vi.clearAllMocks();
    // Reset module so mock is fresh for each test
    vi.resetModules();
    const module = await import('@/app/data/calibration-service-real');
    getCalibration = module.realCalibrationService.getCalibration;
  });

  it('returns insufficient when user has >= 5 total sessions but 0 as listener (speaker-only)', async () => {
    // User has 5 sessions in profile counter (all as speaker), 0 as listener
    mockSelect.mockReturnValueOnce({
      eq: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({
          data: { ears_count: 3, verification_session_count: 5 },
          error: null,
        }),
      }),
    });
    // 0 counted listener records, 5 speaker records (the server's averages: (7+8+6+9+7)/5, (8+9+7+8+6)/5)
    mockRpc.mockResolvedValueOnce({
      data: [
        {
          listener_count: 0,
          speaker_count: 5,
          listener_partner_avg: null,
          listener_self_avg: null,
          speaker_given_avg: 7.4,
          speaker_partner_self_avg: 7.6,
        },
      ],
      error: null,
    });

    const result = await getCalibration('speaker-only-user');

    // Bug: before fix this is 'sufficient' because verification_session_count >= 5
    expect(result.status).toBe('insufficient');
    expect(result.sessionsCompleted).toBe(0);
  });

  it('returns sufficient with listener-only session count when user has >= 5 listener sessions', async () => {
    mockSelect.mockReturnValueOnce({
      eq: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({
          data: { ears_count: 3, verification_session_count: 8 },
          error: null,
        }),
      }),
    });
    // 5 counted listener records ((7+8+6+9+7)/5, (8+7+6+9+8)/5), 3 speaker records (averages null below 5)
    mockRpc.mockResolvedValueOnce({
      data: [
        {
          listener_count: 5,
          speaker_count: 3,
          listener_partner_avg: 7.4,
          listener_self_avg: 7.6,
          speaker_given_avg: null,
          speaker_partner_self_avg: null,
        },
      ],
      error: null,
    });

    const result = await getCalibration('real-listener-user');

    expect(result.status).toBe('sufficient');
    // sessionsCompleted reflects listener count specifically, not total
    expect(result.sessionsCompleted).toBe(5);
  });
});
