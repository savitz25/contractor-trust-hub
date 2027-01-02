"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { resetTrustHubUser } from "@/lib/analytics/trusthub";
import type { AuthChangeEvent, Session, User } from "@supabase/supabase-js";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { isSupabaseConfigured, missingPublicSupabaseEnvNames } from "@/lib/supabase/config";
import { accountFlightApplies, captureAccountFlight } from "@/lib/my-contractor/account-upload";
import { ACCOUNT_PLAN_RELEASE_COOKIE } from "@/lib/my-contractor/account-plan-release-cookie";
import {
  applyExternalAuthStorageEvent,
  applyServerAccountPlanRelease,
  clearReleasedAccountMarker,
  handleContractorAuthIdentity,
  releasedAccountMatchesActive,
} from "@/lib/my-contractor/account-tab";
import {
  identityCheckFinished,
  markIdentityCheckFinished,
  markIdentityCheckPending,
} from "@/lib/my-contractor/plan-owner";
import { getMyContractorStorageMode, registerMyContractorCloudPush } from "@/lib/my-contractor/storage";
import { syncStatusFromPull, syncStatusFromPush } from "@/lib/my-contractor/sync-status";
import {
  pullMyContractorWorkspace,
  registerMyContractorCloudPushResult,
  scheduleMyContractorCloudPush,
  type SyncPullResult,
} from "@/lib/my-contractor/sync";

export type WorkspaceStorageInfo = {
  mode: "guest" | "signed_in";
  syncStatus: "idle" | "syncing" | "synced" | "local_only" | "error";
  lastPull?: SyncPullResult;
};

type MyContractorContextValue = {
  user: User | null;
  loading: boolean;
  configured: boolean;
  missingEnv: string[];
  workspaceStorage: WorkspaceStorageInfo;
  signOutLocal: () => Promise<void>;
};

const MyContractorContext = createContext<MyContractorContextValue | null>(null);

export function MyContractorProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [configured] = useState(() => isSupabaseConfigured());
  const [missingEnv] = useState(() => missingPublicSupabaseEnvNames());
  const [workspaceStorage, setWorkspaceStorage] = useState<WorkspaceStorageInfo>({
    mode: "guest",
    syncStatus: "local_only",
  });

  if (typeof window !== "undefined" && configured && !identityCheckFinished()) {
    markIdentityCheckPending();
  }

  useEffect(() => {
    registerMyContractorCloudPush((userId, state) => {
      setWorkspaceStorage((prev) => ({
        ...prev,
        mode: "signed_in",
        syncStatus: "syncing",
      }));
      scheduleMyContractorCloudPush(userId, state);
    });
    registerMyContractorCloudPushResult((result) => {
      setWorkspaceStorage((prev) => ({
        ...prev,
        mode: prev.mode === "guest" ? "guest" : "signed_in",
        syncStatus: prev.mode === "guest" ? "local_only" : syncStatusFromPush(result),
      }));
    });
    return () => {
      registerMyContractorCloudPush(null);
      registerMyContractorCloudPushResult(null);
    };
  }, []);

  useEffect(() => {
    const supabase = createBrowserSupabaseClient();
    if (!supabase) {
      handleContractorAuthIdentity(null);
      markIdentityCheckFinished();
      const finishLoading = window.setTimeout(() => setLoading(false), 0);
      return () => window.clearTimeout(finishLoading);
    }

    let mounted = true;
    markIdentityCheckPending();

    function applyIdentity(nextUser: User | null) {
      const identity = handleContractorAuthIdentity(nextUser?.id ?? null);
      const flight = captureAccountFlight();
      if (!nextUser) {
        if (!mounted || !accountFlightApplies(flight)) return;
        setWorkspaceStorage({ mode: "guest", syncStatus: "local_only" });
        return;
      }
      if (!mounted) return;
      setWorkspaceStorage({ mode: identity.mode, syncStatus: "syncing" });
      void pullMyContractorWorkspace(nextUser.id).then((result) => {
        if (!mounted || !accountFlightApplies(flight)) return;
        setWorkspaceStorage({
          mode: getMyContractorStorageMode(),
          syncStatus: syncStatusFromPull(result),
          lastPull: result,
        });
      });
    }

    const flightAtLoad = captureAccountFlight();
    supabase.auth.getUser().then(({ data }: { data: { user: User | null } }) => {
      if (!mounted || !accountFlightApplies(flightAtLoad)) return;
      const next = data.user ?? null;
      setUser(next);
      setLoading(false);
      applyIdentity(next);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event: AuthChangeEvent, session: Session | null) => {
      const nextUser = session?.user ?? null;
      setUser(nextUser);
      setLoading(false);
      applyIdentity(nextUser);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    function hideReleasedPartition() {
      if (!releasedAccountMatchesActive()) return;
      clearReleasedAccountMarker();
      handleContractorAuthIdentity(null);
      setUser(null);
      setWorkspaceStorage({ mode: "guest", syncStatus: "local_only" });
    }

    function onStorage(event: StorageEvent) {
      if (applyExternalAuthStorageEvent(event.key, event.newValue)) {
        setUser(null);
        setWorkspaceStorage({ mode: "guest", syncStatus: "local_only" });
      }
    }

    function onFocus() {
      const released = applyServerAccountPlanRelease(document.cookie, () => {
        document.cookie = `${ACCOUNT_PLAN_RELEASE_COOKIE}=; Path=/; Max-Age=0`;
      });
      if (released) hideReleasedPartition();
    }

    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  const signOutLocal = useCallback(async () => {
    const flight = captureAccountFlight();
    const supabase = createBrowserSupabaseClient();
    await supabase?.auth.signOut();
    resetTrustHubUser();
    if (!accountFlightApplies(flight)) return;
    setUser(null);
    handleContractorAuthIdentity(null);
    setWorkspaceStorage({ mode: "guest", syncStatus: "local_only" });
  }, []);

  const value = useMemo<MyContractorContextValue>(
    () => ({
      user,
      loading,
      configured,
      missingEnv,
      workspaceStorage,
      signOutLocal,
    }),
    [user, loading, configured, missingEnv, workspaceStorage, signOutLocal],
  );

  return <MyContractorContext.Provider value={value}>{children}</MyContractorContext.Provider>;
}

export function useMyContractor() {
  const ctx = useContext(MyContractorContext);
  if (!ctx) {
    throw new Error("useMyContractor must be used within MyContractorProvider");
  }
  return ctx;
}
