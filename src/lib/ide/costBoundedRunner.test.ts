import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCostBoundedRunner } from './costBoundedRunner';

/** A job whose runs finish when the test says so, after the time it advanced. */
function controlledJob() {
  const finishers: Array<(error?: Error) => void> = [];
  const run = vi.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        finishers.push((error) => (error ? reject(error) : resolve()));
      })
  );
  const finishAfter = async (costMs: number, error?: Error) => {
    await vi.advanceTimersByTimeAsync(costMs);
    finishers.shift()?.(error);
    await vi.advanceTimersByTimeAsync(0);
  };
  return { run, finishAfter };
}

describe('createCostBoundedRunner', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs at once when nothing is owed', () => {
    const { run } = controlledJob();
    createCostBoundedRunner(run, 0.1).request();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('does not run without a request', async () => {
    const { run, finishAfter } = controlledJob();
    createCostBoundedRunner(run, 0.1).request();
    await finishAfter(100);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('rests nine times the cost of a run at a tenth of the time', async () => {
    const { run, finishAfter } = controlledJob();
    const runner = createCostBoundedRunner(run, 0.1);
    runner.request();
    await finishAfter(100);

    runner.request();
    runner.request();
    runner.request();
    await vi.advanceTimersByTimeAsync(899);
    expect(run).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('a cheap run is followed by a short rest', async () => {
    const { run, finishAfter } = controlledJob();
    const runner = createCostBoundedRunner(run, 0.1);
    runner.request();
    await finishAfter(2);

    runner.request();
    await vi.advanceTimersByTimeAsync(18);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('folds requests made during a run into one run after the rest', async () => {
    const { run, finishAfter } = controlledJob();
    const runner = createCostBoundedRunner(run, 0.1);
    runner.request();
    runner.request();
    runner.request();
    expect(run).toHaveBeenCalledTimes(1);

    await finishAfter(100);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(900);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('a failed run costs what it took and does not stop later runs', async () => {
    const { run, finishAfter } = controlledJob();
    const runner = createCostBoundedRunner(run, 0.1);
    runner.request();
    await finishAfter(100, new Error('walk failed'));

    runner.request();
    await vi.advanceTimersByTimeAsync(899);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('reset forgets the rest, so a waiting request runs now', async () => {
    const { run, finishAfter } = controlledJob();
    const runner = createCostBoundedRunner(run, 0.1);
    runner.request();
    await finishAfter(20_000);

    runner.request();
    runner.reset();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('reset during a run drops the rest that run would have earned', async () => {
    const { run, finishAfter } = controlledJob();
    const runner = createCostBoundedRunner(run, 0.1);
    runner.request();
    runner.reset();
    await finishAfter(20_000);

    runner.request();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('dispose cancels a waiting request', async () => {
    const { run, finishAfter } = controlledJob();
    const runner = createCostBoundedRunner(run, 0.1);
    runner.request();
    await finishAfter(100);

    runner.request();
    runner.dispose();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
