import { baseName } from '@/lib/paths/baseName';
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationNodeDatum,
} from 'd3-force';
import type { LinkIndexEntry } from '@/lib/markdown/types';
import { findWikiTargetPath } from '@/lib/markdown/wikiLinkParser';

export const LINK_GRAPH_NODE_WIDTH = 180;
export const LINK_GRAPH_NODE_HEIGHT = 58;
const NODE_SPACING = Math.hypot(LINK_GRAPH_NODE_WIDTH, LINK_GRAPH_NODE_HEIGHT) + 18;

export interface LinkGraphNodeData {
  [key: string]: unknown;
  label: string;
  fullPath: string | null;
  isActive: boolean;
  isBroken: boolean;
  linkCount: number;
  backlinkCount: number;
}

export interface LinkGraphNode {
  id: string;
  type: 'linkGraph';
  position: { x: number; y: number };
  data: LinkGraphNodeData;
}

export interface LinkGraphEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
  type?: 'straight';
}

export interface LinkGraphInput {
  linkIndex: Map<string, LinkIndexEntry>;
  brokenLinks: Map<string, string[]>;
  allFilePaths: string[];
  activeFilePath: string | null;
}

export interface LinkGraphResult {
  nodes: LinkGraphNode[];
  edges: LinkGraphEdge[];
}

function basename(filePath: string): string {
  return baseName(filePath.replaceAll('\\', '/')).toLowerCase();
}

type Position = LinkGraphNode['position'];
type ForceNode = SimulationNodeDatum & { id: string };

function placeNodes(ids: Set<string>, edges: LinkGraphEdge[]): Map<string, Position> {
  const linked = new Set(edges.flatMap(({ source, target }) => [source, target]));
  const core: ForceNode[] = [];
  const detached: string[] = [];
  for (const id of [...ids].sort()) {
    if (linked.has(id)) core.push({ id });
    else detached.push(id);
  }

  // Settle the simulation before rendering, so opening the graph gives it a
  // stable layout and leaves panning, zooming and dragging to the user.
  if (core.length > 0) {
    forceSimulation(core)
      .stop()
      .force(
        'links',
        forceLink<ForceNode, LinkGraphEdge>(edges.map((edge) => ({ ...edge })))
          .id((node) => node.id)
          .distance(NODE_SPACING * 1.15)
      )
      .force('repel', forceManyBody().strength(-600))
      .force('collide', forceCollide(NODE_SPACING / 2).iterations(3))
      .force('x', forceX().strength(0.06))
      .force('y', forceY().strength(0.06))
      .tick(200);
  }

  const positions = new Map<string, Position>();
  let coreRadius = 0;
  for (const { id, x = 0, y = 0 } of core) {
    positions.set(id, { x, y });
    coreRadius = Math.max(coreRadius, Math.hypot(x, y));
  }

  // Unlinked notes fill concentric rings, leaving the connections readable
  // in the middle even when most files have no wiki-links.
  let placed = 0;
  for (let radius = coreRadius + NODE_SPACING; placed < detached.length; radius += NODE_SPACING) {
    const capacity = Math.floor(Math.PI / Math.asin(NODE_SPACING / (2 * radius)));
    const count = Math.min(capacity, detached.length - placed);
    for (let i = 0; i < count; i++) {
      const angle = (2 * Math.PI * i) / count - Math.PI / 2;
      positions.set(detached[placed++], {
        x: radius * Math.cos(angle),
        y: radius * Math.sin(angle),
      });
    }
  }

  let left = Infinity;
  let top = Infinity;
  for (const { x, y } of positions.values()) {
    left = Math.min(left, x);
    top = Math.min(top, y);
  }
  for (const position of positions.values()) {
    position.x -= left;
    position.y -= top;
  }
  return positions;
}

export function layoutLinkGraph(input: LinkGraphInput): LinkGraphResult {
  const { linkIndex, brokenLinks, allFilePaths, activeFilePath } = input;

  if (linkIndex.size === 0 && allFilePaths.length === 0) {
    return { nodes: [], edges: [] };
  }

  const paths = [...new Set([...allFilePaths, ...linkIndex.keys()])];
  const basenameToPath = new Map<string, string>();
  for (const path of paths) {
    const name = basename(path);
    if (!basenameToPath.has(name)) basenameToPath.set(name, path);
  }
  const resolveTarget = (name: string) =>
    name.includes('/') ? findWikiTargetPath(paths, name) : basenameToPath.get(name);

  const nodeIds = new Set(linkIndex.keys());
  const ghosts = new Map<string, string>();
  for (const brokenTargets of brokenLinks.values()) {
    for (const target of brokenTargets) {
      const name = target.toLowerCase();
      if (name && !resolveTarget(name)) {
        const ghostId = `missing:${name}`;
        ghosts.set(ghostId, name);
        nodeIds.add(ghostId);
      }
    }
  }

  const edges: LinkGraphEdge[] = [];
  const linkCounts = new Map<string, number>();
  const backlinkCounts = new Map<string, number>();
  for (const [source, entry] of linkIndex) {
    const targets = new Set<string>();
    for (const target of entry.targets) {
      const name = target.toLowerCase();
      const path = resolveTarget(name);
      const id = path ?? `missing:${name}`;
      if (path || ghosts.has(id)) targets.add(id);
    }
    linkCounts.set(source, targets.size);
    for (const target of targets) {
      nodeIds.add(target);
      backlinkCounts.set(target, (backlinkCounts.get(target) ?? 0) + 1);
      edges.push({
        id: `e-${encodeURIComponent(source)}:${encodeURIComponent(target)}`,
        source,
        target,
      });
    }
  }

  const positions = placeNodes(nodeIds, edges);
  const nodes: LinkGraphNode[] = [];
  for (const [id, position] of positions) {
    const missing = ghosts.get(id);
    nodes.push({
      id,
      type: 'linkGraph',
      position,
      data: {
        label: missing ?? basename(id),
        fullPath: missing ? null : id,
        isActive: id === activeFilePath,
        isBroken: missing !== undefined,
        linkCount: linkCounts.get(id) ?? 0,
        backlinkCount: backlinkCounts.get(id) ?? 0,
      },
    });
  }
  for (const edge of edges) {
    const source = positions.get(edge.source);
    const target = positions.get(edge.target);
    if (!source || !target) continue;
    const dx = target.x - source.x;
    const dy = target.y - source.y;
    if (Math.abs(dx) >= Math.abs(dy)) {
      edge.sourceHandle = dx >= 0 ? 'right' : 'left';
      edge.targetHandle = dx >= 0 ? 'left' : 'right';
    } else {
      edge.sourceHandle = dy >= 0 ? 'bottom' : 'top';
      edge.targetHandle = dy >= 0 ? 'top' : 'bottom';
    }
    if (edge.source !== edge.target) edge.type = 'straight';
  }
  return { nodes, edges };
}
