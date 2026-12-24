export interface Circle {
  radius: number;
  area(): number;
}

export class Disc implements Circle {
  radius = 1;

  area(): number {
    return Math.PI * this.radius * this.radius;
  }
}

export enum Tone {
  Light,
  Dark = 'dark',
}

export type Outline = { width: number };
