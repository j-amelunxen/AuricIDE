const START = 0;

export function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, START);
}

export const LIMIT = 100;
