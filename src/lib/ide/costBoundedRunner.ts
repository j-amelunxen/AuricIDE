/**
 * Runs a job at most a fixed share of the time. After a run that took `cost`
 * the next one waits `cost * (1 / share - 1)`: at a tenth, a 20 ms job rests
 * 180 ms and a 20 s job rests three minutes.
 *
 * The project file list needs this. It is rebuilt by walking the whole
 * project, so its cost grows with the project while the events that ask for
 * it do not: in a folder of a million files every created file started a walk
 * of twenty seconds, back to back. A rest sized by the last run keeps a small
 * project instant and a huge one from doing nothing else.
 *
 * Requests made while a run or a rest is under way become one run at the end
 * of the rest. Nothing runs unless it was asked for.
 */
export interface CostBoundedRunner {
  request(): void;
  /** Forgets what earlier runs cost, for when they say nothing about the next one. */
  reset(): void;
  dispose(): void;
}

export function createCostBoundedRunner(
  run: () => Promise<void>,
  share: number,
  now: () => number = Date.now
): CostBoundedRunner {
  let running = false;
  let requested = false;
  let restUntil = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A run that was under way when `reset` was called earns no rest.
  let epoch = 0;

  const stopTimer = () => {
    clearTimeout(timer);
    timer = undefined;
  };

  const start = () => {
    requested = false;
    running = true;
    const began = now();
    const startedIn = epoch;
    void run()
      .catch(() => undefined)
      .finally(() => {
        running = false;
        if (startedIn === epoch) restUntil = now() + (now() - began) * (1 / share - 1);
        if (requested) schedule();
      });
  };

  function schedule(): void {
    if (running || timer !== undefined) return;
    const wait = restUntil - now();
    if (wait <= 0) {
      start();
      return;
    }
    timer = setTimeout(() => {
      timer = undefined;
      if (requested) start();
    }, wait);
  }

  return {
    request() {
      requested = true;
      schedule();
    },
    reset() {
      epoch += 1;
      restUntil = 0;
      stopTimer();
      if (requested) schedule();
    },
    dispose() {
      requested = false;
      stopTimer();
    },
  };
}
