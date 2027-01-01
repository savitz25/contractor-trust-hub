"use client";

export function AuthCallbackError({ failed }: { failed: boolean }) {
  if (!failed) return null;
  return (
    <div className="mt-6 rounded-xl border border-[var(--border)] bg-white p-4" role="alert">
      <h2 className="text-sm font-semibold text-[var(--text)]">Sign-in did not complete</h2>
      <p className="mt-1 text-sm text-[var(--muted)]">
        The sign-in link is invalid or expired. Request a new link to continue. Guest research on
        this device is unchanged.
      </p>
      <p className="mt-3">
        <a
          className="text-sm font-semibold text-[var(--navy)]"
          href="#contractor-account-email"
          onClick={(event) => {
            const field = document.getElementById("contractor-account-email");
            if (!(field instanceof HTMLElement)) return;
            event.preventDefault();
            if (typeof field.scrollIntoView === "function") {
              field.scrollIntoView({ block: "center" });
            }
            field.focus();
          }}
        >
          Request a new sign-in link
        </a>
      </p>
    </div>
  );
}
