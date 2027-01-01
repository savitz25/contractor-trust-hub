import { isOpaqueAccountId } from "@/lib/my-contractor/device-partition";

export const ACCOUNT_OWNED_TABLES = ["my_contractor_workspaces"] as const;

export function assertCallerId(userId: string): string {
  if (!isOpaqueAccountId(userId)) throw new Error("account_id_rejected");
  return userId;
}

export function callerOwnedRows<T extends { user_id?: string | null }>(
  rows: readonly T[],
  callerId: string,
): T[] {
  if (!isOpaqueAccountId(callerId)) return [];
  return rows.filter((row) => row.user_id === callerId);
}

export function firstExportReadError(
  reads: Array<{ label: string; error?: { message?: string; code?: string } | null }>,
): Error | null {
  for (const read of reads) {
    if (!read.error) continue;
    if (read.error.code === "42P01" || read.error.code === "PGRST205") {
      return null;
    }
    return new Error("export_read_failed");
  }
  return null;
}
