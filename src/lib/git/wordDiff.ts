export interface WordSpan {
  text: string;
  changed: boolean;
}

const TOKEN_RE = /(\s+|[^\w\s]+|\w+)/g;

function tokenize(line: string): string[] {
  return line.match(TOKEN_RE) ?? [];
}

const MAX_LCS_CELLS = 250_000;

function lcsKeepMasks(a: string[], b: string[]): { keepA: boolean[]; keepB: boolean[] } {
  const n = a.length;
  const m = b.length;
  const keepA = Array<boolean>(n).fill(false);
  const keepB = Array<boolean>(m).fill(false);

  // Strip common prefix and suffix tokens first so typical single-word edits
  // shrink the DP table to near-zero.
  let prefix = 0;
  const minLen = Math.min(n, m);
  while (prefix < minLen && a[prefix] === b[prefix]) {
    keepA[prefix] = true;
    keepB[prefix] = true;
    prefix++;
  }

  let suffix = 0;
  while (suffix < minLen - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) {
    keepA[n - 1 - suffix] = true;
    keepB[m - 1 - suffix] = true;
    suffix++;
  }

  const midN = n - prefix - suffix;
  const midM = m - prefix - suffix;
  if (midN === 0 || midM === 0 || midN * midM > MAX_LCS_CELLS) {
    return { keepA, keepB };
  }

  const stride = midM + 1;
  const dp = new Int32Array((midN + 1) * stride);

  for (let i = 1; i <= midN; i++) {
    const ai = a[prefix + i - 1];
    const row = i * stride;
    const prevRow = (i - 1) * stride;
    for (let j = 1; j <= midM; j++) {
      if (ai === b[prefix + j - 1]) {
        dp[row + j] = dp[prevRow + j - 1] + 1;
      } else {
        const up = dp[prevRow + j];
        const left = dp[row + j - 1];
        dp[row + j] = up >= left ? up : left;
      }
    }
  }

  let i = midN;
  let j = midM;
  while (i > 0 && j > 0) {
    if (a[prefix + i - 1] === b[prefix + j - 1]) {
      keepA[prefix + i - 1] = true;
      keepB[prefix + j - 1] = true;
      i--;
      j--;
    } else if (dp[(i - 1) * stride + j] >= dp[i * stride + j - 1]) {
      i--;
    } else {
      j--;
    }
  }

  return { keepA, keepB };
}

export function wordDiff(
  oldLine: string,
  newLine: string
): { left: WordSpan[]; right: WordSpan[] } {
  const oldTokens = tokenize(oldLine);
  const newTokens = tokenize(newLine);
  const { keepA, keepB } = lcsKeepMasks(oldTokens, newTokens);
  return {
    left: oldTokens.map((text, idx) => ({ text, changed: !keepA[idx] })),
    right: newTokens.map((text, idx) => ({ text, changed: !keepB[idx] })),
  };
}
