import test from "node:test";
import assert from "node:assert/strict";

import { validateAndNormalizeDiagram } from "./diagramValidator.js";
import { computeDiagramLayout } from "./layoutEngine.js";
import { routeDiagramEdges, segmentIntersectsBox } from "./connectorRouter.js";

function boxesOverlap(a, b, margin = 4) {
  return (
    a.x < b.x + b.width + margin &&
    a.x + a.width + margin > b.x &&
    a.y < b.y + b.height + margin &&
    a.y + a.height + margin > b.y
  );
}

function pointOnNodeBoundary(pt, node, tolerance = 2.5) {
  if (node.type === "location") {
    const cx = node.x + node.width / 2;
    const cy = node.y + node.height / 2;
    const r = Math.min(node.width, node.height) / 2;
    return Math.abs(Math.hypot(pt.x - cx, pt.y - cy) - r) <= tolerance;
  }
  if (node.type === "decision") {
    const cx = node.x + node.width / 2;
    const cy = node.y + node.height / 2;
    const hw = node.width / 2;
    const hh = node.height / 2;
    const norm = Math.abs(pt.x - cx) / hw + Math.abs(pt.y - cy) / hh;
    return Math.abs(norm - 1) <= 0.08;
  }
  const onVertical =
    (Math.abs(pt.x - node.x) <= tolerance || Math.abs(pt.x - (node.x + node.width)) <= tolerance) &&
    pt.y >= node.y - tolerance &&
    pt.y <= node.y + node.height + tolerance;
  const onHorizontal =
    (Math.abs(pt.y - node.y) <= tolerance || Math.abs(pt.y - (node.y + node.height)) <= tolerance) &&
    pt.x >= node.x - tolerance &&
    pt.x <= node.x + node.width + tolerance;
  return onVertical || onHorizontal;
}

async function runAndVerifyDiagram(name, { diagramType, steps }) {
  const validated = validateAndNormalizeDiagram({
    steps,
    visibleStepCount: steps.length,
    diagramType,
  });
  assert.equal(validated.valid, true, `${name}: expected valid diagram, got errors: ${validated.errors.join("; ")}`);

  const layout = await computeDiagramLayout({
    diagramType: validated.diagramType,
    nodes: validated.allNodes,
    connections: validated.allConnections,
  });

  const routedEdges = routeDiagramEdges({
    edges: layout.edges,
    nodesMap: layout.nodesMap,
    diagramType: validated.diagramType,
    useElkSections: true,
  });

  const nodes = Array.from(layout.nodesMap.values());
  assert.equal(nodes.length, validated.allNodes.length, `${name}: all nodes should be positioned`);

  for (const node of nodes) {
    assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y), `${name}: node ${node.id} has finite coords`);
    assert.ok(node.width > 0 && node.height > 0, `${name}: node ${node.id} has positive dimensions`);
  }

  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      assert.equal(
        boxesOverlap(nodes[i], nodes[j], 2),
        false,
        `${name}: nodes ${nodes[i].id} and ${nodes[j].id} overlap`,
      );
    }
  }

  assert.equal(routedEdges.length, validated.allConnections.length, `${name}: all edges routed`);

  for (const edge of routedEdges) {
    const fromNode = layout.nodesMap.get(edge.from);
    const toNode = layout.nodesMap.get(edge.to);
    assert.ok(edge.points.length >= 2, `${name}: edge ${edge.id} has >= 2 points`);
    assert.ok(edge.pathD.startsWith("M "), `${name}: edge ${edge.id} has valid SVG path`);

    const start = edge.points[0];
    const end = edge.points[edge.points.length - 1];
    assert.ok(
      pointOnNodeBoundary(start, fromNode),
      `${name}: edge ${edge.id} start (${start.x},${start.y}) not on ${fromNode.id} boundary`,
    );
    assert.ok(
      pointOnNodeBoundary(end, toNode),
      `${name}: edge ${edge.id} end (${end.x},${end.y}) not on ${toNode.id} boundary`,
    );

    const others = nodes.filter((n) => n.id !== edge.from && n.id !== edge.to);
    for (let i = 0; i < edge.points.length - 1; i += 1) {
      for (const box of others) {
        assert.equal(
          segmentIntersectsBox(edge.points[i], edge.points[i + 1], box, 4),
          false,
          `${name}: edge ${edge.id} segment ${i} passes through node ${box.id}`,
        );
      }
    }
  }

  return { layout, routedEdges };
}

