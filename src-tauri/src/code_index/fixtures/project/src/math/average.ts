import { sum } from './sum';

export function average(values: number[]): number {
  return values.length === 0 ? 0 : sum(values) / values.length;
}
