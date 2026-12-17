const OBSTACLE_PADDING = 12;

export function getNodeCenter(node) {
  return {
    x: node.x + node.width / 2,
    y: node.y + node.height / 2,
  };
}

/**
 * Computes the exact intersection point on a node's outer boundary
 * along the ray from the node center toward `targetPoint`.
 */
export function getBoundaryPointToward(node, targetPoint) {
  const center = getNodeCenter(node);
  const dx = targetPoint.x - center.x;
  const dy = targetPoint.y - center.y;

  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) {
    return { x: center.x, y: node.y + node.height };
  }

  if (node.type === "location") {
    const r = Math.min(node.width, node.height) / 2;
    const len = Math.hypot(dx, dy);
    return {
      x: center.x + (dx / len) * r,
      y: center.y + (dy / len) * r,
    };
  }

  if (node.type === "decision") {
    // Diamond vertices: (cx, y), (x+w, cy), (cx, y+h), (x, cy)
    const hw = node.width / 2;
    const hh = node.height / 2;
    const scale = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
    return {
      x: center.x + dx * scale,
      y: center.y + dy * scale,
    };
  }

  const hw = node.width / 2;
  const hh = node.height / 2;
  const scaleX = Math.abs(dx) > 1e-6 ? hw / Math.abs(dx) : Infinity;
  const scaleY = Math.abs(dy) > 1e-6 ? hh / Math.abs(dy) : Infinity;
  const scale = Math.min(scaleX, scaleY);

  return {
    x: center.x + dx * scale,
    y: center.y + dy * scale,
  };
}

/**
 * Returns a boundary point on a specific side ("top" | "bottom" | "left" | "right")
 * with a normalized offset `t` in [-0.38, 0.38] for multi-edge port spreading.
 */
export function getSideAnchor(node, side, t = 0) {
  const clampedT = Math.max(-0.38, Math.min(0.38, t));
  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;

  if (node.type === "location") {
    const r = Math.min(node.width, node.height) / 2;
    const angleOffset = clampedT * 0.9;
    const baseAngle =
      side === "right" ? 0 : side === "bottom" ? Math.PI / 2 : side === "left" ? Math.PI : -Math.PI / 2;
    const angle = baseAngle + angleOffset;
    return {
      x: cx + Math.cos(angle) * r,
      y: cy + Math.sin(angle) * r,
    };
  }

  if (node.type === "decision") {
    const factor = 1 - Math.abs(clampedT) * 0.45;
    if (side === "top") return { x: cx + clampedT * node.width * 0.35, y: node.y + (1 - factor) * (node.height / 2) };
    if (side === "bottom") return { x: cx + clampedT * node.width * 0.35, y: node.y + node.height - (1 - factor) * (node.height / 2) };
    if (side === "left") return { x: node.x + (1 - factor) * (node.width / 2), y: cy + clampedT * node.height * 0.35 };
    return { x: node.x + node.width - (1 - factor) * (node.width / 2), y: cy + clampedT * node.height * 0.35 };
  }

  switch (side) {
    case "top":
      return { x: cx + clampedT * node.width, y: node.y };
    case "bottom":
      return { x: cx + clampedT * node.width, y: node.y + node.height };
    case "left":
      return { x: node.x, y: cy + clampedT * node.height };
    case "right":
    default:
      return { x: node.x + node.width, y: cy + clampedT * node.height };
  }
}

export function chooseAnchorSides(fromNode, toNode, diagramType) {
  const fromCenter = getNodeCenter(fromNode);
  const toCenter = getNodeCenter(toNode);
  const dx = toCenter.x - fromCenter.x;
  const dy = toCenter.y - fromCenter.y;

  const preferHorizontal = diagramType === "flowchart_lr" || diagramType === "network";

  if (preferHorizontal) {
    if (Math.abs(dx) >= Math.abs(dy) * 0.55) {
      return dx >= 0 ? { fromSide: "right", toSide: "left" } : { fromSide: "left", toSide: "right" };
    }
    return dy >= 0 ? { fromSide: "bottom", toSide: "top" } : { fromSide: "top", toSide: "bottom" };
  }

  if (Math.abs(dy) >= Math.abs(dx) * 0.55) {
    return dy >= 0 ? { fromSide: "bottom", toSide: "top" } : { fromSide: "top", toSide: "bottom" };
  }
  return dx >= 0 ? { fromSide: "right", toSide: "left" } : { fromSide: "left", toSide: "right" };
}

