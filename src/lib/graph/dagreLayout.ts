import dagre from '@dagrejs/dagre';

export interface LayoutBox {
  id: string;
  width: number;
  height: number;
}

export interface LayoutEdge {
  source: string;
  target: string;
}

export interface DagreOptions {
  /** `LR` ranks are columns, `TB` ranks are rows. */
  rankdir: 'LR' | 'TB';
  /** Space between two boxes of one rank. */
  nodesep?: number;
  /** Space between two ranks. */
  ranksep?: number;
}

/**
 * Lays boxes out in ranks along their edges and answers where each one goes,
 * as the top-left corner a graph view places a node by.
 */
export function dagrePositions(
  boxes: LayoutBox[],
  edges: LayoutEdge[],
  options: DagreOptions
): Map<string, { x: number; y: number }> {
  const graph = new dagre.graphlib.Graph();
  graph.setDefaultEdgeLabel(() => ({}));
  graph.setGraph(options);
  for (const { id, width, height } of boxes) graph.setNode(id, { width, height });
  for (const { source, target } of edges) graph.setEdge(source, target);
  dagre.layout(graph);

  return new Map(
    boxes.map(({ id, width, height }) => {
      const centre = graph.node(id);
      return [id, { x: centre.x - width / 2, y: centre.y - height / 2 }];
    })
  );
}
