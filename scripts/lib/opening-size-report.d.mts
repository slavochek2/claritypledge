export const LOW_ROOM_BYTES: number;
export function readResult(path: string | undefined): { total: number; limit: number } | null;
export function openingSizeReport(build: string, path?: string): { lines: string[]; warn: boolean };
