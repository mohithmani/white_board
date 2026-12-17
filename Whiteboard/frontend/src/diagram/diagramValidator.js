const DEFAULT_NODE_WIDTH = 160;
const DEFAULT_NODE_HEIGHT = 56;
const MIN_NODE_WIDTH = 110;
const MAX_NODE_WIDTH = 260;

/**
 * Estimates node dimensions from its label and semantic type so text
 * never overflows box boundaries and the layout engine has accurate sizes.
 */
export function measureNodeDimensions(node) {
  const label = String(node.label || node.id || "").trim();
  const type = node.type || "concept";

  const words = label.split(/\s+/).filter(Boolean);
  const maxLineChars = type === "decision" ? 16 : 22;
  const lines = [];
  let currentLine = "";

  for (const word of words) {
    const candidate = currentLine ? `${currentLine} ${word}` : word;
    if (candidate.length <= maxLineChars || !currentLine) {
      currentLine = candidate;
    } else {
      lines.push(currentLine);
      currentLine = word;
    }
  }
  if (currentLine) lines.push(currentLine);
  if (lines.length === 0) lines.push(label || "Node");

  const longestLine = Math.max(...lines.map((line) => line.length));
  const charWidth = 8.4;
  const horizontalPad = type === "decision" ? 56 : type === "database" ? 44 : 36;
  const width = Math.min(
    MAX_NODE_WIDTH,
    Math.max(MIN_NODE_WIDTH, Math.round(longestLine * charWidth + horizontalPad)),
  );

  const lineHeight = 20;
  const verticalPad = type === "decision" ? 42 : type === "database" ? 34 : 26;
  const height = Math.max(DEFAULT_NODE_HEIGHT, lines.length * lineHeight + verticalPad);

  if (type === "location") {
    const size = Math.max(64, Math.min(110, Math.round(longestLine * 6.5 + 32)));
    return { width: size, height: size, lines };
  }

  return { width, height, lines };
}

/**
 * Normalizes and validates diagram data from lesson steps (supporting both
 * semantic nodes/connections and legacy drawing instructions).
 */
