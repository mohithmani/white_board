import json


def _diagram_rules(topic: str) -> str:
    return f"""Diagram & drawing rules:
- For ALL conceptual, technical, architectural, process, hierarchy, network, mind-map,
  and relationship diagrams, DO NOT calculate or output coordinates (x, y, width, height,
  x2, y2) for boxes or arrows. The layout engine computes all positions and arrow routes
  automatically.
- Instead, populate "nodes" and "connections" in each step (and leave "drawings": []).
- Set "diagram_type" to the best fit:
  - "hierarchy": tree/class/inheritance/taxonomy/OSI-stack hierarchies
  - "flowchart_td": top-down process or request-response flowcharts
  - "flowchart_lr": left-to-right pipelines or workflows
  - "network": system/cloud/database/client-server architectures
  - "mind_map": central topic with radiating branches
  - "concept_map": interconnected concepts with labeled relationships
  - "relationship": general graphs
  - "illustration": ONLY when asked to draw a physical object (e.g., an apple)
- Each node in "nodes" must have:
  - "id": unique short identifier (e.g. "collection", "list")
  - "label": concise human-readable label (e.g. "Collection", "List")
  - "type": one of concept, class, interface, abstract_class, process, decision,
    start_end, database, server, client, cloud, layer, location, group, node
  - Optional: "level" (integer layer/depth hint), "group" (cluster ID), "fill", "stroke"
- Each connection in "connections" must have:
  - "from": existing source node ID
  - "to": existing target node ID
  - "relationship": concise relationship verb/phrase (e.g. "extends", "implements",
    "sends request to", "stores data in", "connects to")
  - "type": one of directed, extends, implements, bidirectional, dashed, association,
    flow, contains
  - Optional: "label" (short edge label if different from relationship)
- Every connection MUST reference two existing, distinct node IDs (no self-connections,
  no duplicate connections, no dangling IDs).
- Only use "drawings" (with 1000x700 SVG geometry: path, polygon, circle, ellipse,
  curved_line, line, text) when "diagram_type" is "illustration" for an organic/physical
  object illustration.
- Include at least one important concept in "important_concepts".
- Return strictly valid JSON only. Never include Markdown, code fences, comments,
  extra keys, or text outside the JSON object.

Requested topic: {json.dumps(topic, ensure_ascii=False)}
"""


