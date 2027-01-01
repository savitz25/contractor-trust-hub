export type ActivityMetric =
  | { id: string; label: string; status: "counted"; value: number }
  | { id: string; label: string; status: "unavailable"; reason: string };

export type ContractorAccountCounts = {
  saved: number | null;
  projects: number | null;
};

const UNAVAILABLE =
  "This count is hidden because the account read did not succeed. It is not zero.";

export function presentContractorAccountActivity(
  counts: ContractorAccountCounts | null,
): ActivityMetric[] {
  const source = counts ?? { saved: null, projects: null };
  return [
    metric("saved", "Saved contractors in this Contractor account", source.saved),
    metric("projects", "Projects in this Contractor account", source.projects),
    {
      id: "device",
      label: "Research stored on this device",
      status: "unavailable",
      reason: "Guest research stays on this device. It is not added to the account numbers.",
    },
  ];
}

function metric(id: string, label: string, value: number | null): ActivityMetric {
  if (typeof value === "number") return { id, label, status: "counted", value };
  return { id, label, status: "unavailable", reason: UNAVAILABLE };
}

export function countsFromWorkspace(payload: unknown): ContractorAccountCounts | null {
  if (!payload || typeof payload !== "object") return null;
  const value = payload as { saved?: unknown; projectsStore?: { projects?: unknown } };
  return {
    saved: Array.isArray(value.saved) ? value.saved.length : null,
    projects: Array.isArray(value.projectsStore?.projects) ? value.projectsStore.projects.length : null,
  };
}
