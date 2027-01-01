import { freshMilestones } from "./milestones";
import type { CreateProjectInput, Project } from "./types";

export function newProjectId(): string {
  return `proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function buildProject(input: CreateProjectInput, now = new Date().toISOString()): Project {
  return {
    id: input.id || newProjectId(),
    title: input.title || `${input.projectType?.replace(/_/g, " ") || "Home"} project`,
    projectType: input.projectType || "general_contracting",
    status: input.status || "planning",
    address: input.address,
    zip: input.zip,
    city: input.city,
    county: input.county,
    propertyId: input.propertyId,
    contractAmount: input.contractAmount ?? null,
    contractorSlug: input.contractorSlug,
    contractorName: input.contractorName,
    contractorLicenseKey: input.contractorLicenseKey,
    watchContractor: Boolean(input.watchContractor),
    milestones: freshMilestones(),
    payments: [],
    documents: [],
    notes: input.notes,
    createdAt: now,
    updatedAt: now,
    idempotencyKey: input.idempotencyKey,
  };
}
