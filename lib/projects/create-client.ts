import {
  PROJECT_CREATE_IDEMPOTENCY_HEADER,
  newProjectCreateIdempotencyKey,
} from "./idempotency";
import { createProject } from "./store";
import type { CreateProjectInput, Project } from "./types";

export type ProjectCreateLock = { current: boolean };

/** Guest creates stay on this device. Signed-in creates may ask the server
 *  only for a project id keyed by the idempotency key. */
export async function createProjectAttempt(options: {
  signedIn: boolean;
  input: CreateProjectInput;
  fetchFn?: typeof fetch;
}): Promise<Project> {
  const idempotencyKey = options.input.idempotencyKey ?? newProjectCreateIdempotencyKey();
  let serverId: string | undefined;
  if (options.signedIn) {
    const fetchFn = options.fetchFn ?? fetch;
    try {
      const response = await fetchFn("/api/projects", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [PROJECT_CREATE_IDEMPOTENCY_HEADER]: idempotencyKey,
        },
        body: JSON.stringify({ idempotencyKey }),
      });
      if (response.ok) {
        const payload = (await response.json()) as { project?: { id?: string } };
        if (payload.project?.id) serverId = payload.project.id;
      }
    } catch {
      // Signed-in create still completes on this device if the request fails.
    }
  }
  return createProject({ ...options.input, idempotencyKey, id: serverId });
}

export async function createProjectOnce(
  lock: ProjectCreateLock,
  options: {
    signedIn: boolean;
    input: CreateProjectInput;
    fetchFn?: typeof fetch;
  },
): Promise<Project | null> {
  if (lock.current) return null;
  lock.current = true;
  try {
    return await createProjectAttempt(options);
  } catch (error) {
    lock.current = false;
    throw error;
  }
}
