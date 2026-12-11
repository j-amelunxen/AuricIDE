import type { SupervisorManager } from '@/lib/tauri/supervisorManagers';
import { supervisorRunsList } from '@/lib/tauri/supervisorRuns';

import { MANAGER_INSTRUCTIONS_FILE } from './managerRail';
import { withoutTrailingSlash } from '@/lib/paths/withoutTrailingSlash';

/** The instructions file inside a manager's run folder. */
export const instructionsPathOf = (runPath: string) =>
  `${withoutTrailingSlash(runPath)}/${MANAGER_INSTRUCTIONS_FILE}`;

/**
 * The registry stores the run folder's name only, so resolve its absolute path
 * from the runs list.
 */
export async function managerRunPath(manager: SupervisorManager): Promise<string | null> {
  const runs = await supervisorRunsList();
  return runs.find((candidate) => candidate.name === manager.runDir)?.path ?? null;
}

export async function managerInstructionsPath(manager: SupervisorManager): Promise<string | null> {
  const path = await managerRunPath(manager);
  return path ? instructionsPathOf(path) : null;
}
