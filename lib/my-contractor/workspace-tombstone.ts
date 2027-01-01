export type WorkspaceTombstone = {
  deleted: true;
  deletedAt: string;
  owner: string;
  saved: [];
  projectsStore: { version: 1; projects: []; watches: []; alerts: []; analyses: [] };
  passports: [];
  updatedAt: string;
};

export function isWorkspaceTombstone(payload: unknown): payload is WorkspaceTombstone {
  if (!payload || typeof payload !== "object") return false;
  const value = payload as { deleted?: unknown; deletedAt?: unknown };
  return (
    value.deleted === true && typeof value.deletedAt === "string" && value.deletedAt.length > 0
  );
}

export function rowIsDeleted(
  row: {
    payload?: unknown;
    deleted_at?: string | null;
  } | null,
): boolean {
  if (!row) return false;
  return Boolean(row.deleted_at) || isWorkspaceTombstone(row.payload);
}