export function validateAndNormalizeDiagram({
  steps = [],
  visibleStepCount = steps.length,
  diagramType = "relationship",
}) {
  const errors = [];
  const warnings = [];
  const allNodesMap = new Map();
  const allNodes = [];
  const allConnections = [];
  const seenConnections = new Set();
  const illustrations = [];

  const slicedSteps = steps.slice(0, Math.max(0, visibleStepCount));
  const shapeTypes = new Set([
    "rectangle",
    "rounded_rectangle",
    "circle",
    "ellipse",
  ]);
  const edgeTypes = new Set(["arrow", "line", "curved_line"]);

  // First pass: collect all nodes (from semantic `nodes` and any legacy shape `drawings` with IDs)
  steps.forEach((step, stepIndex) => {
    const stepNodes = Array.isArray(step.nodes) ? step.nodes : [];
    for (const rawNode of stepNodes) {
      if (!rawNode || typeof rawNode.id !== "string" || !rawNode.id.trim()) {
        errors.push(`Step ${stepIndex + 1}: Node is missing a valid id.`);
        continue;
      }
      const id = rawNode.id.trim();
      const label = String(rawNode.label || id).trim();
      if (!label) {
        errors.push(`Node "${id}" is missing a non-empty label.`);
        continue;
      }
      if (allNodesMap.has(id)) {
        warnings.push(`Duplicate node id "${id}" ignored.`);
        continue;
      }
      const measured = measureNodeDimensions({ ...rawNode, label });
      const normalized = {
        id,
        label,
        lines: measured.lines,
        type: rawNode.type || "concept",
        level: typeof rawNode.level === "number" ? rawNode.level : null,
        group: rawNode.group || null,
        fill: rawNode.fill || null,
        stroke: rawNode.stroke || null,
        width:
          typeof rawNode.width === "number" && rawNode.width > 0
            ? rawNode.width
            : measured.width || DEFAULT_NODE_WIDTH,
        height:
          typeof rawNode.height === "number" && rawNode.height > 0
            ? rawNode.height
            : measured.height || DEFAULT_NODE_HEIGHT,
        stepIndex,
      };
      allNodesMap.set(id, normalized);
      allNodes.push(normalized);
    }

    const stepDrawings = Array.isArray(step.drawings) ? step.drawings : [];
    for (const drawing of stepDrawings) {
      if (!drawing || !drawing.id) continue;
      if (shapeTypes.has(drawing.type) && drawing.label && diagramType !== "illustration") {
        if (!allNodesMap.has(drawing.id)) {
          const measured = measureNodeDimensions({
            label: drawing.label,
            type: drawing.type === "circle" ? "location" : "concept",
          });
          const normalized = {
            id: drawing.id,
            label: drawing.label,
            lines: measured.lines,
            type: drawing.type === "circle" ? "location" : "concept",
            level: null,
            group: null,
            fill: drawing.fill || null,
            stroke: drawing.stroke || null,
            width: measured.width,
            height: measured.height,
            stepIndex,
          };
          allNodesMap.set(drawing.id, normalized);
          allNodes.push(normalized);
        }
      } else if (!edgeTypes.has(drawing.type)) {
        if (stepIndex < visibleStepCount) {
          illustrations.push({ drawing, stepIndex });
        }
      }
    }
  });

  // Second pass: collect and validate all connections
  steps.forEach((step, stepIndex) => {
    const stepConns = Array.isArray(step.connections) ? step.connections : [];
    for (let idx = 0; idx < stepConns.length; idx += 1) {
      const conn = stepConns[idx];
      if (!conn) continue;
      const fromId = (conn.from || conn.from_id || "").trim();
      const toId = (conn.to || conn.to_id || "").trim();
      const relationship = String(conn.relationship || conn.label || "").trim();

      if (!fromId || !toId) {
        errors.push(`Step ${stepIndex + 1}: Connection is missing "from" or "to" node ID.`);
        continue;
      }
      if (!allNodesMap.has(fromId)) {
        errors.push(`Connection references unknown source node "${fromId}".`);
        continue;
      }
      if (!allNodesMap.has(toId)) {
        errors.push(`Connection references unknown target node "${toId}".`);
        continue;
      }
      if (fromId === toId && !conn.allow_self) {
        errors.push(`Self-connection on "${fromId}" is not allowed.`);
        continue;
      }
      if (!relationship) {
        errors.push(`Connection "${fromId}" -> "${toId}" is missing a relationship.`);
        continue;
      }

      const dedupKey = `${fromId}::${toId}::${relationship.toLowerCase()}`;
      if (seenConnections.has(dedupKey)) {
        warnings.push(`Duplicate connection "${fromId}" -> "${toId}" (${relationship}) skipped.`);
        continue;
      }
      seenConnections.add(dedupKey);

      allConnections.push({
        id: conn.id || `edge-${stepIndex}-${idx}-${fromId}-${toId}`,
        from: fromId,
        to: toId,
        relationship,
        type: conn.type || "directed",
        label: conn.label !== undefined ? conn.label : relationship,
        stepIndex,
      });
    }

    // Legacy arrow/line drawings with from_id and to_id
    const stepDrawings = Array.isArray(step.drawings) ? step.drawings : [];
    for (let idx = 0; idx < stepDrawings.length; idx += 1) {
      const drawing = stepDrawings[idx];
      if (!drawing || !edgeTypes.has(drawing.type)) continue;
      if (drawing.from_id && drawing.to_id) {
        const fromId = drawing.from_id.trim();
        const toId = drawing.to_id.trim();
        if (!allNodesMap.has(fromId) || !allNodesMap.has(toId)) {
          errors.push(`Legacy connector "${drawing.id}" references missing node ID.`);
          continue;
        }
        if (fromId === toId) continue;
        const relationship = String(drawing.label || "connects").trim();
        const dedupKey = `${fromId}::${toId}::${relationship.toLowerCase()}`;
        if (seenConnections.has(dedupKey)) continue;
        seenConnections.add(dedupKey);
        allConnections.push({
          id: drawing.id || `legacy-edge-${stepIndex}-${idx}`,
          from: fromId,
          to: toId,
          relationship,
          type: drawing.type === "line" ? "association" : "directed",
          label: drawing.label || "",
          stepIndex,
        });
      } else if (stepIndex < visibleStepCount) {
        illustrations.push({ drawing, stepIndex });
      }
    }
  });

  // Visible subsets for progressive step-by-step playback
  const visibleNodeIds = new Set(
    allNodes.filter((n) => n.stepIndex < visibleStepCount).map((n) => n.id),
  );
  const visibleConnections = allConnections.filter(
    (c) =>
      c.stepIndex < visibleStepCount &&
      visibleNodeIds.has(c.from) &&
      visibleNodeIds.has(c.to),
  );

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    diagramType: diagramType || "relationship",
    allNodes,
    allConnections,
    visibleNodeIds,
    visibleConnections,
    illustrations,
    hasSemanticDiagram: allNodes.length > 0,
    visibleStepCount: slicedSteps.length,
  };
}
