export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { installProfileOverloadStatus } = await import("@/lib/profile-overload-status");
    installProfileOverloadStatus();
  }
}
