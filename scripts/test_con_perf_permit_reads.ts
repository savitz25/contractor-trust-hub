import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { loadPermitEvidenceReads } from "../lib/property/permit-evidence-db";

describe("permit evidence request reads", () => {
  it("looks up license ids once and then runs the candidate and count reads", async () => {
    let licenseCalls = 0;
    let candidateCalls = 0;
    let totalCalls = 0;
    const result = await loadPermitEvidenceReads("contractor-1", {
      licenseIds: async () => {
        licenseCalls += 1;
        return ["lic-1"];
      },
      candidates: async (_id, licenseIds) => {
        candidateCalls += 1;
        assert.deepEqual(licenseIds, ["lic-1"]);
        return [];
      },
      total: async (_id, licenseIds) => {
        totalCalls += 1;
        assert.deepEqual(licenseIds, ["lic-1"]);
        return 0;
      },
    });
    assert.equal(licenseCalls, 1);
    assert.equal(candidateCalls, 1);
    assert.equal(totalCalls, 1);
    assert.deepEqual(result, { candidates: [], total: 0 });
  });

  it("does not query permits when the contractor has no licenses", async () => {
    let candidateCalls = 0;
    const result = await loadPermitEvidenceReads("contractor-none", {
      licenseIds: async () => [],
      candidates: async () => {
        candidateCalls += 1;
        return [];
      },
      total: async () => {
        candidateCalls += 1;
        return 0;
      },
    });
    assert.equal(candidateCalls, 0);
    assert.deepEqual(result, { candidates: [], total: 0 });
  });

  it("both Florida profile sections share the request helper", () => {
    const activity = readFileSync("components/contractor/ActivitySection.tsx", "utf8");
    const permits = readFileSync("components/contractor/PermitEvidenceSection.tsx", "utf8");
    assert.match(activity, /getConfirmedDbprPermitEvidenceForRequest\(contractor\.id\)/);
    assert.match(permits, /getConfirmedDbprPermitEvidenceForRequest\(contractor\.id\)/);
    assert.doesNotMatch(activity, /getConfirmedDbprPermitEvidence\(contractor\.id\)/);
    assert.doesNotMatch(permits, /getConfirmedDbprPermitEvidence\(contractor\.id\)/);
  });
});
