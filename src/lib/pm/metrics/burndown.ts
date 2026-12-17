import { minMax } from '@/lib/arrayUtils';
import {
  type HistoryEntry,
  type TicketInfo,
  type BurndownPoint,
  type BurndownOptions,
  DAY_MS,
  DISCARDED_STATUS,
} from './types';
import { parseHistoryTime, startOfUtcDay, utcDay } from './time';
import { finalCompletions } from './ticketMetrics';

export function computeBurndown(
  history: HistoryEntry[],
  tickets: TicketInfo[],
  options: BurndownOptions = {}
): BurndownPoint[] {
  if (history.length === 0) return [];

  const { trailingDays, forecastDays = 0, throughputPerDay = 0, now = Date.now() } = options;

  const stamps = history.map((e) => parseHistoryTime(e.changedAt));
  const [minTs, maxTs] = minMax(stamps);
  const firstDay = startOfUtcDay(minTs);
  // The line runs to today even when nothing has moved since: a burndown that
  // stops at the last event reads as if the project stopped there too.
  const lastDay = Math.max(startOfUtcDay(maxTs), startOfUtcDay(now));

  const liveIds = new Set(tickets.filter((t) => t.status !== DISCARDED_STATUS).map((t) => t.id));

  // Scope per day: a ticket counts from the day it was created. Tickets whose
  // creation predates the history (or was never recorded) count from day one.
  const createdPerDay = new Map<string, number>();
  let scopeBeforeHistory = liveIds.size;
  for (const entry of history) {
    if (entry.fromStatus !== null || !liveIds.has(entry.ticketId)) continue;
    const day = utcDay(parseHistoryTime(entry.changedAt));
    createdPerDay.set(day, (createdPerDay.get(day) ?? 0) + 1);
    scopeBeforeHistory--;
  }

  const completionsPerDay = new Map<string, number>();
  for (const completion of finalCompletions(history, tickets).values()) {
    const day = utcDay(completion.at);
    completionsPerDay.set(day, (completionsPerDay.get(day) ?? 0) + 1);
  }

  // When trailingDays is set and the earliest event is far in the past, fold
  // pre-window deltas directly so we don't iterate thousands of unused days.
  let startMs = firstDay;
  let scope = scopeBeforeHistory;
  let completed = 0;
  if (trailingDays !== undefined && trailingDays > 0) {
    const windowStart = lastDay - (trailingDays - 1) * DAY_MS;
    if (windowStart > firstDay) {
      startMs = windowStart;
      const windowStartDay = utcDay(windowStart);
      for (const [day, count] of createdPerDay) {
        if (day < windowStartDay) scope += count;
      }
      for (const [day, count] of completionsPerDay) {
        if (day < windowStartDay) completed += count;
      }
    }
  }

  const points: BurndownPoint[] = [];
  for (let ms = startMs; ms <= lastDay; ms += DAY_MS) {
    const date = utcDay(ms);
    scope += createdPerDay.get(date) ?? 0;
    completed += completionsPerDay.get(date) ?? 0;
    points.push({ date, scope, remaining: scope - completed, forecast: null, completed });
  }

  const real = trailingDays !== undefined ? points.slice(-trailingDays) : points;

  if (forecastDays <= 0 || throughputPerDay <= 0 || real.length === 0) return real;

  // The forecast starts where the real line is, so the two meet rather than
  // running as two disconnected series.
  const last = real[real.length - 1];
  let remaining = last.remaining ?? 0;
  last.forecast = remaining;

  const forecast: BurndownPoint[] = [];
  let ms = Date.parse(`${last.date}T00:00:00Z`);
  for (let i = 0; i < forecastDays; i++) {
    ms += DAY_MS;
    remaining = Math.max(remaining - throughputPerDay, 0);
    forecast.push({
      date: utcDay(ms),
      scope: last.scope,
      remaining: null,
      completed: last.completed,
      forecast: Math.round(remaining * 100) / 100,
    });
    // The line has landed. Trailing zeroes would stretch the axis by weeks of
    // nothing and make the drop look far shallower than it is.
    if (remaining === 0) break;
  }

  return [...real, ...forecast];
}