test("1. Java Collections Framework hierarchy", async () => {
  await runAndVerifyDiagram("Java Collections", {
    diagramType: "hierarchy",
    steps: [
      {
        title: "Root interfaces",
        explanation: "Iterable and Collection form the root.",
        nodes: [
          { id: "iterable", label: "Iterable", type: "interface", level: 0 },
          { id: "collection", label: "Collection", type: "interface", level: 1 },
          { id: "map", label: "Map", type: "interface", level: 1 },
        ],
        connections: [
          { from: "collection", to: "iterable", relationship: "extends", type: "extends" },
        ],
      },
      {
        title: "Core sub-interfaces",
        explanation: "List, Set, and Queue extend Collection.",
        nodes: [
          { id: "list", label: "List", type: "interface", level: 2 },
          { id: "set", label: "Set", type: "interface", level: 2 },
          { id: "queue", label: "Queue", type: "interface", level: 2 },
        ],
        connections: [
          { from: "list", to: "collection", relationship: "extends", type: "extends" },
          { from: "set", to: "collection", relationship: "extends", type: "extends" },
          { from: "queue", to: "collection", relationship: "extends", type: "extends" },
        ],
      },
      {
        title: "Concrete implementations",
        explanation: "ArrayList, LinkedList, HashSet, and HashMap implement interfaces.",
        nodes: [
          { id: "arraylist", label: "ArrayList", type: "class", level: 3 },
          { id: "linkedlist", label: "LinkedList", type: "class", level: 3 },
          { id: "hashset", label: "HashSet", type: "class", level: 3 },
          { id: "hashmap", label: "HashMap", type: "class", level: 3 },
        ],
        connections: [
          { from: "arraylist", to: "list", relationship: "implements", type: "implements" },
          { from: "linkedlist", to: "list", relationship: "implements", type: "implements" },
          { from: "linkedlist", to: "queue", relationship: "implements", type: "implements" },
          { from: "hashset", to: "set", relationship: "implements", type: "implements" },
          { from: "hashmap", to: "map", relationship: "implements", type: "implements" },
        ],
      },
    ],
  });
});

test("2. OSI networking model (7 ordered layers)", async () => {
  const { layout } = await runAndVerifyDiagram("OSI Model", {
    diagramType: "hierarchy",
    steps: [
      {
        title: "Upper layers",
        explanation: "Application, Presentation, and Session layers.",
        nodes: [
          { id: "l7", label: "7. Application Layer", type: "layer", level: 0 },
          { id: "l6", label: "6. Presentation Layer", type: "layer", level: 1 },
          { id: "l5", label: "5. Session Layer", type: "layer", level: 2 },
        ],
        connections: [
          { from: "l7", to: "l6", relationship: "passes data to", type: "flow" },
          { from: "l6", to: "l5", relationship: "passes data to", type: "flow" },
        ],
      },
      {
        title: "Lower layers",
        explanation: "Transport, Network, Data Link, and Physical layers.",
        nodes: [
          { id: "l4", label: "4. Transport Layer", type: "layer", level: 3 },
          { id: "l3", label: "3. Network Layer", type: "layer", level: 4 },
          { id: "l2", label: "2. Data Link Layer", type: "layer", level: 5 },
          { id: "l1", label: "1. Physical Layer", type: "layer", level: 6 },
        ],
        connections: [
          { from: "l5", to: "l4", relationship: "passes data to", type: "flow" },
          { from: "l4", to: "l3", relationship: "encapsulates", type: "flow" },
          { from: "l3", to: "l2", relationship: "frames", type: "flow" },
          { from: "l2", to: "l1", relationship: "transmits bits", type: "flow" },
        ],
      },
    ],
  });

  // Verify strict top-to-bottom ordering of OSI layers 7 -> 1
  const ys = ["l7", "l6", "l5", "l4", "l3", "l2", "l1"].map((id) => layout.nodesMap.get(id).y);
  for (let i = 0; i < ys.length - 1; i += 1) {
    assert.ok(ys[i] < ys[i + 1], `OSI layer order violated at index ${i}`);
  }
});

