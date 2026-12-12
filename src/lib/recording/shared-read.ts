/**
 * @file shared-read.ts
 * @description P1799: one read at a time. Asked for while one is out, it reads once more after it (shared by all who ask
 * meanwhile): the read that is out may predate the press or the nudge that asks.
 */
export function sharedRead(read: () => Promise<void>): () => Promise<void> {
  let reading: Promise<void> | null = null;
  let again = false;
  const run = async () => {
    do {
      again = false;
      await read();
    } while (again);
  };
  return () => {
    if (reading) again = true;
    else reading = run().finally(() => { reading = null; });
    return reading;
  };
}
