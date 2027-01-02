/**
 * Signed-in header shows initials and My Hub.
 * Signed-out shows Sign in, with no initials.
 * Pending is the gap before the session reader finishes.
 */

export const ASK_ACCOUNT_HOME = "https://www.asktrusthub.com/my";
export const ASK_SIGN_IN = "https://www.asktrusthub.com/my/sign-in";

export type AccountHeaderState = "pending" | "signed-out" | "signed-in";
export type AccountHeaderVariant = "full" | "mobile" | "drawer";

export type AccountHeaderModel = {
  state: AccountHeaderState;
  label: "My Hub" | "Sign in";
  initials: string | null;
  href: string;
  ariaLabel: string;
};

function emailLocal(email: string | null): string {
  if (!email) return "";
  const at = email.indexOf("@");
  return (at > 0 ? email.slice(0, at) : email).trim();
}

export function accountInitials(name: string | null, email: string | null): string | null {
  const named = (name ?? "").trim();
  const source = named || emailLocal(email);
  if (!source) return null;
  const parts = source.split(/[\s._-]+/).filter((part) => part.length > 0);
  if (parts.length === 0) return null;
  if (parts.length >= 2) {
    return `${parts[0].charAt(0)}${parts[parts.length - 1].charAt(0)}`.toUpperCase();
  }
  return parts[0].slice(0, 2).toUpperCase();
}

export function accountHeaderModel(input: {
  loading: boolean;
  name: string | null;
  email: string | null;
}): AccountHeaderModel {
  if (input.loading) {
    return {
      state: "pending",
      label: "My Hub",
      initials: null,
      href: ASK_SIGN_IN,
      ariaLabel: "My Hub",
    };
  }
  const initials = accountInitials(input.name, input.email);
  const named = (input.name ?? "").trim();
  if (!initials) {
    return {
      state: "signed-out",
      label: "Sign in",
      initials: null,
      href: ASK_SIGN_IN,
      ariaLabel: "Sign in",
    };
  }
  return {
    state: "signed-in",
    label: "My Hub",
    initials,
    href: ASK_ACCOUNT_HOME,
    ariaLabel: named.length > 0 ? `My Hub, ${named}` : "My Hub",
  };
}

export function accountIdentity(
  user: { email?: string | null; user_metadata?: Record<string, unknown> | null } | null | undefined,
): { name: string | null; email: string | null } {
  if (!user) return { name: null, email: null };
  const meta = user.user_metadata;
  const full = typeof meta?.full_name === "string" ? meta.full_name : null;
  const alt = typeof meta?.name === "string" ? meta.name : null;
  const name = (full ?? alt ?? "").trim();
  return {
    name: name.length > 0 ? name : null,
    email: typeof user.email === "string" ? user.email : null,
  };
}