test("3. Cloud computing architecture", async () => {
  await runAndVerifyDiagram("Cloud Architecture", {
    diagramType: "network",
    steps: [
      {
        title: "Edge and routing",
        explanation: "Clients hit CDN and Load Balancer.",
        nodes: [
          { id: "users", label: "End Users", type: "client" },
          { id: "cdn", label: "Cloud CDN", type: "cloud" },
          { id: "lb", label: "Load Balancer", type: "server" },
        ],
        connections: [
          { from: "users", to: "cdn", relationship: "HTTPS", type: "flow" },
          { from: "cdn", to: "lb", relationship: "forwards", type: "flow" },
        ],
      },
      {
        title: "Compute and storage",
        explanation: "Microservices read/write cache, DB, and object storage.",
        nodes: [
          { id: "api", label: "API Service Cluster", type: "server" },
          { id: "auth", label: "Auth Service", type: "server" },
          { id: "cache", label: "Redis Cache", type: "database" },
          { id: "db", label: "Primary Database", type: "database" },
          { id: "s3", label: "Object Storage", type: "cloud" },
        ],
        connections: [
          { from: "lb", to: "api", relationship: "routes", type: "flow" },
          { from: "lb", to: "auth", relationship: "authenticates", type: "flow" },
          { from: "api", to: "cache", relationship: "reads", type: "bidirectional" },
          { from: "api", to: "db", relationship: "queries", type: "directed" },
          { from: "api", to: "s3", relationship: "stores media", type: "directed" },
        ],
      },
    ],
  });
});

test("4. Internet request-response flowchart", async () => {
  await runAndVerifyDiagram("Internet Request-Response", {
    diagramType: "flowchart_td",
    steps: [
      {
        title: "Request and DNS",
        explanation: "Browser resolves DNS and sends HTTP request.",
        nodes: [
          { id: "browser", label: "Browser Enters URL", type: "start_end" },
          { id: "dns", label: "DNS Lookup", type: "process" },
          { id: "cache_hit", label: "Cached in CDN?", type: "decision" },
          { id: "cdn_resp", label: "Return Cached Asset", type: "process" },
          { id: "origin", label: "Origin Server Processes", type: "server" },
          { id: "render", label: "Browser Renders Page", type: "start_end" },
        ],
        connections: [
          { from: "browser", to: "dns", relationship: "resolves", type: "flow" },
          { from: "dns", to: "cache_hit", relationship: "requests", type: "flow" },
          { from: "cache_hit", to: "cdn_resp", relationship: "yes", type: "flow" },
          { from: "cache_hit", to: "origin", relationship: "no", type: "flow" },
          { from: "cdn_resp", to: "render", relationship: "200 OK", type: "flow" },
          { from: "origin", to: "render", relationship: "HTTP response", type: "flow" },
        ],
      },
    ],
  });
});

test("5. Database architecture", async () => {
  await runAndVerifyDiagram("Database Architecture", {
    diagramType: "flowchart_lr",
    steps: [
      {
        title: "Query pipeline and storage",
        explanation: "SQL queries are parsed, optimized, executed, and persisted.",
        nodes: [
          { id: "client", label: "App Client", type: "client" },
          { id: "parser", label: "Query Parser", type: "process" },
          { id: "planner", label: "Query Optimizer", type: "process" },
          { id: "executor", label: "Execution Engine", type: "process" },
          { id: "buffer", label: "Buffer Pool", type: "concept" },
          { id: "wal", label: "Write-Ahead Log", type: "database" },
          { id: "disk", label: "Disk Storage", type: "database" },
        ],
        connections: [
          { from: "client", to: "parser", relationship: "SQL", type: "flow" },
          { from: "parser", to: "planner", relationship: "AST", type: "flow" },
          { from: "planner", to: "executor", relationship: "plan", type: "flow" },
          { from: "executor", to: "buffer", relationship: "reads/writes", type: "bidirectional" },
          { from: "executor", to: "wal", relationship: "appends", type: "flow" },
          { from: "buffer", to: "disk", relationship: "flushes", type: "flow" },
        ],
      },
    ],
  });
});

