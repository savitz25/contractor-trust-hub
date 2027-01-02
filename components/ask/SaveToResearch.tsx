"use client";

import React, { useEffect, useState } from "react";
import { watchContractor, unwatchContractor, loadStore } from "@/lib/projects/store";

/** Search-result Watch. Uses the same Watch list as the profile Watch control.
 *  A Save is a separate Saved contractors action and is not started here. */
export function SaveToResearch({
  slug,
  name,
  licenseKey,
  licenseStatus,
}: {
  slug: string;
  name: string;
  licenseKey?: string | null;
  licenseStatus?: string | null;
}) {
  const [watching, setWatching] = useState(false);

  useEffect(() => {
    const sync = () => setWatching(loadStore().watches.some((w) => w.slug === slug));
    sync();
    window.addEventListener("cth-projects-change", sync);
    return () => window.removeEventListener("cth-projects-change", sync);
  }, [slug]);

  return (
    <button
      type="button"
      className="cth-result-secondary"
      data-search-action="save"
      aria-pressed={watching}
      aria-label={
        watching
          ? `Stop watching ${name}. Currently saved on this device.`
          : `Watch ${name}. Save on this device to re-check later.`
      }
      onClick={() => {
        if (watching) unwatchContractor(slug);
        else watchContractor({ slug, name, licenseKey, licenseStatus });
        setWatching(loadStore().watches.some((w) => w.slug === slug));
      }}
    >
      {watching ? "Watching" : "Watch this contractor"}
    </button>
  );
}
