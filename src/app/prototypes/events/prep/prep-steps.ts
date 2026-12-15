/**
 * @file prep-steps.ts
 * @description The prep plan's step names, apart from the plan builder (prep-plan.ts). The series recipes need only these,
 * and the builder pulls in the meeting terms text, which would otherwise ride along into the file every opening
 * downloads (P1587).
 */
import type { PrepStepKey } from '@/app/data/event-prep-service';

/** The steps after the plan screen, in order. */
export type PlanStep = Exclude<PrepStepKey, 'plan'>;
export const ALL_STEPS: PlanStep[] = ['welcome', 'story', 'game', 'principle', 'cmp7', 'stake', 'research'];
