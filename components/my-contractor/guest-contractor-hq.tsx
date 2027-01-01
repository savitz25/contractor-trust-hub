"use client";

import { FormEvent, useState } from "react";
import { AccountControls } from "@/components/my-contractor/account-controls";
import { useMyContractor } from "@/components/my-contractor/my-contractor-provider";
import { workspaceStorageCopy } from "@/lib/my-contractor/sync-status";

export function GuestContractorHq() {
  const { user, loading, configured, missingEnv, workspaceStorage, signOutLocal } = useMyContractor();
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState<string | null>(
    configured
      ? null
      : `Signed-in accounts need ${missingEnv.join(", ") || "NEXT_PUBLIC_SUPABASE_URL"}. Guest research stays on this device.`,
  );

  async function onMagicLink(event: FormEvent) {
    event.preventDefault();
    const response = await fetch("/api/my-contractor/magic-link", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, next: "/my-contractor" }),
    });
    const body = (await response.json()) as { error?: string; missingEnv?: string[] };
    if (!response.ok) {
      setMessage(
        body.missingEnv?.length
          ? `Sign-in needs ${body.missingEnv.join(", ")}.`
          : (body.error ?? "Could not send the sign-in link."),
      );
      return;
    }
    setMessage("Check your email for the sign-in link.");
  }

  return (
    <section className="mt-6 rounded-xl border border-[var(--border)] bg-white p-4" data-my-contractor-account="true">
      <h2 className="text-sm font-semibold text-[var(--text)]">Save to your account</h2>
      <p className="mt-1 text-sm leading-relaxed text-[var(--muted)]">
        {loading
          ? "Checking this browser for a signed-in account."
          : user
            ? "Signed in. Saves and projects for this account stay available on this device."
            : "Guest mode. Saves and projects stay on this device."}
      </p>
      <p className="mt-1 text-xs text-[var(--muted)]">
        {workspaceStorageCopy(workspaceStorage.syncStatus, Boolean(user))}
      </p>
      {!configured ? (
        <p className="mt-2 text-sm text-[var(--muted)]" role="status">
          Guest mode is on because these environment names are missing:{" "}
          {missingEnv.join(", ") || "NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY"}.
        </p>
      ) : null}
      {user ? (
        <>
          <AccountControls />
          <button
            className="mt-3 rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-semibold"
            type="button"
            onClick={() => void signOutLocal()}
          >
            Sign out
          </button>
        </>
      ) : (
        <form className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]" onSubmit={(event) => void onMagicLink(event)}>
          <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-[var(--muted)]">
            Email
            <input
              id="contractor-account-email"
              className="mt-1.5 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-normal normal-case tracking-normal"
              name="email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <button
            className="self-end rounded-xl bg-[var(--navy)] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
            type="submit"
            disabled={!configured}
          >
            Email a sign-in link
          </button>
        </form>
      )}
      {message ? (
        <p className="mt-3 text-sm text-[var(--text)]" role="status">
          {message}
        </p>
      ) : null}
    </section>
  );
}
