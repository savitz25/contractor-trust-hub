import type { Metadata } from "next";
import { displayCounty } from "@/lib/contractors/county-display";
import { formatDate } from "@/lib/contractors/format";
import {
  authoritativeLicenseStatus,
  profileSourcePhrase,
} from "@/lib/contractors/license-status";
import type { ContractorDetail } from "@/lib/contractors/types";
import { occupationLabel } from "@/lib/states/config";
import {
  boardShortLabel,
  evidenceSlugForContractor,
  trustReportTitleSuffix,
} from "@/lib/states/evidence-copy";
import { pageMetadata } from "@/lib/seo/page-meta";
import { shareRouteOgImage } from "@/lib/seo/share-hub";
import { absoluteUrl } from "@/lib/site";

const BRAND_SUFFIX = " · Contractor Trust Hub";
const TITLE_WITH_BRAND_LIMIT = 78;

export type TrustReportCopy = {
  title: string;
  description: string;
  /** Drop the layout brand suffix before dropping the license number or status word. */
  absoluteTitle: boolean;
  statusWord: string | null;
};

/** Title and description share the visible status word. No discipline clause while rows are not described here. */
export function trustReportCopy(c: ContractorDetail): TrustReportCopy {
  const slug = evidenceSlugForContractor(c);
  const lic = c.licenses[0];
  const pathName = c.legalName || c.displayName;

  if (!lic) {
    const title = `${c.displayName} — ${trustReportTitleSuffix(slug)}`;
    const description = [
      `Trust Report for ${c.displayName}.`,
      "No construction credential is linked on this profile in the extract we hold.",
      "Not a ranking or a hire recommendation.",
    ].join(" ");
    return {
      title,
      description,
      absoluteTitle: title.length + BRAND_SUFFIX.length > TITLE_WITH_BRAND_LIMIT,
      statusWord: null,
    };
  }

  const presentation = authoritativeLicenseStatus({
    sourceSystem: lic.sourceSystem,
    primaryStatus: lic.primaryStatus,
    secondaryStatus: lic.secondaryStatus,
    statusNormalized: lic.statusNormalized,
  });
  const className = occupationLabel(lic.occupationCode);
  const number = lic.externalKey || lic.licenseNumber || "";
  const cityName = lic.city || c.primaryCity;
  const city = cityName ? ` in ${cityName}` : "";
  const source = profileSourcePhrase(slug, presentation.word);
  const verified = lic.lastVerifiedAt ? `, verified ${formatDate(lic.lastVerifiedAt)}` : "";
  const title = `${pathName} — ${className} ${number} — ${presentation.word}`;
  const description = `${className} ${number} for ${pathName}${city}: ${presentation.word} in the ${source} extract${verified}. Not a ranking or a hire recommendation.`;

  return {
    title,
    description,
    absoluteTitle: title.length + BRAND_SUFFIX.length > TITLE_WITH_BRAND_LIMIT,
    statusWord: presentation.word,
  };
}

/** Unique title + description + OG for an indexable Trust Report. Robots stay the pageMetadata default; the route overlays profileIndexRobots. */
export function trustReportMetadata(c: ContractorDetail): Metadata {
  const copy = trustReportCopy(c);
  const path = `/contractors/${encodeURIComponent(c.slug)}`;

  const og = shareRouteOgImage(
    path,
    `${c.displayName} — contractor license research on ContractorTrustHub`,
  );

  const metadata = pageMetadata({
    title: copy.title,
    description: copy.description,
    path,
    ogType: "profile",
    images: [og.url],
    ogAlt: og.alt,
  });

  if (copy.absoluteTitle) {
    metadata.title = { absolute: copy.title };
    if (metadata.openGraph) metadata.openGraph.title = copy.title;
    if (metadata.twitter) metadata.twitter.title = copy.title;
  }

  return metadata;
}

/**
 * ProfilePage + Organization. License id as identifier.
 * Never emit AggregateRating, reviews, or “best of.”
 */
export function trustReportJsonLd(c: ContractorDetail, path: string): Record<string, unknown> {
  const slug = evidenceSlugForContractor(c);
  const lic = c.licenses[0];
  const cred = lic?.externalKey || lic?.licenseNumber || null;
  const region = (c.homeState || "").toUpperCase() || undefined;
  const countyLabel = displayCounty(c.primaryCounty, c.homeState);
  const countyPlace = countyLabel
    ? (/county$/i.test(countyLabel) ? countyLabel : `${countyLabel} County`)
    : undefined;
  const copy = trustReportCopy(c);

  return {
    "@context": "https://schema.org",
    "@type": "ProfilePage",
    name: copy.title,
    url: absoluteUrl(path),
    description: copy.description,
    mainEntity: {
      "@type": "Organization",
      name: c.displayName,
      legalName: c.legalName || undefined,
      address:
        c.primaryCity || countyLabel || region
          ? {
              "@type": "PostalAddress",
              addressLocality: c.primaryCity || undefined,
              addressRegion: region,
              addressCountry: "US",
            }
          : undefined,
      containedInPlace: countyPlace
        ? { "@type": "AdministrativeArea", name: countyPlace }
        : undefined,
      identifier: cred
        ? {
            "@type": "PropertyValue",
            name: `${boardShortLabel(slug)} credential`,
            value: cred,
          }
        : undefined,
    },
    isPartOf: {
      "@type": "WebSite",
      name: "Contractor Trust Hub",
      url: absoluteUrl("/"),
    },
  };
}
