"use client";

import type { AccountHeaderModel, AccountHeaderVariant } from "@/lib/my-contractor/account-header";

export function AccountHeaderChip({
  model,
  variant,
  onNavigate,
}: {
  model: AccountHeaderModel;
  variant: AccountHeaderVariant;
  onNavigate?: () => void;
}) {
  const className =
    variant === "drawer"
      ? "th-drawer-link"
      : variant === "mobile"
        ? "th-btn-secondary min-h-11 shrink-0 !h-11 !gap-1 !px-1.5 !text-xs"
        : "th-btn-secondary shrink-0 whitespace-nowrap";
  return (
    <a
      href={model.href}
      className={className}
      data-account-state={model.state}
      data-account-variant={variant}
      data-mth-account-entry={model.state === "signed-in" ? "my-hub" : "sign-in"}
      aria-label={model.ariaLabel}
      onClick={onNavigate}
    >
      {model.initials ? (
        <span
          aria-hidden="true"
          className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-[#0F2744] px-1 text-[11px] font-semibold text-white"
        >
          {model.initials}
        </span>
      ) : null}
      <span>{model.label}</span>
    </a>
  );
}
