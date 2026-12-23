import { useStore } from '@/lib/store';

/**
 * Re-evaluates what a change to the project's files can settle. Called after
 * a burst of file events, and again when the project file list has caught up
 * with them: `file_exists` reads that list, and on a large project the list
 * lands later than the events do.
 */
export function recheckEvidenceAfterFileChange(): void {
  // Lazy: the engine itself skips goals without machine predicates, so a
  // quiet project costs nothing here.
  if (useStore.getState().goalStationsDraft.length === 0) return;
  void import('@/lib/evidence/engine').then((m) => {
    // Judged stations wait for an agent to finish; asking the judge again on
    // every burst of saves costs a model call each time.
    void m.checkFrontStations(undefined, { skipJudged: true });
    // An out-of-band MCP agent may have claimed a station done; judge it.
    // Each claim is judged once, so repeating this per burst is cheap.
    void m.checkClaimedStations();
  });
}