/**
 * Checks whether a line segment (p1 -> p2) intersects an axis-aligned box.
 * Uses Liang-Barsky clipping.
 */
export function segmentIntersectsBox(p1, p2, box, padding = OBSTACLE_PADDING) {
  const minX = box.x - padding;
  const maxX = box.x + box.width + padding;
  const minY = box.y - padding;
  const maxY = box.y + box.height + padding;

  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;

  let t0 = 0;
  let t1 = 1;

  const checks = [
    [-dx, p1.x - minX],
    [dx, maxX - p1.x],
    [-dy, p1.y - minY],
    [dy, maxY - p1.y],
  ];

  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-8) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }

  return t0 <= t1;
}

function pathHitsObstacle(points, obstacles) {
  for (let i = 0; i < points.length - 1; i += 1) {
    for (const box of obstacles) {
      if (segmentIntersectsBox(points[i], points[i + 1], box, OBSTACLE_PADDING)) {
        return box;
      }
    }
  }
  return null;
}

function buildOrthogonalRoute(start, end, fromSide, toSide, obstacles) {
  const isFromVertical = fromSide === "top" || fromSide === "bottom";
  const isToVertical = toSide === "top" || toSide === "bottom";

  const candidates = [];

  if (isFromVertical && isToVertical) {
    const midY = (start.y + end.y) / 2;
    candidates.push([start, { x: start.x, y: midY }, { x: end.x, y: midY }, end]);
  } else if (!isFromVertical && !isToVertical) {
    const midX = (start.x + end.x) / 2;
    candidates.push([start, { x: midX, y: start.y }, { x: midX, y: end.y }, end]);
  } else if (isFromVertical) {
    candidates.push([start, { x: start.x, y: end.y }, end]);
  } else {
    candidates.push([start, { x: end.x, y: start.y }, end]);
  }

  for (const candidate of candidates) {
    const blocker = pathHitsObstacle(candidate, obstacles);
    if (!blocker) return candidate;

    // Detour orthogonally around the blocking node
    const leftDetourX = blocker.x - OBSTACLE_PADDING - 16;
    const rightDetourX = blocker.x + blocker.width + OBSTACLE_PADDING + 16;
    const topDetourY = blocker.y - OBSTACLE_PADDING - 16;
    const bottomDetourY = blocker.y + blocker.height + OBSTACLE_PADDING + 16;

    const detours = [
      [
        start,
        { x: leftDetourX, y: start.y },
        { x: leftDetourX, y: end.y },
        end,
      ],
      [
        start,
        { x: rightDetourX, y: start.y },
        { x: rightDetourX, y: end.y },
        end,
      ],
      [
        start,
        { x: start.x, y: topDetourY },
        { x: end.x, y: topDetourY },
        end,
      ],
      [
        start,
        { x: start.x, y: bottomDetourY },
        { x: end.x, y: bottomDetourY },
        end,
      ],
    ];

    for (const detour of detours) {
      if (!pathHitsObstacle(detour, obstacles)) {
        return detour;
      }
    }
  }

  return candidates[0];
}

function deduplicatePoints(points) {
  const result = [];
  for (const pt of points) {
    const prev = result[result.length - 1];
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > 1.5) {
      result.push({ x: Math.round(pt.x * 10) / 10, y: Math.round(pt.y * 10) / 10 });
    }
  }
  return result;
}

export function pointsToSvgPath(points, cornerRadius = 8) {
  const pts = deduplicatePoints(points);
  if (pts.length < 2) return "";
  if (pts.length === 2 || cornerRadius <= 0) {
    return pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
  }

  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];

    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;

    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);

    if (len1 < 2 || len2 < 2) {
      d += ` L ${curr.x} ${curr.y}`;
      continue;
    }

    const r = Math.min(cornerRadius, len1 / 2, len2 / 2);
    const pBefore = {
      x: curr.x - (v1x / len1) * r,
      y: curr.y - (v1y / len1) * r,
    };
    const pAfter = {
      x: curr.x + (v2x / len2) * r,
      y: curr.y + (v2y / len2) * r,
    };

    d += ` L ${pBefore.x} ${pBefore.y} Q ${curr.x} ${curr.y} ${pAfter.x} ${pAfter.y}`;
  }

  const last = pts[pts.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

export function computeEdgeLabelPosition(points) {
  const pts = deduplicatePoints(points);
  if (pts.length < 2) return { x: 0, y: 0 };

  let bestIdx = 0;
  let bestLen = -1;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    if (len > bestLen) {
      bestLen = len;
      bestIdx = i;
    }
  }

  const a = pts[bestIdx];
  const b = pts[bestIdx + 1];
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  };
}

