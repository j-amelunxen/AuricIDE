export interface HeadingRange {
  level: number;
  from: number;
  to: number;
  title: string;
  lineNumber: number;
}

/** An ATX heading line (`#` to `######`): its level and trimmed title, else null. */
export function matchHeadingLine(line: string): { level: number; title: string } | null {
  const match = /^(#{1,6})\s+(.*)$/.exec(line);
  return match ? { level: match[1].length, title: match[2].trim() } : null;
}

/**
 * Extract ATX-style headings (#-######) from markdown text in a single pass.
 * Skips headings inside fenced code blocks without splitting the whole text twice.
 */
export function extractHeadings(text: string): HeadingRange[] {
  if (!text) return [];

  const headings: { level: number; from: number; title: string; lineNumber: number }[] = [];
  let inFence = false;
  let offset = 0;
  let lineNumber = 1;
  const len = text.length;

  while (offset <= len) {
    const nl = text.indexOf('\n', offset);
    const end = nl === -1 ? len : nl;
    const line = text.slice(offset, end);

    if (line.startsWith('```')) {
      inFence = !inFence;
    } else if (!inFence && line.charCodeAt(0) === 35 /* '#' */) {
      const match = matchHeadingLine(line);
      if (match) {
        headings.push({
          level: match.level,
          from: offset,
          title: match.title,
          lineNumber,
        });
      }
    }

    if (nl === -1) break;
    offset = nl + 1;
    lineNumber++;
  }

  // Compute `to` for each heading: extends to just before the next heading
  // of any level, or EOF
  const result: HeadingRange[] = new Array(headings.length);
  for (let i = 0; i < headings.length; i++) {
    const heading = headings[i];
    const nextHeading = headings[i + 1];
    result[i] = {
      level: heading.level,
      from: heading.from,
      to: nextHeading ? nextHeading.from - 1 : len,
      title: heading.title,
      lineNumber: heading.lineNumber,
    };
  }

  return result;
}

/**
 * Build the hierarchical heading breadcrumb path for the given cursor line.
 * Returns the chain of headings (e.g. [H1, H2, H3]) the cursor is currently inside.
 */
export function getHeadingBreadcrumbs(
  headings: HeadingRange[],
  cursorLine: number
): HeadingRange[] {
  const stack: HeadingRange[] = [];

  for (const heading of headings) {
    if (heading.lineNumber > cursorLine) break;

    // Pop headings with level >= current to maintain hierarchy
    while (stack.length > 0 && stack[stack.length - 1].level >= heading.level) {
      stack.pop();
    }
    stack.push(heading);
  }

  return stack;
}