test("6. Geographical map with connected locations", async () => {
  await runAndVerifyDiagram("Geographical Location Map", {
    diagramType: "network",
    steps: [
      {
        title: "Regional hubs",
        explanation: "Major cities connected by transit routes.",
        nodes: [
          { id: "nyc", label: "New York", type: "location" },
          { id: "lon", label: "London", type: "location" },
          { id: "par", label: "Paris", type: "location" },
          { id: "fra", label: "Frankfurt", type: "location" },
          { id: "dxb", label: "Dubai", type: "location" },
          { id: "sin", label: "Singapore", type: "location" },
        ],
        connections: [
          { from: "nyc", to: "lon", relationship: "7h flight", type: "bidirectional" },
          { from: "lon", to: "par", relationship: "Eurostar", type: "bidirectional" },
          { from: "par", to: "fra", relationship: "rail", type: "bidirectional" },
          { from: "lon", to: "dxb", relationship: "flight", type: "directed" },
          { from: "fra", to: "dxb", relationship: "flight", type: "directed" },
          { from: "dxb", to: "sin", relationship: "flight", type: "directed" },
        ],
      },
    ],
  });
});

test("Validation rejects bad connections and handles disconnected nodes", async () => {
  const result = validateAndNormalizeDiagram({
    diagramType: "concept_map",
    steps: [
      {
        title: "Mixed validity",
        explanation: "Tests validation guards.",
        nodes: [
          { id: "a", label: "Alpha", type: "concept" },
          { id: "b", label: "Beta", type: "concept" },
          { id: "isolated", label: "Disconnected Concept", type: "concept" },
        ],
        connections: [
          { from: "a", to: "b", relationship: "links", type: "directed" },
          { from: "a", to: "b", relationship: "links", type: "directed" }, // duplicate
          { from: "a", to: "a", relationship: "self", type: "directed" }, // self-connection
          { from: "a", to: "missing", relationship: "broken", type: "directed" }, // dangling
        ],
      },
    ],
  });

  assert.equal(result.valid, false);
  assert.equal(result.errors.length, 2);
  assert.equal(result.warnings.length, 1);
  assert.equal(result.allConnections.length, 1);
  assert.equal(result.allNodes.length, 3);

  // Disconnected node lays out without crashing
  const layout = await computeDiagramLayout({
    diagramType: result.diagramType,
    nodes: result.allNodes,
    connections: result.allConnections,
  });
  assert.equal(layout.nodesMap.size, 3);
  assert.ok(layout.nodesMap.has("isolated"));
});

test("Recalculating connections after manual node move avoids obstacles", async () => {
  const nodesMap = new Map([
    ["a", { id: "a", label: "A", type: "concept", x: 50, y: 50, width: 120, height: 60 }],
    ["mid", { id: "mid", label: "Obstacle", type: "concept", x: 240, y: 50, width: 120, height: 60 }],
    ["b", { id: "b", label: "B", type: "concept", x: 430, y: 50, width: 120, height: 60 }],
  ]);
  const edges = [{ id: "e1", from: "a", to: "b", relationship: "jumps", type: "directed", label: "jumps" }];
  const routed = routeDiagramEdges({
    edges,
    nodesMap,
    diagramType: "flowchart_lr",
    useElkSections: false,
  });

  assert.equal(routed.length, 1);
  const pts = routed[0].points;
  const obstacle = nodesMap.get("mid");
  for (let i = 0; i < pts.length - 1; i += 1) {
    assert.equal(
      segmentIntersectsBox(pts[i], pts[i + 1], obstacle, 4),
      false,
      "Detour route must not intersect the middle obstacle node",
    );
  }
});
