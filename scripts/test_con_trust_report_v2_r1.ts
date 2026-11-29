import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { displayStatusLabel } from "../lib/contractors/format";
import {
  authoritativeLicenseStatus,
  FL_DISCIPLINE_NOT_DISPLAYED,
  FL_LICENSE_ONLY_SENTENCE,
  FL_WC_NOT_CHECKED,
  STATUS_UNVERIFIED,
  WA_BOND_INSURANCE_OMISSION,
} from "../lib/contractors/license-status";
import { buildSourceRegister, shouldOmitFloridaDisciplineModule } from "../lib/contractors/source-register";
import type { ContractorDetail, LicenseDetail } from "../lib/contractors/types";
import { profileIndexRobots } from "../lib/contractors/profile-enrichment";
import { trustReportCopy, trustReportJsonLd, trustReportMetadata } from "../lib/seo/trust-report-seo";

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
