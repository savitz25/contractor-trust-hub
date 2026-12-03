import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { displayStatusLabel } from "../lib/contractors/format";
import {
  authoritativeLicenseStatus,
  FL_DISCIPLINE_NOT_DISPLAYED,
  FL_INSURANCE_NOT_CHECKED,
  FL_LICENSE_ONLY_SENTENCE,
  FL_SUNBIZ_NO_CONFIRMED_MATCH,
  FL_WC_NOT_CHECKED,
  STATUS_UNVERIFIED,
  WA_BOND_INSURANCE_OMISSION,
} from "../lib/contractors/license-status";
import {
  expirationCalendarState,
  presentLicenseStatus,
} from "../lib/contractors/license-status-presentation";
import { buildSourceRegister, shouldOmitFloridaDisciplineModule } from "../lib/contractors/source-register";
import { buildConsumerMeaning, buildEvidencePillars } from "../lib/contractors/trust-report";
import { presentProfileIdentity } from "../lib/contractors/profile-identity";
import { buildShareSummary } from "../lib/contractors/share-summary";
import type { ContractorDetail, LicenseDetail } from "../lib/contractors/types";
import { profileIndexRobots } from "../lib/contractors/profile-enrichment";
import { trustReportCopy, trustReportJsonLd, trustReportMetadata } from "../lib/seo/trust-report-seo";

const DBPR_VERIFY = "https://www2.myfloridalicense.com/construction-industry/";
const EXTRACT_AT = "2026-08-10T22:49:58.584081+00:00";
const AFTER_EXPIRATION = new Date("2026-12-02T15:00:00.000Z");
const ON_EXPIRATION = new Date("2026-08-31T23:59:59.000Z");
const NEXT_EXPIRATION_DAY = new Date("2026-09-01T00:00:00.000Z");

function license(partial: Partial<LicenseDetail> & Pick<LicenseDetail, "sourceSystem" | "externalKey">): LicenseDetail {
  return {
    id: "lic-1",
    occupationCode: "CGC",
    licenseNumber: "0000001",
    statusNormalized: "current",
    primaryStatus: "C",
    secondaryStatus: "A",
    originalLicensureDate: null,
    effectiveDate: null,
    expirationDate: null,
    addressLine1: null,
    city: "Tampa",
    state: "FL",
    postalCode: null,
    countyName: "Hillsborough",
    boardNumber: "06",
    lastVerifiedAt: "2026-08-24T00:00:00.000Z",
    ...partial,
  };
}

function profile(partial: Partial<ContractorDetail> & Pick<ContractorDetail, "licenses" | "homeState">): ContractorDetail {
  return {
    id: "c-1",
    slug: "example-profile",
    displayName: "Harborline Residential LLC",
    legalName: "Harborline Residential LLC",
    dbaName: null,
    primaryCity: "Tampa",
    primaryCounty: "Hillsborough",
    isThinProfile: false,
    entities: [],
    discipline: [],
    ...partial,
  };
}

test("DBPR C is Current in the status word, the title, and the description", () => {
  const contractor = profile({
    homeState: "FL",
    licenses: [license({ sourceSystem: "fl_dbpr", externalKey: "CGC0000001", primaryStatus: "C", secondaryStatus: "A", statusNormalized: "active" })],
  });
  const presentation = authoritativeLicenseStatus({
    sourceSystem: "fl_dbpr",
    primaryStatus: "C",
    secondaryStatus: "A",
    statusNormalized: "active",
  });
  assert.equal(presentation.word, "Current");
  assert.equal(presentation.unverified, false);
  assert.equal(displayStatusLabel("active", "C", "fl_dbpr", "A"), "Current");

  const copy = trustReportCopy(contractor);
  assert.equal(copy.statusWord, "Current");
  assert.match(copy.title, /CGC0000001 — Current$/);
  assert.match(copy.description, /Current in the Florida DBPR extract/);
  assert.doesNotMatch(copy.title, /— C$/);
  assert.doesNotMatch(copy.description, /\bstatus C\b/);
  assert.doesNotMatch(copy.description, /current active posting list/);
  assert.doesNotMatch(copy.description, /disciplinary/i);
  const metadata = trustReportMetadata(contractor);
  assert.equal(metadata.description, copy.description);
  assert.deepEqual(metadata.robots, { index: true, follow: true });
  assert.match(String((metadata.alternates as { canonical: string }).canonical), /example-profile/);
});

