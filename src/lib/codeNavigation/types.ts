/** A span of the open file's text, in UTF-16 units (what the editor counts). */
export interface CodeRange {
  from: number;
  to: number;
}

/** Where one variable appears in the open file. `ranges` is sorted and includes the declaration. */
export interface CodeOccurrences {
  ranges: CodeRange[];
  declaration: CodeRange | null;
}

/** A place in a project file. Line and column are one-based, column and length in UTF-16 units. */
export interface CodeLocation {
  path: string;
  line: number;
  column: number;
  length: number;
  lineText: string;
  /**
   * Found by the spelling of the name alone: a member such as `client.send()`,
   * or a name whose import could not be followed. Left out when resolved.
   */
  candidate?: true;
}

/** The answer to Find Usages: the places, sorted by path and line, without the declaration. */
export interface CodeUsages {
  locations: CodeLocation[];
  /**
   * The search by name stopped at its file limit, so places in the files it
   * did not read are missing. Left out when nothing was cut.
   */
  truncated?: true;
}

/** What can be asked about the name under the caret. */
export type SymbolQuestion = 'declarations' | 'usages';

/**
 * A list of places for one name: the answer to Go to Declaration or Find
 * Usages, or the documents of a map that mention the name.
 */
export interface SymbolResults {
  kind: SymbolQuestion | 'mentions';
  name: string;
  locations: CodeLocation[];
  /** The answer came in during the project scan, so files not read yet are missing from it. */
  whileIndexing?: true;
  /** The search by name behind the list stopped at its file limit. */
  truncated?: true;
}

/** How far the background scan of a project is. `indexed` of `total` files are read. */
export interface CodeIndexStatus {
  projectRoot: string;
  state: 'idle' | 'scanning' | 'ready';
  indexed: number;
  total: number;
}

/** One file of a map, with the places in it. */
export interface AtlasFile {
  path: string;
  locations: CodeLocation[];
}

/** The surroundings of one symbol: where it is declared, used and mentioned. */
export interface AtlasView {
  symbol: { name: string; kind: string };
  declaration: CodeLocation | null;
  /** Code files that use the symbol, the open file included. */
  usedBy: AtlasFile[];
  /** Markdown files that mention it. */
  mentions: AtlasFile[];
  /** The search by name behind `usedBy` stopped at its file limit. Left out when nothing was cut. */
  truncated?: true;
}
