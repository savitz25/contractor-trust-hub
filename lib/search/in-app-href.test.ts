import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { absoluteUrl } from "../site";
import { inAppContractorHref } from "./in-app-href";

test("New Jersey search profile links stay on the current origin", () => {
  const absolute = absoluteUrl("/contractors/nj-nj-plb-36bi00990600-a-bruce-rydh");
  assert.equal(absolute, "https://www.contractortrusthub.com/contractors/nj-nj-plb-36bi00990600-a-bruce-rydh");
  assert.equal(inAppContractorHref(absolute), "/contractors/nj-nj-plb-36bi00990600-a-bruce-rydh");
  assert.equal(inAppContractorHref("/contractors/nj-nj-plb-36bi00990600-a-bruce-rydh"), "/contractors/nj-nj-plb-36bi00990600-a-bruce-rydh");
  assert.equal(
    inAppContractorHref("https://www.contractortrusthub.com/verify?state=nj&q=36BI00990600"),
    "/verify?state=nj&q=36BI00990600",
  );
  assert.equal(inAppContractorHref("https://www.njconsumeraffairs.gov/"), "https://www.njconsumeraffairs.gov/");
});

test("search page uses relative in-app profile links and profile SEO stays absolute", () => {
  const page = readFileSync(new URL("../../app/search/page.tsx", import.meta.url), "utf8");
  assert.match(page, /inAppContractorHref\(row\.destination\)/);
  const seo = readFileSync(new URL("../seo/trust-report-seo.ts", import.meta.url), "utf8");
  assert.match(seo, /path = `\/contractors\/\$\{encodeURIComponent\(c\.slug\)\}`/);
  const specialist = readFileSync(new URL("../specialist-execution/contractor-v2.ts", import.meta.url), "utf8");
  assert.match(specialist, /absoluteUrl\(`\/contractors\/\$\{encodeURIComponent\(row\.slug\)\}`\)/);
});

test("search Save to research is labeled as Watch", () => {
  const control = readFileSync(new URL("../../components/ask/SaveToResearch.tsx", import.meta.url), "utf8");
  assert.match(control, /Watch this contractor/);
  assert.match(control, /Watching/);
  assert.doesNotMatch(control, /Save to research/);
  assert.match(control, /watchContractor/);
});
