"use client";

import { useEffect, useState } from "react";
import {
  contractorAccountActivityAction,
  deleteContractorAccountAction,
  exportContractorAccountAction,
} from "@/actions/account";
import {
  presentContractorAccountActivity,
  type ActivityMetric,
} from "@/lib/my-contractor/account-activity";
import { rememberReleasedAccount } from "@/lib/my-contractor/account-tab";
import { clearAccountPartition, isOpaqueAccountId } from "@/lib/my-contractor/device-partition";
import { runContractorAccountDelete } from "@/lib/my-contractor/account-delete-flow";
import { loadState } from "@/lib/my-contractor/storage";
import {
  markWorkspaceDeletionSeen,
  readWorkspaceGeneration,
  workspaceDeletionSeen,
} from "@/lib/my-contractor/workspace-generation";
import { recreateMyContractorWorkspace } from "@/lib/my-contractor/sync";
import { useMyContractor } from "@/components/my-contractor/my-contractor-provider";

export function AccountControls() {
  const { user } = useMyContractor();
  const accountId = isOpaqueAccountId(user?.id) ? user.id : null;
  const [armed, setArmed] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<ActivityMetric[] | null>(null);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    void contractorAccountActivityAction(accountId).then((result) => {
      if (cancelled) return;
      setMetrics(presentContractorAccountActivity(result.ok ? result.counts : null));
    });
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  if (!accountId) return null;

  async function onExport() {
    if (!accountId) return;
    const cloud = await exportContractorAccountAction(accountId);
    const body = {
      exportedAt: new Date().toISOString(),
      local: loadState(),
      cloud,
    };
    const blob = new Blob([JSON.stringify(body, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "my-contractor-account.json";
    link.click();
    URL.revokeObjectURL(url);
    setMessage(
      cloud.ok ? "Export downloaded for this account." : "Export saved this device copy only.",
    );
  }

  async function onDelete() {
    if (!accountId) return;
    try {
      const result = await runContractorAccountDelete(() => deleteContractorAccountAction(accountId));
      if (!result.ok) {
        if (result.error === "delete_partial") {
          markWorkspaceDeletionSeen(accountId, readWorkspaceGeneration(accountId) + 1);
          clearAccountPartition(localStorage, accountId);
          window.dispatchEvent(new Event("cth-my-contractor-store"));
          setMessage(
            "Deletion was only partly completed. Cloud research was cleared, and the account was not fully deleted.",
          );
        } else {
          setMessage("This account was not deleted.");
        }
        setArmed(false);
        return;
      }
      rememberReleasedAccount(accountId);
      clearAccountPartition(localStorage, accountId);
      window.dispatchEvent(new Event("cth-my-contractor-store"));
      setArmed(false);
      setMessage("Research for this account was deleted on this device.");
      setMetrics(presentContractorAccountActivity(null));
    } catch {
      setMessage("This account was not deleted.");
      setArmed(false);
    }
  }

  async function onRecreate() {
    if (!accountId) return;
    const result = await recreateMyContractorWorkspace(accountId);
    setMessage(
      result === "ok"
        ? "A new workspace was started for this account."
        : "A new workspace was not started.",
    );
  }

  return (
    <section className="mt-8 rounded-xl border border-[var(--border)] bg-white p-4" aria-label="Contractor account">
      <h2 className="text-lg font-semibold text-[var(--text)]">This Contractor account</h2>
      <p className="mt-1 text-sm text-[var(--muted)]">
        Export and delete apply to the signed-in account. Guest research on this device stays in
        place.
      </p>
      {metrics ? (
        <ul className="mt-3 space-y-1 text-sm text-[var(--muted)]">
          {metrics.map((metric) => (
            <li key={metric.id}>
              {metric.label}: {metric.status === "counted" ? metric.value : "Unavailable"}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-semibold"
          type="button"
          onClick={() => void onExport()}
        >
          Export account
        </button>
        {workspaceDeletionSeen(accountId) ? (
          <button
            className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-semibold"
            type="button"
            onClick={() => void onRecreate()}
          >
            Start a new workspace
          </button>
        ) : null}
        {armed ? (
          <button
            className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-semibold"
            type="button"
            onClick={() => void onDelete()}
          >
            Confirm delete
          </button>
        ) : (
          <button
            className="rounded-lg px-3 py-2 text-sm font-medium text-[var(--muted)]"
            type="button"
            onClick={() => setArmed(true)}
          >
            Delete account research
          </button>
        )}
      </div>
      {message ? (
        <p className="mt-3 text-sm text-[var(--text)]" role="status">
          {message}
        </p>
      ) : null}
    </section>
  );
}
