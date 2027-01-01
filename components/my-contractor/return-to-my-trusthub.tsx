"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { safeCentralReturn } from "@/lib/my-contractor/central-return";

const MEMORY_KEY = "cth-central-return";

function rememberedReturn(): string | null {
  try {
    return safeCentralReturn(sessionStorage.getItem(MEMORY_KEY));
  } catch {
    return null;
  }
}

export function ReturnToMyTrustHub() {
  const params = useSearchParams();
  const fromQuery = safeCentralReturn(params.get("mth_return"));
  const remembered = useSyncExternalStore(
    () => () => {},
    rememberedReturn,
    () => null,
  );

  useEffect(() => {
    if (!fromQuery) return;
    try {
      sessionStorage.setItem(MEMORY_KEY, fromQuery);
    } catch {
      // The current view still uses the query value.
    }
  }, [fromQuery]);

  const href = fromQuery ?? remembered;
  if (!href) return null;
  return (
    <a href={href} className="mt-4 inline-flex text-sm font-semibold text-[var(--navy)]">
      Return to My TrustHub
    </a>
  );
}
