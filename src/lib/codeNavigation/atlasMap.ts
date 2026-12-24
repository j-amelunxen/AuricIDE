import { dagrePositions } from '@/lib/graph/dagreLayout';
import { fileLabel } from './fileLabel';
import { resolvedFirst } from './resolvedFirst';
import type { AtlasFile, AtlasView, CodeLocation, SymbolResults } from './types';

/** How many code files a map draws, the open file included. The rest is counted. */
export const MAX_USING_BOXES = 8;
/** How many documents a map draws. The rest is counted. */
export const MAX_DOCUMENT_BOXES = 3;

export const ATLAS_BOX_WIDTH = 212;
export const ATLAS_BOX_HEIGHT = 64;
export const ATLAS_MORE_HEIGHT = 30;
const BOX_GAP = 12;
const COLUMN_GAP = 64;

/** The declaring file, the open file, another file that uses the symbol, a document. */
export type AtlasBoxKind = 'declaration' | 'current' | 'usage' | 'document';
type FileBoxKind = Exclude<AtlasBoxKind, 'declaration'>;

export interface AtlasBox {
  id: string;
  kind: AtlasBoxKind;
  /** The file's name, or the symbol's name where no file declares it. */
  title: string;
  /** The folder inside the project. Empty where there is no file. */
  folder: string;
  /** What the box says about itself: "2 usages", "Declared here". */
  note: string;
  /** The whole box in one sentence, for the list that stands in for the drawing. */
  summary: string;
  /** A declaration that sits in the open file. */
  inOpenFile: boolean;
  /** The places in the file, resolved ones first. A click goes to the first one. */
  locations: CodeLocation[];
}

/** The files a map does not draw, and the list that names all of them. */
export interface AtlasMore {
  id: string;
  label: string;
  results: SymbolResults;
}

export interface AtlasEdge {
  id: string;
  source: string;
  target: string;
  kind: FileBoxKind | 'more';
}

export interface AtlasMap {
  symbol: AtlasView['symbol'];
  /** The declaration first, then the files that use the symbol, then the documents. */
  boxes: AtlasBox[];
  more: AtlasMore[];
  edges: AtlasEdge[];
  /** Nothing uses or mentions the symbol. */
  alone: boolean;
}

const DECLARATION = 'declaration';

const counted = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

function declarationBox(
  { symbol, declaration }: AtlasView,
  openPath: string | undefined,
  rootPath: string | null
): AtlasBox {
  if (!declaration) {
    return {
      id: DECLARATION,
      kind: 'declaration',
      title: symbol.name,
      folder: '',
      note: 'No declaration in this project',
      summary: `No declaration of ${symbol.name} in this project`,
      inOpenFile: false,
      locations: [],
    };
  }
  const { shown, fileName, folder } = fileLabel(declaration.path, rootPath);
  const inOpenFile = declaration.path === openPath;
  return {
    id: DECLARATION,
    kind: 'declaration',
    title: fileName,
    folder,
    note: 'Declared here',
    summary: `Declared in ${inOpenFile ? 'this file, ' : ''}${shown}, line ${declaration.line}`,
    inOpenFile,
    locations: [declaration],
  };
}

function fileBox(
  { path, locations }: AtlasFile,
  kind: FileBoxKind,
  rootPath: string | null
): AtlasBox & { kind: FileBoxKind } {
  const { shown, fileName, folder } = fileLabel(path, rootPath);
  const isDocument = kind === 'document';
  const count = counted(locations.length, isDocument ? 'mention' : 'usage');
  const byName = locations.length > 0 && locations.every((location) => location.candidate);
  const lead = { current: 'This file,', usage: 'Used in', document: 'Mentioned in' }[kind];
  return {
    id: `${isDocument ? 'mention' : 'usage'}:${path}`,
    kind,
    title: fileName,
    folder,
    note: byName ? `${count} by name` : count,
    summary: `${lead} ${shown}: ${count}${byName ? ', found by name' : ''}`,
    inOpenFile: kind === 'current',
    locations: resolvedFirst(locations),
  };
}

function leftOut(kind: 'usages' | 'mentions', view: AtlasView, drawn: number): AtlasMore[] {
  const files = kind === 'usages' ? view.usedBy : view.mentions;
  const hidden = files.length - drawn;
  if (hidden <= 0) return [];
  const noun = kind === 'usages' ? counted(hidden, 'more file') : counted(hidden, 'more document');
  return [
    {
      id: `more:${kind}`,
      label: `and ${noun}`,
      results: {
        kind,
        name: view.symbol.name,
        locations: files.flatMap((file) => file.locations),
        // The file limit is that of the search for usages. Documents are not cut by it.
        ...(kind === 'usages' && view.truncated ? { truncated: true } : {}),
      },
    },
  ];
}

/**
 * What the map of one symbol draws: the declaration, and around it the files
 * that use the symbol (the open one marked) and the documents that mention it. A large answer is cut to a readable number of boxes; what is
 * left out is counted and can be listed in full.
 */
