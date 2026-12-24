import { describe, expect, it } from 'vitest';
import { isNavigablePath } from './languages';

const listed = ['ts', 'tsx', 'js'];

describe('isNavigablePath', () => {
  it('goes by the file extension, whatever its case', () => {
    expect(isNavigablePath('/workspace/src/sum.ts', listed)).toBe(true);
    expect(isNavigablePath('/workspace/src/View.TSX', listed)).toBe(true);
    expect(isNavigablePath('C:\\work\\sum.js', listed)).toBe(true);
  });

  it('takes the module flavours of TypeScript when the backend lists them', () => {
    const withModules = [...listed, 'mts', 'cts'];
    expect(isNavigablePath('/workspace/src/sum.mts', withModules)).toBe(true);
    expect(isNavigablePath('/workspace/src/sum.cts', withModules)).toBe(true);
    expect(isNavigablePath('/workspace/src/sum.mts', listed)).toBe(false);
  });

  it('leaves out files the backend did not list', () => {
    expect(isNavigablePath('/workspace/README.md', listed)).toBe(false);
    expect(isNavigablePath('/workspace/src/main.rs', listed)).toBe(false);
    expect(isNavigablePath('/workspace/sum.ts', [])).toBe(false);
  });

  it('does not take a folder or a bare name for an extension', () => {
    expect(isNavigablePath('/workspace/my.ts/notes', listed)).toBe(false);
    expect(isNavigablePath('/workspace/ts', listed)).toBe(false);
    expect(isNavigablePath(undefined, listed)).toBe(false);
  });
});