test("DBPR C with secondary I is Current, Inactive everywhere", () => {
  const word = authoritativeLicenseStatus({
    sourceSystem: "fl_dbpr",
    primaryStatus: "C",
    secondaryStatus: "I",
    statusNormalized: "inactive",
  }).word;
  assert.equal(word, "Current, Inactive");
  assert.equal(displayStatusLabel("inactive", "C", "fl_dbpr"), "Current, Inactive");
  const copy = trustReportCopy(profile({
    homeState: "FL",
    licenses: [license({
      sourceSystem: "fl_dbpr",
      externalKey: "CGC0000002",
      primaryStatus: "C",
      secondaryStatus: "I",
      statusNormalized: "inactive",
    })],
  }));
  assert.equal(copy.statusWord, "Current, Inactive");
  assert.match(copy.title, /Current, Inactive$/);
  assert.match(copy.description, /Current, Inactive in the Florida DBPR extract/);
});

test("checked DBPR S is Suspended and an unknown letter is not guessed", () => {
  assert.equal(authoritativeLicenseStatus({
    sourceSystem: "fl_dbpr",
    primaryStatus: "S",
    secondaryStatus: null,
    statusNormalized: "other",
  }).word, "Suspended");

  const unknown = authoritativeLicenseStatus({
    sourceSystem: "fl_dbpr",
    primaryStatus: "X",
    secondaryStatus: null,
    statusNormalized: "other",
  });
  assert.equal(unknown.word, STATUS_UNVERIFIED);
  assert.equal(unknown.codeLabel, "Board code: X");
  const copy = trustReportCopy(profile({
    homeState: "FL",
    licenses: [license({
      sourceSystem: "fl_dbpr",
      externalKey: "CGC0000003",
      primaryStatus: "X",
      secondaryStatus: null,
      statusNormalized: "other",
    })],
  }));
  assert.match(copy.title, new RegExp(`${STATUS_UNVERIFIED}$`));
  assert.match(copy.description, new RegExp(STATUS_UNVERIFIED));
  assert.doesNotMatch(copy.description, /Board code: X/);
  assert.doesNotMatch(copy.title, /— X$/);
});

test("a revoked Arizona record uses Revoked, not Inactive or the current-active list", () => {
  const contractor = profile({
    slug: "az-revoked",
    displayName: "Sample ROC License",
    legalName: "Sample ROC License",
    homeState: "AZ",
    primaryCity: "Miami Beach",
    licenses: [license({
      sourceSystem: "az_roc",
      externalKey: "AZ-ROC:354129",
      occupationCode: "CR-11",
      licenseNumber: "354129",
      primaryStatus: "Revoked",
      secondaryStatus: "From ROC disciplinary actions list · Revoked.",
      statusNormalized: "inactive",
      city: "Miami Beach",
      state: "AZ",
    })],
  });
  const word = authoritativeLicenseStatus({
    sourceSystem: "az_roc",
    primaryStatus: "Revoked",
    secondaryStatus: contractor.licenses[0].secondaryStatus,
    statusNormalized: "inactive",
  }).word;
  assert.equal(word, "Revoked");
  const copy = trustReportCopy(contractor);
  assert.equal(copy.statusWord, "Revoked");
  assert.match(copy.title, /AZ-ROC:354129 — Revoked$/);
  assert.match(copy.description, /Revoked in the Arizona ROC license record extract/);
  assert.doesNotMatch(copy.description, /\bInactive\b/);
  assert.doesNotMatch(copy.description, /current active posting list/);
  assert.doesNotMatch(copy.title, /Inactive/);
});

test("Florida source register omits empty coverage claims and does not say none", () => {
  const register = buildSourceRegister(profile({
    homeState: "FL",
    isThinProfile: true,
    licenses: [license({ sourceSystem: "fl_dbpr", externalKey: "CGC0000001" })],
  }), { oshaDisplayed: false });
  const text = [...register.shown, ...register.notCheckedOrNotDisplayed, register.licenseOnlySentence || ""].join("\n");
  assert.match(text, /CGC0000001 · Current/);
  assert.equal(register.licenseOnlySentence, FL_LICENSE_ONLY_SENTENCE);
  assert.ok(register.notCheckedOrNotDisplayed.includes(FL_WC_NOT_CHECKED));
  assert.ok(register.notCheckedOrNotDisplayed.includes(FL_DISCIPLINE_NOT_DISPLAYED));
  assert.match(text, /Insurance filings were not checked/);
  assert.doesNotMatch(text, /no disciplinary history/i);
  assert.doesNotMatch(text, /No discipline records/i);
  assert.doesNotMatch(text, /no complaints/i);
  assert.doesNotMatch(text, /No coverage/i);
  assert.doesNotMatch(text, /Bond: none/i);
  assert.doesNotMatch(text, /no OSHA/i);
  assert.doesNotMatch(text, /activity number/i);
  assert.doesNotMatch(text, /initial_penalty/i);

  const withOsha = buildSourceRegister(profile({
    homeState: "FL",
    isThinProfile: false,
    licenses: [license({ sourceSystem: "fl_dbpr", externalKey: "CGC0000001" })],
  }), { oshaDisplayed: true });
  assert.equal(withOsha.licenseOnlySentence, null);
  assert.equal(withOsha.notCheckedOrNotDisplayed.includes("OSHA inspection records are not displayed on this page."), false);
  assert.match(withOsha.shown.join("\n"), /cited-penalty aggregate/);
});

