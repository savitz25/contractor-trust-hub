import { PRODUCTION_SITE_URL } from "@/lib/site";

const IN_APP_HOSTS = new Set(["www.contractortrusthub.com", "contractortrusthub.com"]);

function productionHost(hostname: string): boolean {
  if (IN_APP_HOSTS.has(hostname)) return true;
  try {
    return hostname === new URL(PRODUCTION_SITE_URL).hostname;
  } catch {
    return false;
  }
}

/** Keep in-app navigation on this origin. Absolute production URLs stay valid
 *  for the specialist API and SEO; search result links should be relative. */
export function inAppContractorHref(url: string): string {
  if (!url || url.startsWith("/") || url.startsWith("#") || url.startsWith("?")) return url;
  try {
    const parsed = new URL(url);
    if (!productionHost(parsed.hostname)) return url;
    if (
      parsed.pathname.startsWith("/contractors/") ||
      parsed.pathname === "/verify" ||
      parsed.pathname.startsWith("/verify/")
    ) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
  } catch {
    return url;
  }
  return url;
}