export function buildAtlasMap(
  view: AtlasView,
  openPath: string | undefined,
  rootPath: string | null
): AtlasMap {
  // The files keep the order of the answer, so the map holds still while the
  // user walks from one of them to the next. Only the open file is never cut.
  const isOpen = (file: AtlasFile) => file.path === openPath;
  const first = view.usedBy.slice(0, MAX_USING_BOXES);
  const openBehindTheCut = view.usedBy.slice(MAX_USING_BOXES).find(isOpen);
  const using = (
    openBehindTheCut ? [...first.slice(0, MAX_USING_BOXES - 1), openBehindTheCut] : first
  ).map((file) => fileBox(file, isOpen(file) ? 'current' : 'usage', rootPath));
  const documents = view.mentions
    .slice(0, MAX_DOCUMENT_BOXES)
    .map((file) => fileBox(file, 'document', rootPath));
  const more = [
    ...leftOut('usages', view, using.length),
    ...leftOut('mentions', view, documents.length),
  ];

  const around = [...using, ...documents];
  const toDeclaration = (id: string, kind: AtlasEdge['kind']): AtlasEdge => ({
    id: `${id}->${DECLARATION}`,
    source: id,
    target: DECLARATION,
    kind,
  });
  return {
    symbol: view.symbol,
    boxes: [declarationBox(view, openPath, rootPath), ...around],
    more,
    edges: [
      ...around.map((box) => toDeclaration(box.id, box.kind)),
      ...more.map((rest) => toDeclaration(rest.id, 'more')),
    ],
    alone: view.usedBy.length === 0 && view.mentions.length === 0,
  };
}

/** How the map is drawn: the declaration beside its files, or above them. */
export type AtlasShape = 'beside' | 'below';

/** How far the files stand in from the declaration above them. */
const INDENT = 28;
/** The room a map of two columns needs, with a margin, to be drawn at full size. */
const WIDTH_OF_TWO_COLUMNS = Math.ceil((2 * ATLAS_BOX_WIDTH + COLUMN_GAP) / 0.92);

/**
 * Two columns are easier to read, and a panel that is too narrow for them
 * would shrink them until the names are not. There the map is one column.
 * A panel that is not measured yet counts as wide.
 */
export function atlasShapeFor(panelWidth: number): AtlasShape {
  return panelWidth > 0 && panelWidth < WIDTH_OF_TWO_COLUMNS ? 'below' : 'beside';
}

/**
 * Where each box goes, by its top-left corner. Files and documents are one
 * column in the order of the map; the declaration stands to their right, or
 * above them where the panel is narrow.
 */
export function layoutAtlasMap(
  map: AtlasMap,
  shape: AtlasShape = 'beside'
): Map<string, { x: number; y: number }> {
  const [declaration, ...around] = map.boxes;
  const [moreUsages, moreMentions] = ['more:usages', 'more:mentions'].map((id) =>
    map.more.filter((rest) => rest.id === id).map(() => ({ id, height: ATLAS_MORE_HEIGHT }))
  );
  const sized = (box: AtlasBox) => ({ id: box.id, height: ATLAS_BOX_HEIGHT });
  const column = [
    ...around.filter((box) => box.kind !== 'document').map(sized),
    ...moreUsages,
    ...around.filter((box) => box.kind === 'document').map(sized),
    ...moreMentions,
  ];

  // Dagre places the two columns, and orders the left one to its own liking.
  const positions =
    shape === 'beside'
      ? dagrePositions(
          [sized(declaration), ...column].map((box) => ({ ...box, width: ATLAS_BOX_WIDTH })),
          map.edges,
          { rankdir: 'LR', nodesep: BOX_GAP, ranksep: COLUMN_GAP }
        )
      : new Map([[declaration.id, { x: 0, y: 0 }]]);
  const left = shape === 'beside' ? (id: string) => positions.get(id)!.x : () => INDENT;

  let y =
    shape === 'beside'
      ? Math.min(...column.map(({ id }) => positions.get(id)!.y))
      : ATLAS_BOX_HEIGHT + 2 * BOX_GAP;
  for (const { id, height } of column) {
    positions.set(id, { x: left(id), y });
    y += height + BOX_GAP;
  }
  return positions;
}

/** The room a laid-out map takes, measured from its top-left corner. */
export function atlasExtent(
  map: AtlasMap,
  positions: Map<string, { x: number; y: number }>
): { width: number; height: number } {
  const ends = [
    ...map.boxes.map(({ id }) => ({ id, height: ATLAS_BOX_HEIGHT })),
    ...map.more.map(({ id }) => ({ id, height: ATLAS_MORE_HEIGHT })),
  ].map(({ id, height }) => {
    const { x, y } = positions.get(id)!;
    return { right: x + ATLAS_BOX_WIDTH, bottom: y + height };
  });
  return {
    width: Math.max(...ends.map((end) => end.right)),
    height: Math.max(...ends.map((end) => end.bottom)),
  };
}

/** Below this the names in the boxes are too small to read. */
export const ATLAS_MIN_ZOOM = 0.4;

/**
 * The view of a map that reads from the top, as a list does: it begins under
 * the panel's top edge, in the middle of its width, at full size. A map too
 * large for the panel is shrunk until all of it shows.
 */
export function viewFromTheTop(
  extent: { width: number; height: number },
  panel: { width: number; height: number },
  margin = 16
): { x: number; y: number; zoom: number } {
  const fits = Math.min(
    (panel.width - 2 * margin) / extent.width,
    (panel.height - 2 * margin) / extent.height,
    1
  );
  const zoom = Math.max(fits, ATLAS_MIN_ZOOM);
  return { x: Math.max((panel.width - extent.width * zoom) / 2, margin), y: margin, zoom };
}