test("Washington register states the general file has no bond or insurance", () => {
  const register = buildSourceRegister(profile({
    homeState: "WA",
    licenses: [license({
      sourceSystem: "wa_lni",
      externalKey: "WA-LNI:000000",
      occupationCode: "GENERAL",
      primaryStatus: "Suspended",
      secondaryStatus: null,
      statusNormalized: "inactive",
      state: "WA",
    })],
  }));
  const text = [...register.shown, ...register.notCheckedOrNotDisplayed].join("\n");
  assert.match(text, /Suspended/);
  assert.ok(register.notCheckedOrNotDisplayed.includes(WA_BOND_INSURANCE_OMISSION));
  assert.doesNotMatch(text, /Bond: none/i);
  assert.doesNotMatch(text, /no bond/i);
});

test("Florida empty discipline module is omitted and publication gates stay closed", () => {
  assert.equal(shouldOmitFloridaDisciplineModule("fl", 0), true);
  assert.equal(shouldOmitFloridaDisciplineModule("fl", 2), false);
  assert.equal(shouldOmitFloridaDisciplineModule("az", 0), false);
  assert.deepEqual(profileIndexRobots(false), { index: false, follow: true });
  assert.deepEqual(profileIndexRobots(true), { index: true, follow: true });

  const nav = readFileSync("components/contractor/TrustReportNav.tsx", "utf8");
  assert.doesNotMatch(nav, /#insurance/);
  const page = readFileSync("app/contractors/[slug]/page.tsx", "utf8");
  assert.doesNotMatch(page, /InsuranceGuidance/);
  assert.match(page, /profileIndexRobots\(enrichment\.enriched\)/);
  assert.match(page, /Official source register|WhatWeChecked/);
  assert.doesNotMatch(page, /href: "#insurance"/);

  const gate = readFileSync("lib/regulatory/publication.ts", "utf8");
  assert.match(gate, /PUBLIC_ELIGIBLE/);
  assert.match(gate, /d\.source_system NOT IN \('fl_dbpr', 'fl_dfs'\)/);
  const rendered = readFileSync("lib/contractors/profile-enrichment.ts", "utf8");
  assert.match(rendered, /PUBLIC_REGULATORY_SQL/);
  assert.match(rendered, /While the gate is off, INTERNAL DBPR rows are not published/);

  const seo = readFileSync("lib/seo/trust-report-seo.ts", "utf8");
  assert.doesNotMatch(seo, /sitemap/i);
  const jsonLd = trustReportJsonLd(profile({
    homeState: "FL",
    licenses: [license({ sourceSystem: "fl_dbpr", externalKey: "CGC0000001" })],
  }), "/contractors/example-profile");
  assert.equal(JSON.stringify(jsonLd).includes("AggregateRating"), false);
  assert.equal(JSON.stringify(jsonLd).includes("ratingValue"), false);
  assert.match(String(jsonLd.name), /Current/);
  assert.match(String(jsonLd.description), /Current/);
});

test("DBPR Current beside a passed expiration stays historical and is not presented as current", () => {
  const official = authoritativeLicenseStatus({
    sourceSystem: "fl_dbpr",
    primaryStatus: "C",
    secondaryStatus: "A",
    statusNormalized: "current",
  });
  assert.equal(official.word, "Current");

  const snapshot = presentLicenseStatus({
    sourceSystem: "fl_dbpr",
    primaryStatus: "C",
    secondaryStatus: "A",
    statusNormalized: "current",
    expirationDate: "2026-08-31",
    lastVerifiedAt: EXTRACT_AT,
    now: AFTER_EXPIRATION,
    verifyUrl: DBPR_VERIFY,
    slug: "fl",
  });
  assert.equal(snapshot.word, "Current");
  assert.equal(snapshot.expirationState, "passed");
  assert.equal(snapshot.withholdPresentCurrent, true);
  assert.equal(snapshot.sourceDateLabel, "Aug 10, 2026");
  assert.equal(snapshot.displayPhrase, "recorded Current");
  assert.notEqual(snapshot.badgeStatus, "Current");
  assert.match(snapshot.attribution, /recorded Current in the Florida DBPR extract, verified Aug 10, 2026/);
  assert.match(snapshot.renewalNote || "", /The recorded expiration of Aug 31, 2026 has passed/);
  assert.match(snapshot.renewalNote || "", /Current renewal status requires official verification/);
  assert.match(snapshot.renewalNote || "", new RegExp(DBPR_VERIFY.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  const rendered = `${snapshot.displayPhrase} ${snapshot.attribution} ${snapshot.renewalNote}`;
  assert.doesNotMatch(rendered, /\bExpired\b|\bInactive\b|\bunlicensed\b|\bnoncompliant\b/i);
  assert.doesNotMatch(rendered, /Dec 2, 2026|December 2, 2026|2026-12-02/);

  const contractor = profile({
    slug: "cgc1528314-nufold-inc",
    displayName: "Nufold Inc",
    legalName: "NUFOLD INCORPORATED",
    dbaName: "Alex Qualifier",
    homeState: "FL",
    licenses: [license({
      sourceSystem: "fl_dbpr",
      externalKey: "CGC1528314",
      primaryStatus: "C",
      secondaryStatus: "A",
      statusNormalized: "current",
      expirationDate: "2026-08-31",
      lastVerifiedAt: EXTRACT_AT,
    })],
  });
  const copy = trustReportCopy(contractor, { now: AFTER_EXPIRATION });
  assert.equal(copy.statusWord, "Current");
  assert.match(copy.title, /^Nufold Inc —/);
  assert.match(copy.title, /CGC1528314 — recorded Current$/);
  assert.doesNotMatch(copy.title, /NUFOLD INCORPORATED|Alex Qualifier/);
  assert.match(copy.description, /for Nufold Inc/);
  assert.match(copy.description, /recorded Current in the Florida DBPR extract, verified Aug 10, 2026/);
  assert.match(copy.description, /has passed/);
  assert.match(copy.description, new RegExp(DBPR_VERIFY.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.doesNotMatch(copy.description, /\bis Current\b|\bExpired\b|\bunlicensed\b|\bnoncompliant\b/i);
  assert.doesNotMatch(copy.description, /Dec 2, 2026|2026-12-02/);
  const metadata = trustReportMetadata(contractor);
  assert.deepEqual(metadata.robots, { index: true, follow: true });
  assert.match(String((metadata.alternates as { canonical: string }).canonical), /cgc1528314-nufold-inc/);
  const jsonLd = trustReportJsonLd(contractor, "/contractors/cgc1528314-nufold-inc");
  const mainEntity = jsonLd.mainEntity as { "@type": string; name: string };
  assert.equal(mainEntity.name, "Nufold Inc");
  assert.equal(mainEntity["@type"], "Organization");
  assert.equal("legalName" in mainEntity, false);
  assert.equal(JSON.stringify(jsonLd).includes("AggregateRating"), false);
  assert.equal(JSON.stringify(jsonLd).includes("\"@type\":\"Person\""), false);
  const identity = presentProfileIdentity(contractor);
  assert.equal(identity.organizationLegalName, null);
  assert.equal(identity.licenseeLabel, "Licensee (Florida DBPR)");
  assert.equal(identity.licenseeValue, "NUFOLD INCORPORATED");
  // Alex Qualifier is the pre-existing synthetic title-exclusion DBA, not a retrieved Nufold DBA.
  assert.equal(identity.doingBusinessAsLabel, "Doing business as (Florida DBPR)");
  assert.equal(identity.doingBusinessAsValue, "Alex Qualifier");
  const meaning = buildConsumerMeaning(contractor).find((point) => point.label === "License status");
  assert.match(meaning?.text || "", /recorded Current/);
  assert.match(meaning?.text || "", /has passed/);
  assert.equal(meaning?.tone, "warn");
  assert.doesNotMatch(meaning?.text || "", /\bis Current\b/);
  const pillar = buildEvidencePillars(contractor).find((item) => item.id === "license");
  assert.equal(pillar?.statusLine, "recorded Current");
  assert.equal(pillar?.tone, "warn");
  assert.match(pillar?.detail || "", /CGC1528314/);
  const register = buildSourceRegister(contractor);
  const registerText = [...register.shown, ...register.notCheckedOrNotDisplayed, ...register.noConfirmedMatch].join("\n");
  assert.match(registerText, /CGC1528314 · recorded Current/);
  assert.match(registerText, /has passed/);
  assert.ok(register.notCheckedOrNotDisplayed.includes(FL_WC_NOT_CHECKED));
  assert.ok(register.notCheckedOrNotDisplayed.includes(FL_INSURANCE_NOT_CHECKED));
  assert.ok(register.notCheckedOrNotDisplayed.includes(FL_DISCIPLINE_NOT_DISPLAYED));
  assert.ok(register.noConfirmedMatch.includes(FL_SUNBIZ_NO_CONFIRMED_MATCH));
  assert.equal(register.notCheckedOrNotDisplayed.includes(FL_SUNBIZ_NO_CONFIRMED_MATCH), false);
  const share = buildShareSummary(contractor);
  assert.equal(share.licenseStatus, "recorded Current");
  assert.match(share.rows.find((row) => row.id === "status")?.detail || "", /has passed/);
  assert.equal(share.displayName, "Nufold Inc");
  assert.equal(share.licenseeLabel, "Licensee (Florida DBPR)");
  assert.equal(share.licenseeValue, "NUFOLD INCORPORATED");
  assert.equal(share.doingBusinessAsLabel, "Doing business as (Florida DBPR)");
  assert.equal(share.doingBusinessAsValue, "Alex Qualifier");
  assert.equal(share.rows.find((row) => row.id === "entity")?.label, "Sunbiz entity");
});

test("expiration boundary, future, missing, and invalid dates do not invent a passed or current outcome", () => {
  const base = {
    sourceSystem: "fl_dbpr",
    primaryStatus: "C",
    secondaryStatus: "A",
    statusNormalized: "current",
    lastVerifiedAt: EXTRACT_AT,
    verifyUrl: DBPR_VERIFY,
    slug: "fl" as const,
  };
  const boundary = presentLicenseStatus({ ...base, expirationDate: "2026-08-31", now: ON_EXPIRATION });
  assert.equal(boundary.expirationState, "boundary");
  assert.equal(boundary.withholdPresentCurrent, false);
  assert.equal(boundary.titleStatus, "Current");
  assert.equal(boundary.renewalNote, null);
  const nextDay = presentLicenseStatus({ ...base, expirationDate: "2026-08-31", now: NEXT_EXPIRATION_DAY });
  assert.equal(nextDay.expirationState, "passed");
  assert.equal(expirationCalendarState("2026-08-31", NEXT_EXPIRATION_DAY), "passed");
  const future = presentLicenseStatus({ ...base, expirationDate: "2099-12-31", now: AFTER_EXPIRATION });
  assert.equal(future.expirationState, "future");
  assert.equal(future.withholdPresentCurrent, false);
  assert.equal(future.displayPhrase, "Current");
  const missing = presentLicenseStatus({ ...base, expirationDate: null, now: AFTER_EXPIRATION });
  assert.equal(missing.expirationState, "missing");
  assert.equal(missing.withholdPresentCurrent, false);
  assert.equal(missing.renewalNote, null);
  const blank = presentLicenseStatus({ ...base, expirationDate: "  ", now: AFTER_EXPIRATION });
  assert.equal(blank.expirationState, "missing");
  const invalid = presentLicenseStatus({ ...base, expirationDate: "2026-02-31", now: AFTER_EXPIRATION });
  assert.equal(invalid.expirationState, "invalid");
  assert.equal(invalid.withholdPresentCurrent, false);
  assert.equal(invalid.renewalNote, null);
  assert.match(invalid.invalidNote || "", /not a usable date/);
  const garbage = presentLicenseStatus({ ...base, expirationDate: "not-a-date", now: AFTER_EXPIRATION });
  assert.equal(garbage.expirationState, "invalid");
  const futureCopy = trustReportCopy(profile({
    homeState: "FL",
    licenses: [license({
      sourceSystem: "fl_dbpr",
      externalKey: "CGC0000099",
      expirationDate: "2099-12-31",
      lastVerifiedAt: EXTRACT_AT,
    })],
  }), { now: AFTER_EXPIRATION });
  assert.match(futureCopy.title, /CGC0000099 — Current$/);
  assert.match(futureCopy.description, /Current in the Florida DBPR extract, verified Aug 10, 2026/);
  assert.doesNotMatch(futureCopy.description, /has passed/);
  const undated = presentLicenseStatus({
    ...base,
    expirationDate: "2026-08-31",
    lastVerifiedAt: null,
    now: AFTER_EXPIRATION,
  });
  assert.equal(undated.sourceDateLabel, null);
  assert.match(undated.attribution, /verification date is not in the extract/);
  assert.doesNotMatch(undated.attribution, /verified Aug|Dec 2, 2026|2026-12-02/);
});

test("inactive, revoked, and suspended stay distinct when the expiration has passed", () => {
  const inactive = presentLicenseStatus({
    sourceSystem: "fl_dbpr",
    primaryStatus: "C",
    secondaryStatus: "I",
    statusNormalized: "inactive",
    expirationDate: "2026-08-31",
    lastVerifiedAt: EXTRACT_AT,
    now: AFTER_EXPIRATION,
    verifyUrl: DBPR_VERIFY,
    slug: "fl",
  });
  assert.equal(inactive.word, "Current, Inactive");
  assert.equal(inactive.withholdPresentCurrent, false);
  assert.equal(inactive.displayPhrase, "Current, Inactive");
  assert.match(inactive.renewalNote || "", /has passed/);
  assert.doesNotMatch(inactive.displayPhrase, /\bExpired\b/);

  const suspended = presentLicenseStatus({
    sourceSystem: "fl_dbpr",
    primaryStatus: "S",
    secondaryStatus: null,
    statusNormalized: "other",
    expirationDate: "2026-01-15",
    lastVerifiedAt: null,
    now: AFTER_EXPIRATION,
    verifyUrl: DBPR_VERIFY,
    slug: "fl",
  });
  assert.equal(suspended.word, "Suspended");
  assert.equal(suspended.displayPhrase, "Suspended");
  assert.match(suspended.attribution, /verification date is not in the extract/);
  assert.match(suspended.renewalNote || "", /Jan 15, 2026 has passed/);
  assert.doesNotMatch(`${suspended.displayPhrase} ${suspended.renewalNote}`, /\bExpired\b|\bunlicensed\b/);

  const revoked = profile({
    slug: "az-revoked-dated",
    displayName: "Sample ROC License",
    legalName: "Sample ROC License",
    homeState: "AZ",
    licenses: [license({
      sourceSystem: "az_roc",
      externalKey: "AZ-ROC:354129",
      occupationCode: "CR-11",
      primaryStatus: "Revoked",
      secondaryStatus: "From ROC disciplinary actions list · Revoked.",
      statusNormalized: "inactive",
      expirationDate: "2026-01-01",
      lastVerifiedAt: EXTRACT_AT,
      state: "AZ",
    })],
  });
  const copy = trustReportCopy(revoked, { now: AFTER_EXPIRATION });
  assert.equal(copy.statusWord, "Revoked");
  assert.match(copy.title, /AZ-ROC:354129 — Revoked$/);
  assert.match(copy.description, /Revoked in the Arizona ROC license record extract, verified Aug 10, 2026/);
  assert.match(copy.description, /has passed/);
  assert.doesNotMatch(copy.description, /\bInactive\b|\bExpired\b|current active posting list/);
});

test("multiple licenses keep separate historical status phrases", () => {
  const shared = {
    sourceSystem: "fl_dbpr",
    lastVerifiedAt: EXTRACT_AT,
    now: AFTER_EXPIRATION,
    verifyUrl: DBPR_VERIFY,
    slug: "fl" as const,
  };
  const current = presentLicenseStatus({
    ...shared,
    primaryStatus: "C",
    secondaryStatus: "A",
    statusNormalized: "current",
    expirationDate: "2099-01-01",
  });
  const passed = presentLicenseStatus({
    ...shared,
    primaryStatus: "C",
    secondaryStatus: "A",
    statusNormalized: "current",
    expirationDate: "2026-08-31",
  });
  assert.equal(current.displayPhrase, "Current");
  assert.equal(passed.displayPhrase, "recorded Current");
  assert.notEqual(current.renewalNote, passed.renewalNote);
});

test("title leads with the H1 name and an individual license is not given a business name", () => {
  const individual = profile({
    slug: "cfc1434733-hiple-samuel-austin",
    displayName: "Samuel Austin Hiple",
    legalName: null,
    dbaName: null,
    homeState: "FL",
    licenses: [license({
      sourceSystem: "fl_dbpr",
      externalKey: "CFC1434733",
      occupationCode: "CFC",
      primaryStatus: "C",
      secondaryStatus: "A",
      statusNormalized: "current",
      expirationDate: "2099-06-30",
    })],
  });
  const copy = trustReportCopy(individual, { now: AFTER_EXPIRATION });
  assert.match(copy.title, /^Samuel Austin Hiple —/);
  assert.match(copy.title, /CFC1434733 — Current$/);
  assert.match(copy.description, /for Samuel Austin Hiple/);
  assert.doesNotMatch(copy.title, /Inc|LLC|Corporation/i);
  const hipleIdentity = presentProfileIdentity(individual);
  assert.equal(hipleIdentity.organizationLegalName, null);
  assert.equal(hipleIdentity.licenseeLabel, null);
  assert.equal(hipleIdentity.doingBusinessAsLabel, null);
  const hipleJson = trustReportJsonLd(individual, "/contractors/cfc1434733-hiple-samuel-austin");
  const hipleEntity = hipleJson.mainEntity as { "@type": string; name: string };
  assert.equal(hipleEntity["@type"], "Organization");
  assert.equal(hipleEntity.name, "Samuel Austin Hiple");
  assert.equal("legalName" in hipleEntity, false);
  assert.doesNotMatch(JSON.stringify(hipleJson), /"@type":"Person"/);
  const page = readFileSync("app/contractors/[slug]/page.tsx", "utf8");
  assert.doesNotMatch(page, /Legal \/ linked|Principal \/ DBA|qualifying individual/);
  assert.match(page, /presentProfileIdentity\(contractor\)/);
  assert.match(page, /Linked entity:/);
  assert.match(page, /entity\.matchMethod/);
  assert.match(page, /profileIndexRobots\(enrichment\.enriched\)/);
  assert.match(page, /<h1[^>]*>\s*\{contractor\.displayName\}/);
  const summary = readFileSync("components/contractor/TrustReportShareSummary.tsx", "utf8");
  assert.doesNotMatch(summary, /Legal \/ linked|Principal \/ DBA|qualifying individual/);
  const helper = readFileSync("lib/contractors/profile-identity.ts", "utf8");
  assert.doesNotMatch(helper, /qualifying individual|@type": "Person"|from "@\/lib\/db"|from "@\/lib\/contractors\/queries"/);
});

test("licensee labels stay source-specific and organization legalName stays omitted", () => {
  // Named identities are the assignment fixtures. Licensee strings are those names used as the recorded licensee field.
  // They are not a database read and are not asserted as Sunbiz registered names. The Nufold DBA above stays synthetic.
  const named = [
    { name: "Nufold", license: "CGC1528314" },
    { name: "Tegridy", license: "CGC1530181" },
    { name: "Monz Construction Group", license: "CGC1513973" },
    { name: "Monzalvoroofing Pros", license: "CCC1337296" },
    { name: "Guyco", license: "CGC062622" },
    { name: "Storm Authority", license: "CCC1337646" },
    { name: "Samuel Austin Hiple", license: "CFC1434733" },
  ];
  const seen = new Set<string>();
  for (const item of named) {
    assert.equal(seen.has(item.license), false);
    seen.add(item.license);
    const contractor = profile({
      slug: item.license.toLowerCase(),
      displayName: item.name,
      legalName: item.name,
      dbaName: null,
      homeState: "FL",
      licenses: [license({ sourceSystem: "FL_DBPR", externalKey: item.license, occupationCode: item.license.slice(0, 3) })],
    });
    const identity = presentProfileIdentity(contractor);
    assert.equal(identity.organizationLegalName, null);
    assert.equal(identity.licenseeLabel, "Licensee (Florida DBPR)");
    assert.equal(identity.licenseeValue, item.name);
    assert.equal(identity.doingBusinessAsLabel, null);
    assert.equal(identity.doingBusinessAsValue, null);
    const jsonLd = trustReportJsonLd(contractor, `/contractors/${item.license.toLowerCase()}`);
    const mainEntity = jsonLd.mainEntity as { "@type": string; name: string };
    assert.equal(mainEntity["@type"], "Organization");
    assert.equal(mainEntity.name, item.name);
    assert.equal("legalName" in mainEntity, false);
    assert.doesNotMatch(JSON.stringify(jsonLd), /"@type":"Person"|qualifying individual/);
    assert.equal(contractor.licenses[0]?.externalKey, item.license);
  }
  assert.notEqual(
    named.find((item) => item.name === "Monz Construction Group")?.license,
    named.find((item) => item.name === "Monzalvoroofing Pros")?.license,
  );

  const blank = presentProfileIdentity(profile({
    homeState: "FL",
    legalName: "   ",
    dbaName: " ",
    licenses: [license({ sourceSystem: "fl_dbpr", externalKey: "CGC0000002" })],
  }));
  assert.equal(blank.licenseeValue, null);
  assert.equal(blank.doingBusinessAsValue, null);

  // Sample ROC DBA, Cross State DBA, and County DBA are synthetic label fixtures, not retrieved source DBAs.
  const arizona = profile({
    slug: "az-revoked",
    displayName: "Sample ROC License",
    legalName: "Sample ROC License",
    dbaName: "Sample ROC DBA",
    homeState: "AZ",
    licenses: [license({
      sourceSystem: "az_roc",
      externalKey: "AZ-ROC:354129",
      occupationCode: "CR-11",
      state: "AZ",
    })],
  });
  const arizonaIdentity = presentProfileIdentity(arizona);
  assert.equal(arizonaIdentity.licenseeLabel, "Licensee (Arizona ROC)");
  assert.equal(arizonaIdentity.doingBusinessAsLabel, "Doing business as (Arizona ROC)");
  assert.doesNotMatch(`${arizonaIdentity.licenseeLabel} ${arizonaIdentity.doingBusinessAsLabel}`, /Florida DBPR|Legal \/ linked/);
  assert.equal("legalName" in (trustReportJsonLd(arizona, "/contractors/az-revoked").mainEntity as object), false);

  const floridaHomeOtherBoard = presentProfileIdentity(profile({
    homeState: "FL",
    legalName: "Cross State Licensee",
    dbaName: "Cross State DBA",
    licenses: [license({ sourceSystem: "az_roc", externalKey: "AZ-ROC:354129", state: "AZ" })],
  }));
  assert.equal(floridaHomeOtherBoard.licenseeLabel, "Licensee (Arizona ROC)");
  assert.equal(floridaHomeOtherBoard.doingBusinessAsLabel, "Doing business as (Arizona ROC)");
  assert.doesNotMatch(`${floridaHomeOtherBoard.licenseeLabel} ${floridaHomeOtherBoard.doingBusinessAsLabel}`, /Florida DBPR/);

  const unknown = presentProfileIdentity(profile({
    homeState: "FL",
    legalName: "County Licensee",
    dbaName: "County DBA",
    licenses: [license({ sourceSystem: "county_local", externalKey: "LOCAL-1" })],
  }));
  assert.equal(unknown.licenseeLabel, "Licensee");
  assert.equal(unknown.doingBusinessAsLabel, "Doing business as");
  assert.equal(unknown.organizationLegalName, null);
  assert.doesNotMatch(`${unknown.licenseeLabel} ${unknown.doingBusinessAsLabel}`, /DBPR|Legal/);

  const sunbizName = "Registered Sunbiz Entity LLC";
  const linked = profile({
    displayName: "Listed Licensee",
    legalName: "Listed Licensee",
    dbaName: null,
    homeState: "FL",
    licenses: [license({ sourceSystem: "fl_dbpr", externalKey: "CGC0000001" })],
    entities: [{
      id: "ent-sunbiz",
      externalKey: "L26000000001",
      legalName: sunbizName,
      status: "Active",
      entityType: null,
      formationDate: null,
      principalAddress: null,
      city: "Tampa",
      state: "FL",
      postalCode: null,
      registeredAgentName: null,
      officers: [],
      matchMethod: "exact_name_zip5",
      matchConfidence: 0.99,
      lastVerifiedAt: EXTRACT_AT,
      sourceSystem: "fl_sunbiz",
    }],
  });
  const linkedIdentity = presentProfileIdentity(linked);
  assert.equal(linkedIdentity.organizationLegalName, null);
  assert.equal(linkedIdentity.licenseeValue, "Listed Licensee");
  assert.notEqual(linkedIdentity.licenseeValue, sunbizName);
  const linkedJson = JSON.stringify(trustReportJsonLd(linked, "/contractors/example-profile"));
  assert.equal(linkedJson.includes("legalName"), false);
  assert.equal(linkedJson.includes(sunbizName), false);
  assert.doesNotMatch(linkedJson, /"@type":"Person"/);
  const linkedShare = buildShareSummary(linked);
  assert.equal(linkedShare.rows.find((row) => row.id === "entity")?.label, "Sunbiz entity");
  assert.equal(linkedShare.rows.find((row) => row.id === "entity")?.detail, sunbizName);
  assert.match(linkedShare.rows.find((row) => row.id === "entity")?.value || "", /Active/);
});

test("presentation changes do not alter indexing, sitemap, or publication guards", () => {
  const presentation = readFileSync("lib/contractors/license-status-presentation.ts", "utf8");
  assert.doesNotMatch(presentation, /profileIndexRobots|sitemap|DATABASE_URL|from \"@\/lib\/db\"|from \"@\/lib\/contractors\/queries\"/);
  const sitemap = readFileSync("lib/seo/sitemap-data.ts", "utf8");
  assert.match(sitemap, /PUBLISHED_SITEMAP_CHILD_IDS: readonly number\[\] = \[0\]/);
  const enrichment = readFileSync("lib/contractors/profile-enrichment.ts", "utf8");
  assert.match(enrichment, /export function profileIndexRobots/);
  assert.match(enrichment, /PUBLIC_REGULATORY_SQL/);
  const page = readFileSync("app/contractors/[slug]/page.tsx", "utf8");
  assert.doesNotMatch(page, /canonical:\s*[^\n]*slug allowlist/i);
  const withEntity = buildSourceRegister(profile({
    homeState: "FL",
    licenses: [license({ sourceSystem: "fl_dbpr", externalKey: "CGC0000001" })],
    entities: [{
      id: "ent-1",
      externalKey: "L0000001",
      legalName: "Harborline Residential LLC",
      status: "Active",
      entityType: null,
      formationDate: null,
      principalAddress: null,
      city: "Tampa",
      state: "FL",
      postalCode: null,
      registeredAgentName: null,
      officers: [],
      matchMethod: "exact_name_zip5",
      matchConfidence: 0.99,
      lastVerifiedAt: EXTRACT_AT,
      sourceSystem: "fl_sunbiz",
    }],
  }));
  assert.deepEqual(withEntity.noConfirmedMatch, []);
  assert.match(withEntity.shown.join("\n"), /Florida Sunbiz · Harborline Residential LLC/);
  assert.ok(withEntity.notCheckedOrNotDisplayed.includes(FL_WC_NOT_CHECKED));
});
