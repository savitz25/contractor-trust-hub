import { buildProject } from "./build-project";
import { normalizeProjectCreateIdempotencyKey } from "./idempotency";
import type { CreateProjectInput, Project } from "./types";

type StoredCreate = {
  project: Project;
  fingerprint: string;
};

const creates = new Map<string, StoredCreate>();

function fingerprint(input: CreateProjectInput): string {
  return JSON.stringify({
    title: input.title ?? "",
    projectType: input.projectType ?? "",
    status: input.status ?? "",
    address: input.address ?? "",
    zip: input.zip ?? "",
    city: input.city ?? "",
    county: input.county ?? "",
    propertyId: input.propertyId ?? "",
    contractorSlug: input.contractorSlug ?? "",
    contractorName: input.contractorName ?? "",
    contractorLicenseKey: input.contractorLicenseKey ?? "",
    watchContractor: Boolean(input.watchContractor),
    notes: input.notes ?? "",
  });
}

export function resetServerProjectCreates(): void {
  creates.clear();
}

export function createProjectOnServer(
  input: CreateProjectInput,
): { ok: true; project: Project; replayed: boolean } | { ok: false; error: "idempotency_key_required" | "idempotency_conflict" } {
  const idempotencyKey = normalizeProjectCreateIdempotencyKey(input.idempotencyKey);
  if (!idempotencyKey) return { ok: false, error: "idempotency_key_required" };

  const nextFingerprint = fingerprint(input);
  const existing = creates.get(idempotencyKey);
  if (existing) {
    if (existing.fingerprint !== nextFingerprint) {
      return { ok: false, error: "idempotency_conflict" };
    }
    return { ok: true, project: existing.project, replayed: true };
  }

  const project = buildProject({ ...input, idempotencyKey });
  creates.set(idempotencyKey, { project, fingerprint: nextFingerprint });
  return { ok: true, project, replayed: false };
}
