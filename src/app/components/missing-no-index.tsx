import { useLanguage } from "@/i18n/use-language";
import { useEffect, useState } from "react";
import { confirmMissing, type MissingKind } from "@/app/data/confirm-missing";
import { NoIndex } from "./no-index";

/** Rendered inside a "not found" view. Asks the database once and marks the page noindex only
 *  when it confirms the thing does not exist; an error or an offline answer marks nothing. */
export function MissingNoIndex({ kind, id }: { kind: MissingKind; id: string | undefined }) {
  useLanguage();
  const key = id ? `${kind}:${id}` : null;
  const [confirmed, setConfirmed] = useState<string | null>(null);

  useEffect(() => {
    if (!id || !key) return;
    let cancelled = false;
    void confirmMissing(kind, id).then((missing) => {
      if (!cancelled && missing) setConfirmed(key);
    });
    return () => {
      cancelled = true;
      // Coming back to this id asks again: an old answer must not outlive a failed check.
      setConfirmed(null);
    };
  }, [kind, id, key]);

  // An answer is only ever shown for the id it was asked about.
  return key !== null && confirmed === key ? <NoIndex /> : null;
}