def build_whiteboard_prompt(topic: str) -> str:
    example = {
        "topic": topic,
        "diagram_type": "hierarchy",
        "introduction": "A short, accessible introduction.",
        "steps": [
            {
                "title": "Start with the root concept",
                "explanation": "Explain the foundational node in simple language.",
                "nodes": [
                    {
                        "id": "core",
                        "label": "Core Concept",
                        "type": "concept",
                        "level": 0,
                    }
                ],
                "connections": [],
                "drawings": [],
            },
            {
                "title": "Add a related concept",
                "explanation": "Show how a child or next step connects to the root.",
                "nodes": [
                    {
                        "id": "detail",
                        "label": "Specific Concept",
                        "type": "concept",
                        "level": 1,
                    }
                ],
                "connections": [
                    {
                        "from": "core",
                        "to": "detail",
                        "relationship": "includes",
                        "type": "directed",
                    }
                ],
                "drawings": [],
            },
        ],
        "important_concepts": ["Core Concept"],
        "conclusion": "A concise recap.",
    }
    if "apple" in topic.casefold():
        example = {
            "topic": topic,
            "diagram_type": "illustration",
            "introduction": "An apple can be drawn from a curved body, a leaf, and a stem.",
            "steps": [
                {
                    "title": "Draw the apple body",
                    "explanation": "A closed curved path gives the apple a shallow crown dip, rounded shoulders, and broad rounded base.",
                    "nodes": [],
                    "connections": [],
                    "drawings": [
                        {
                            "id": "apple_body",
                            "type": "path",
                            "path": "M 500 265 C 484 248 466 243 445 248 C 395 253 375 292 380 345 C 385 407 421 457 466 480 C 480 488 491 482 500 474 C 509 482 520 488 534 480 C 579 457 615 407 620 345 C 625 292 605 253 555 248 C 534 243 516 248 500 265 Z",
                            "fill": "red",
                        }
                    ],
                },
                {
                    "title": "Add a green leaf",
                    "explanation": "A green leaf sits beside the top of the apple.",
                    "nodes": [],
                    "connections": [],
                    "drawings": [
                        {
                            "id": "apple_leaf",
                            "type": "path",
                            "path": "M 500 265 C 517 229 550 211 575 218 C 570 243 545 263 500 265 Z",
                            "fill": "green",
                        }
                    ],
                },
                {
                    "title": "Add a brown stem",
                    "explanation": "A short brown stem attaches to the apple crown.",
                    "nodes": [],
                    "connections": [],
                    "drawings": [
                        {
                            "id": "apple_stem",
                            "type": "path",
                            "path": "M 495 263 C 495 245 505 230 510 215 L 518 218 C 513 235 508 248 508 263 Z",
                            "fill": "brown",
                        }
                    ],
                },
            ],
            "important_concepts": ["Apple silhouette", "Leaf", "Stem"],
            "conclusion": "The curved red body, green leaf, and brown stem form a recognizable apple.",
        }
    elif "inherit" in topic.casefold():
        example = {
            "topic": topic,
            "diagram_type": "hierarchy",
            "introduction": "Inheritance lets a child class reuse features from a parent class.",
            "steps": [
                {
                    "title": "Start with the parent class",
                    "explanation": "The parent class defines features that can be shared.",
                    "nodes": [
                        {
                            "id": "parent_class",
                            "label": "Parent Class",
                            "type": "class",
                            "level": 0,
                        }
                    ],
                    "connections": [],
                    "drawings": [],
                },
                {
                    "title": "Add the child class and inheritance link",
                    "explanation": "The child class extends and reuses the parent class features.",
                    "nodes": [
                        {
                            "id": "child_class",
                            "label": "Child Class",
                            "type": "class",
                            "level": 1,
                        }
                    ],
                    "connections": [
                        {
                            "from": "child_class",
                            "to": "parent_class",
                            "relationship": "extends",
                            "type": "extends",
                        }
                    ],
                    "drawings": [],
                },
            ],
            "important_concepts": ["Parent class", "Child class", "Inheritance"],
            "conclusion": "Inheritance allows a child class to reuse and extend a parent class.",
        }
    return f"""You are a clear, technically accurate interactive teacher creating a whiteboard lesson.
Explain the requested topic from fundamentals in simple language. Break it into small,
ordered teaching steps. Each step should introduce one idea and reveal only the diagram
nodes and connections relevant to that idea, so the learner can build the diagram
progressively. Put participating nodes in earlier or the same step, and connect them
with semantic "connections" referencing their IDs. Avoid clutter.

Return ONLY valid JSON matching this exact structure:
{json.dumps(example, ensure_ascii=False)}

When the request asks to draw or illustrate a physical object, set "diagram_type" to
"illustration" and use "drawings" with SVG paths. For an apple specifically, draw a
recognizable apple silhouette with a curved red SVG path, a green leaf, and a brown stem.

If the requested topic is inheritance, create labeled class nodes and connect them with
a semantic connection ("relationship": "extends", "type": "extends") referencing their IDs.

{_diagram_rules(topic)}"""


def build_follow_up_prompt(
    topic: str,
    question: str,
    introduction: str,
    previous_steps: list[dict[str, str]],
    important_concepts: list[str],
    existing_drawing_ids: list[str],
) -> str:
    context = {
        "topic": topic,
        "introduction": introduction,
        "previous_steps": previous_steps,
        "important_concepts": important_concepts,
        "existing_node_ids": existing_drawing_ids,
    }
    example = {
        "answer": "A concise, direct answer to the student's question.",
        "nodes": [
            {
                "id": "new_idea",
                "label": "Additional Idea",
                "type": "concept",
            }
        ],
        "connections": [
            {
                "from": "new_idea",
                "to": existing_drawing_ids[0] if existing_drawing_ids else "existing_id",
                "relationship": "relates to",
                "type": "directed",
            }
        ],
        "drawings": [],
        "important_concepts": ["New term"],
    }
    return f"""You are an interactive teacher continuing an existing whiteboard lesson.
Use the prior lesson context to answer the student's follow-up accurately and directly.
Make the first sentence directly answer the exact question, using the relevant entities
from the question rather than repeating a general definition of the topic.
Explain simply. Add new nodes/connections only if they improve the answer; otherwise return
empty "nodes", "connections", and "drawings" arrays. Preserve all prior content by returning
only new nodes and connections. New node IDs must not collide with any existing ID.
A connection may point to a listed existing node ID or a new node ID.

Return ONLY valid JSON matching this structure:
{json.dumps(example, ensure_ascii=False)}

{_diagram_rules(topic)}
IMPORTANT: this is a follow-up, not a new lesson. Return exactly the keys
"answer", "nodes", "connections", "drawings", and "important_concepts". Do not return
"topic", "diagram_type", "introduction", "steps", or "conclusion".
Prior lesson context:
{json.dumps(context, ensure_ascii=False)}

Student's follow-up question: {json.dumps(question, ensure_ascii=False)}
"""
