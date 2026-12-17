import ELK from "elkjs/lib/elk.bundled.js";

const elk = new ELK();

function isConnectedTree(nodes, connections) {
  if (nodes.length === 0) return false;
  if (connections.length !== nodes.length - 1) return false;
  const adj = new Map(nodes.map((n) => [n.id, []]));
  for (const c of connections) {
    if (!adj.has(c.from) || !adj.has(c.to)) return false;
    adj.get(c.from).push(c.to);
    adj.get(c.to).push(c.from);
  }
  const visited = new Set();
  const queue = [nodes[0].id];
  visited.add(nodes[0].id);
  while (queue.length > 0) {
    const curr = queue.shift();
    for (const next of adj.get(curr)) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return visited.size === nodes.length;
}

export function selectLayoutOptions(diagramType, nodes, connections) {
  const hasLocationNodes = nodes.some((n) => n.type === "location");
  const allHaveLevels = nodes.length > 1 && nodes.every((n) => n.level !== null && n.level !== undefined);

  const baseLayered = {
    "elk.algorithm": "layered",
    "elk.edgeRouting": "ORTHOGONAL",
    "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
    "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
    "elk.separateConnectedComponents": "true",
    "elk.spacing.nodeNode": "52",
    "elk.spacing.edgeNode": "30",
    "elk.spacing.edgeEdge": "18",
    "elk.layered.spacing.nodeNodeBetweenLayers": "68",
    "elk.layered.spacing.edgeNodeBetweenLayers": "32",
    "elk.layered.spacing.edgeEdgeBetweenLayers": "18",
    "elk.padding": "[top=36,left=36,bottom=36,right=36]",
  };

  if (allHaveLevels) {
    baseLayered["elk.partitioning.activate"] = "true";
  }

  switch (diagramType) {
    case "hierarchy":
      return {
        ...baseLayered,
        "elk.direction": "DOWN",
      };
    case "flowchart_td":
      return {
        ...baseLayered,
        "elk.direction": "DOWN",
      };
    case "flowchart_lr":
      return {
        ...baseLayered,
        "elk.direction": "RIGHT",
        "elk.layered.spacing.nodeNodeBetweenLayers": "80",
      };
    case "network":
      if (hasLocationNodes) {
        return {
          "elk.algorithm": "stress",
          "elk.stress.desiredEdgeLength": "190",
          "elk.separateConnectedComponents": "true",
          "elk.padding": "[top=40,left=40,bottom=40,right=40]",
        };
      }
      return {
        ...baseLayered,
        "elk.direction": "RIGHT",
        "elk.layered.spacing.nodeNodeBetweenLayers": "84",
      };
    case "mind_map":
      if (isConnectedTree(nodes, connections)) {
        return {
          "elk.algorithm": "radial",
          "elk.radial.compactor": "WEDGE_COMPACTION",
          "elk.radial.optimizationCriteria": "EDGE_LENGTH",
          "elk.spacing.nodeNode": "56",
          "elk.padding": "[top=40,left=40,bottom=40,right=40]",
        };
      }
      return {
        "elk.algorithm": "stress",
        "elk.stress.desiredEdgeLength": "180",
        "elk.separateConnectedComponents": "true",
        "elk.padding": "[top=40,left=40,bottom=40,right=40]",
      };
    case "concept_map":
      if (hasLocationNodes || connections.length > nodes.length) {
        return {
          "elk.algorithm": "stress",
          "elk.stress.desiredEdgeLength": "185",
          "elk.separateConnectedComponents": "true",
          "elk.padding": "[top=40,left=40,bottom=40,right=40]",
        };
      }
      return {
        ...baseLayered,
        "elk.direction": "DOWN",
      };
    case "relationship":
    default:
      if (hasLocationNodes) {
        return {
          "elk.algorithm": "stress",
          "elk.stress.desiredEdgeLength": "185",
          "elk.separateConnectedComponents": "true",
          "elk.padding": "[top=40,left=40,bottom=40,right=40]",
        };
      }
      return {
        ...baseLayered,
        "elk.direction": "DOWN",
      };
  }
}

/**
 * Runs ELK.js on the validated nodes and connections, returning positioned nodes,
 * ELK-computed edge sections, and bounding box.
 */
export async function computeDiagramLayout({ diagramType, nodes, connections }) {
  if (!nodes || nodes.length === 0) {
    return {
      nodesMap: new Map(),
      edges: [],
      bounds: { minX: 0, minY: 0, maxX: 1000, maxY: 700, width: 1000, height: 700 },
      algorithm: "none",
    };
  }

  const layoutOptions = selectLayoutOptions(diagramType, nodes, connections);
  const usePartitioning = layoutOptions["elk.partitioning.activate"] === "true";

  const elkGraph = {
    id: "root",
    layoutOptions,
    children: nodes.map((node) => ({
      id: node.id,
      width: node.width,
      height: node.height,
      ...(usePartitioning && node.level !== null && node.level !== undefined
        ? { layoutOptions: { "elk.partitioning.partition": String(node.level) } }
        : {}),
    })),
    edges: connections.map((conn) => ({
      id: conn.id,
      sources: [conn.from],
      targets: [conn.to],
    })),
  };

  let laidOut;
  try {
    laidOut = await elk.layout(elkGraph);
  } catch {
    // Fallback to layered DOWN if radial/stress fails on an unusual graph topology
    const fallbackGraph = {
      ...elkGraph,
      layoutOptions: {
        "elk.algorithm": "layered",
        "elk.direction": "DOWN",
        "elk.edgeRouting": "ORTHOGONAL",
        "elk.separateConnectedComponents": "true",
        "elk.spacing.nodeNode": "52",
        "elk.layered.spacing.nodeNodeBetweenLayers": "68",
        "elk.padding": "[top=36,left=36,bottom=36,right=36]",
      },
      children: nodes.map((node) => ({
        id: node.id,
        width: node.width,
        height: node.height,
      })),
    };
    laidOut = await elk.layout(fallbackGraph);
  }

  const nodesMap = new Map();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const child of laidOut.children || []) {
    const original = nodes.find((n) => n.id === child.id);
    if (!original) continue;
    const x = Math.round(child.x ?? 0);
    const y = Math.round(child.y ?? 0);
    const width = Math.round(child.width ?? original.width);
    const height = Math.round(child.height ?? original.height);

    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + width);
    maxY = Math.max(maxY, y + height);

    nodesMap.set(original.id, {
      ...original,
      x,
      y,
      width,
      height,
    });
  }

  const elkEdgesById = new Map((laidOut.edges || []).map((e) => [e.id, e]));
  const edges = connections.map((conn) => {
    const elkEdge = elkEdgesById.get(conn.id);
    return {
      ...conn,
      sections: elkEdge?.sections || [],
    };
  });

  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 1000;
    maxY = 700;
  }

  return {
    nodesMap,
    edges,
    bounds: {
      minX,
      minY,
      maxX,
      maxY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    },
    algorithm: layoutOptions["elk.algorithm"],
  };
}