/**
 * Routes all visible edges between positioned nodes, using ELK's obstacle-free
 * sections when available and unbroken, or intelligent boundary-anchored orthogonal
 * / obstacle-avoiding routing otherwise.
 */
export function routeDiagramEdges({
  edges,
  nodesMap,
  diagramType,
  useElkSections = true,
}) {
  const allNodes = Array.from(nodesMap.values());

  // Precompute port spreading offsets per (nodeId, side)
  const portBuckets = new Map();
  const edgeSideInfo = new Map();

  for (const edge of edges) {
    const fromNode = nodesMap.get(edge.from);
    const toNode = nodesMap.get(edge.to);
    if (!fromNode || !toNode) continue;

    const { fromSide, toSide } = chooseAnchorSides(fromNode, toNode, diagramType);
    edgeSideInfo.set(edge.id, { fromSide, toSide });

    const fromKey = `${edge.from}:${fromSide}`;
    const toKey = `${edge.to}:${toSide}`;
    if (!portBuckets.has(fromKey)) portBuckets.set(fromKey, []);
    if (!portBuckets.has(toKey)) portBuckets.set(toKey, []);
    portBuckets.get(fromKey).push({ edgeId: edge.id, peer: getNodeCenter(toNode), isHorizontalSide: fromSide === "top" || fromSide === "bottom" });
    portBuckets.get(toKey).push({ edgeId: edge.id, peer: getNodeCenter(fromNode), isHorizontalSide: toSide === "top" || toSide === "bottom" });
  }

  const portOffsets = new Map();
  for (const [bucketKey, items] of portBuckets.entries()) {
    items.sort((a, b) => (a.isHorizontalSide ? a.peer.x - b.peer.x : a.peer.y - b.peer.y));
    const count = items.length;
    items.forEach((item, index) => {
      const offset = count === 1 ? 0 : ((index / (count - 1)) - 0.5) * 0.6;
      portOffsets.set(`${bucketKey}:${item.edgeId}`, offset);
    });
  }

  return edges
    .map((edge) => {
      const fromNode = nodesMap.get(edge.from);
      const toNode = nodesMap.get(edge.to);
      if (!fromNode || !toNode) return null;

      const obstacles = allNodes.filter((n) => n.id !== edge.from && n.id !== edge.to);
      let points = null;

      if (useElkSections && Array.isArray(edge.sections) && edge.sections.length > 0) {
        const sec = edge.sections[0];
        if (sec.startPoint && sec.endPoint) {
          const bendPoints = Array.isArray(sec.bendPoints) ? sec.bendPoints : [];
          const firstTarget = bendPoints[0] || sec.endPoint;
          const lastSource = bendPoints[bendPoints.length - 1] || sec.startPoint;
          const snappedStart = getBoundaryPointToward(fromNode, firstTarget);
          const snappedEnd = getBoundaryPointToward(toNode, lastSource);
          const candidate = [snappedStart, ...bendPoints, snappedEnd];
          if (!pathHitsObstacle(candidate, obstacles)) {
            points = candidate;
          }
        }
      }

      if (!points) {
        const isRadialOrGeo =
          diagramType === "mind_map" ||
          fromNode.type === "location" ||
          toNode.type === "location";

        if (isRadialOrGeo) {
          const toCenter = getNodeCenter(toNode);
          const fromCenter = getNodeCenter(fromNode);
          const start = getBoundaryPointToward(fromNode, toCenter);
          const end = getBoundaryPointToward(toNode, fromCenter);
          if (!pathHitsObstacle([start, end], obstacles)) {
            points = [start, end];
          }
        }

        if (!points) {
          const { fromSide, toSide } = edgeSideInfo.get(edge.id);
          const fromOffset = portOffsets.get(`${edge.from}:${fromSide}:${edge.id}`) ?? 0;
          const toOffset = portOffsets.get(`${edge.to}:${toSide}:${edge.id}`) ?? 0;
          const start = getSideAnchor(fromNode, fromSide, fromOffset);
          const end = getSideAnchor(toNode, toSide, toOffset);
          points = buildOrthogonalRoute(start, end, fromSide, toSide, obstacles);
        }
      }

      const pathD = pointsToSvgPath(points, diagramType === "mind_map" ? 0 : 8);
      const labelPos = computeEdgeLabelPosition(points);

      return {
        ...edge,
        points,
        pathD,
        labelPos,
      };
    })
    .filter(Boolean);
}
