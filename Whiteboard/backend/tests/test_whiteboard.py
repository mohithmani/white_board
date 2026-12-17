import json
import unittest

import httpx
from fastapi import HTTPException
from pydantic import ValidationError

from schemas.whiteboard_schema import (
    DrawingInstruction,
    FollowUpRequest,
    TopicRequest,
    WhiteboardResponse,
)
from services.ollama_service import (
    ModelOutputError,
    _extract_json,
    _parse_follow_up,
    _parse_response,
    answer_follow_up,
    generate_whiteboard,
)


def valid_response() -> dict:
    return {
        "topic": "Concept relationships",
        "introduction": "A child class can reuse a parent class.",
        "steps": [
            {
                "title": "Make the relationship",
                "explanation": "A child extends a parent.",
                "drawings": [
                    {
                        "id": "parent",
                        "type": "rectangle",
                        "x": 20,
                        "y": 20,
                        "width": 150,
                        "height": 80,
                        "label": "Parent",
                    },
                    {
                        "id": "child",
                        "type": "arrow",
                        "x": 170,
                        "y": 60,
                        "x2": 260,
                        "y2": 60,
                        "from_id": "parent",
                        "to_id": "child-class",
                    },
                    {
                        "id": "child-class",
                        "type": "circle",
                        "x": 280,
                        "y": 30,
                        "radius": 35,
                        "label": "Child",
                    },
                ],
            }
        ],
        "important_concepts": ["extends"],
        "conclusion": "Inheritance shares behavior between classes.",
    }


class WhiteboardSchemaTests(unittest.TestCase):
    def test_valid_model_json_is_parsed(self):
        response = _parse_response(json.dumps(valid_response()), WhiteboardResponse)
        assert response.topic == "Concept relationships"
        assert response.steps[0].drawings[1].to_id == "child-class"

    def test_extracts_json_without_discarding_wrapper_text(self):
        source = "```json\n{\"answer\":\"ok\"}\n```"
        extracted, payload = _extract_json(source)
        self.assertEqual(extracted, '{"answer":"ok"}')
        self.assertEqual(payload, {"answer": "ok"})

    def test_json_and_schema_errors_keep_raw_and_extracted_data(self):
        with self.assertRaises(ModelOutputError) as json_error:
            _parse_response('{"topic":', WhiteboardResponse)
        self.assertEqual(json_error.exception.stage, "JSON extraction/parsing")
        self.assertEqual(json_error.exception.raw_response, '{"topic":')

        invalid = '{"topic":"x"}'
        with self.assertRaises(ModelOutputError) as schema_error:
            _parse_response(invalid, WhiteboardResponse)
        self.assertEqual(schema_error.exception.stage, "Pydantic schema validation")
        self.assertEqual(schema_error.exception.extracted_json, invalid)

    def test_all_supported_svg_drawings_and_styles_validate(self):
        shapes = [
            {"id": "rect", "type": "rectangle", "x": 1, "y": 2, "width": 20, "height": 30, "label": "Rectangle"},
            {"id": "round", "type": "rounded_rectangle", "x": 1, "y": 2, "width": 20, "height": 30, "label": "Rounded rectangle"},
            {"id": "circle", "type": "circle", "x": 1, "y": 2, "radius": 10},
            {"id": "ellipse", "type": "ellipse", "x": 1, "y": 2, "width": 20, "height": 30},
            {"id": "line", "type": "line", "x": 1, "y": 2, "x2": 20, "y2": 30},
            {"id": "arrow", "type": "arrow", "x": 1, "y": 2, "x2": 20, "y2": 30},
            {"id": "poly", "type": "polygon", "points": [{"x": 1, "y": 1}, {"x": 20, "y": 1}, {"x": 10, "y": 20}]},
            {"id": "path", "type": "path", "path": "M 100 200 C 80 20 120 20 100 200 Z"},
            {"id": "curve", "type": "curved_line", "x": 1, "y": 2, "control_x": 10, "control_y": 15, "x2": 20, "y2": 30},
            {"id": "text", "type": "text", "x": 1, "y": 2, "text": "label"},
        ]
        for shape in shapes:
            with self.subTest(drawing=shape["type"]):
                DrawingInstruction.model_validate(shape)

        apple_body = DrawingInstruction.model_validate({
            "id": "apple", "type": "path",
            "path": "M 120 100 C 100 75 55 95 60 145 C 65 205 105 235 120 240 C 135 235 175 205 180 145 C 185 95 140 75 120 100 Z",
            "fill": "#d92732", "stroke": "#81202a", "strokeWidth": 3,
            "opacity": 0.95, "borderRadius": 4,
        })
        self.assertEqual(apple_body.model_dump(by_alias=True)["strokeWidth"], 3)
        self.assertEqual(apple_body.model_dump(by_alias=True)["borderRadius"], 4)

    def test_ollama_schema_requires_geometry_for_selected_drawing_type(self):
        response_schema = WhiteboardResponse.model_json_schema()
        drawing_schema = response_schema["$defs"]["DrawingInstruction"]
        curve_schema = next(
            variant for variant in drawing_schema["oneOf"]
            if variant["properties"]["type"]["const"] == "curved_line"
        )
        self.assertIn("control_x", curve_schema["required"])
        self.assertIn("control_y", curve_schema["required"])
        self.assertEqual(curve_schema["properties"]["control_x"]["type"], "number")
        self.assertIn("path", next(
            variant for variant in drawing_schema["oneOf"]
            if variant["properties"]["type"]["const"] == "path"
        )["required"])
        self.assertIn("label", next(
            variant for variant in drawing_schema["oneOf"]
            if variant["properties"]["type"]["const"] == "rounded_rectangle"
        )["required"])

    def test_svg_path_and_paint_reject_markup_and_external_urls(self):
        with self.assertRaises(ValidationError):
            DrawingInstruction.model_validate({"id": "unsafe", "type": "path", "path": "M 0 0 <svg onload=alert(1)>", "fill": "red"})
        with self.assertRaises(ValidationError):
            DrawingInstruction.model_validate({"id": "unsafe", "type": "path", "path": "M 0 0 L 10 10", "fill": "url(https://example.test/x)"})

    def test_out_of_bounds_drawing_is_rejected(self):
        payload = valid_response()
        payload["steps"][0]["drawings"][2].update({"x": 950, "y": 30, "radius": 40})
        try:
            WhiteboardResponse.model_validate(payload)
        except ValidationError:
            return
        raise AssertionError("Out-of-bounds drawing was accepted")

    def test_blank_topic_is_rejected(self):
        try:
            TopicRequest(topic="   ")
        except ValidationError:
            return
        raise AssertionError("Blank topic was accepted")

    def test_lesson_without_any_drawings_is_rejected(self):
        payload = valid_response()
        payload["steps"].append({
            "title": "No visual",
            "explanation": "A text-only step is allowed.",
            "drawings": [],
        })
        self.assertEqual(len(WhiteboardResponse.model_validate(payload).steps), 2)
        payload["steps"][0]["drawings"] = []
        with self.assertRaises(ValidationError):
            WhiteboardResponse.model_validate(payload)

    def test_inheritance_topic_requires_class_boxes_and_relationship_arrow(self):
        lesson = valid_response()
        lesson["topic"] = "Java Inheritance"
        with self.assertRaises(ValidationError):
            WhiteboardResponse.model_validate(lesson)

        lesson["steps"][0]["drawings"] = [
            {"id": "animal", "type": "rounded_rectangle", "x": 20, "y": 20, "width": 150, "height": 80, "label": "Parent class"},
            {"id": "dog", "type": "rounded_rectangle", "x": 260, "y": 20, "width": 150, "height": 80, "label": "Child class"},
            {"id": "inheritance", "type": "arrow", "x": 170, "y": 60, "x2": 260, "y2": 60, "from_id": "dog", "to_id": "animal"},
        ]
        self.assertEqual(WhiteboardResponse.model_validate(lesson).topic, "Java Inheritance")

    def test_apple_topic_requires_curved_colored_illustration_parts(self):
        lesson = valid_response()
        lesson["topic"] = "Draw an apple with a red body, a green leaf and a brown stem."
        lesson["steps"][0]["drawings"] = [
            {"id": "apple_body", "type": "path", "path": "M 120 100 C 100 75 55 95 60 145 C 65 205 105 235 120 240 C 135 235 175 205 180 145 C 185 95 140 75 120 100 Z", "fill": "#d92732"},
            {"id": "apple_leaf", "type": "polygon", "points": [{"x": 120, "y": 100}, {"x": 160, "y": 70}, {"x": 145, "y": 110}], "fill": "green"},
            {"id": "apple_stem", "type": "curved_line", "x": 120, "y": 102, "control_x": 126, "control_y": 80, "x2": 132, "y2": 64, "stroke": "brown", "strokeWidth": 8},
        ]
        self.assertEqual(len(WhiteboardResponse.model_validate(lesson).steps[0].drawings), 3)

        lesson["steps"][0]["drawings"][0]["fill"] = "blue"
        with self.assertRaises(ValidationError):
            WhiteboardResponse.model_validate(lesson)

        lesson["steps"][0]["drawings"][0]["fill"] = "#d92732"
        lesson["steps"][0]["drawings"][2] = {
            "id": "apple_stem",
            "type": "path",
            "path": "M 118 102 C 118 90 122 78 124 64 L 132 66 C 128 80 126 92 126 102 Z",
            "fill": "brown",
        }
        self.assertEqual(len(WhiteboardResponse.model_validate(lesson).steps[0].drawings), 3)

    def test_follow_up_can_connect_to_existing_drawing(self):
        follow_up = {
            "answer": "A Dog is an Animal, so it inherits shared behavior.",
            "drawings": [{
                "id": "dog",
                "type": "rounded_rectangle",
                "x": 400,
                "y": 350,
                "width": 150,
                "height": 80,
                "label": "Dog",
                "from_id": "animal",
            }],
            "important_concepts": ["subclass"],
        }
        response = _parse_follow_up(json.dumps(follow_up), {"animal"})
        self.assertEqual(response.drawings[0].from_id, "animal")

    def test_follow_up_answers_the_specific_question(self):
        response = {
            "answer": "Dog extends Animal because it inherits shared behavior.",
            "drawings": [],
            "important_concepts": [],
        }
        parsed = _parse_follow_up(json.dumps(response), set(), "Why does Dog extend Animal?")
        self.assertIn("Dog extends Animal", parsed.answer)

    def test_generic_answer_is_rejected_for_specific_question(self):
        response = {
            "answer": "Inheritance helps developers reuse code.",
            "drawings": [],
            "important_concepts": [],
        }
        with self.assertRaises(ValueError):
            _parse_follow_up(json.dumps(response), set(), "Why does Dog extend Animal?")

    def test_follow_up_recovers_answer_from_full_lesson_shape(self):
        lesson = valid_response()
        lesson["steps"][0]["title"] = "Why Dog extends Animal"
        lesson["steps"][0]["explanation"] = "Dog extends Animal because it inherits shared behavior."
        response = _parse_follow_up(
            json.dumps(lesson),
            {"parent"},
            "Why does Dog extend Animal?",
        )
        self.assertEqual(response.answer, lesson["steps"][0]["explanation"])
        self.assertEqual([drawing.id for drawing in response.drawings], ["child", "child-class"])

    def test_follow_up_recovers_text_when_model_omits_all_diagrams(self):
        lesson = valid_response()
        lesson["steps"][0]["drawings"] = []
        response = _parse_follow_up(json.dumps(lesson), set())
        self.assertEqual(response.answer, lesson["conclusion"])
        self.assertEqual(response.drawings, [])

    def test_follow_up_cannot_reuse_existing_drawing_id(self):
        follow_up = {
            "answer": "The parent class provides shared behavior.",
            "drawings": [{
                "id": "animal",
                "type": "circle",
                "x": 400,
                "y": 350,
                "radius": 40,
                "label": "Animal",
            }],
            "important_concepts": [],
        }
        with self.assertRaises(ValueError):
            _parse_follow_up(json.dumps(follow_up), {"animal"})

    def test_empty_follow_up_question_is_rejected(self):
        with self.assertRaises(ValidationError):
            FollowUpRequest(
                topic="Inheritance",
                question=" ",
                introduction="A class relationship.",
                previous_steps=[],
                important_concepts=[],
                existing_drawing_ids=[],
            )


class InvalidOllamaResponseTests(unittest.IsolatedAsyncioTestCase):
    async def test_follow_up_uses_its_own_response_schema(self):
        seen_schemas = []
        model_response = {
            "answer": "Dog extends Animal because it inherits shared behavior.",
            "drawings": [],
            "important_concepts": [],
        }

        async def handler(request: httpx.Request) -> httpx.Response:
            payload = json.loads(request.content)
            seen_schemas.append(payload["format"])
            return httpx.Response(200, json={"message": {"content": json.dumps(model_response)}})

        original_client = httpx.AsyncClient

        def client_factory(**kwargs):
            return original_client(transport=httpx.MockTransport(handler), **kwargs)

        from unittest.mock import patch

        request = FollowUpRequest(
            topic="Java inheritance",
            question="Why does Dog extend Animal?",
            introduction="Subclasses inherit from parent classes.",
            previous_steps=[],
            important_concepts=[],
            existing_drawing_ids=[],
        )
        with patch("services.ollama_service.httpx.AsyncClient", side_effect=client_factory):
            response = await answer_follow_up(request)
        self.assertIn("answer", seen_schemas[0]["properties"])
        self.assertNotIn("topic", seen_schemas[0]["properties"])
        self.assertIn("Dog extends Animal", response.answer)

    async def test_invalid_model_output_returns_http_502(self):
        seen_requests = []

        async def handler(request: httpx.Request) -> httpx.Response:
            seen_requests.append(json.loads(request.content))
            return httpx.Response(200, json={"message": {"content": "{}"}})

        transport = httpx.MockTransport(handler)
        original_client = httpx.AsyncClient

        def client_factory(**kwargs):
            return original_client(transport=transport, **kwargs)

        from unittest.mock import patch

        with patch("services.ollama_service.httpx.AsyncClient", side_effect=client_factory):
            with self.assertLogs("services.ollama_service", level="ERROR") as logs:
                try:
                    await generate_whiteboard("A topic")
                except HTTPException as error:
                    self.assertEqual(error.status_code, 502)
                    self.assertIn("Pydantic schema validation", error.detail)
                else:
                    raise AssertionError("Invalid Ollama output did not return HTTP 502")
        assert len(seen_requests) == 2
        self.assertIn("Raw Gemma response", "\n".join(logs.output))
        self.assertIn("Extracted JSON", "\n".join(logs.output))
        self.assertEqual(seen_requests[1]["messages"][-2]["content"], "{}")
        self.assertIn("Failure stage: Pydantic schema validation", seen_requests[1]["messages"][-1]["content"])

    async def test_invalid_json_is_sent_back_and_corrected(self):
        requests = []
        invalid_response = "```json\ninvalid\n```"
        responses = [invalid_response, json.dumps(valid_response())]

        async def handler(request: httpx.Request) -> httpx.Response:
            requests.append(json.loads(request.content))
            return httpx.Response(200, json={"message": {"content": responses.pop(0)}})

        original_client = httpx.AsyncClient

        def client_factory(**kwargs):
            return original_client(transport=httpx.MockTransport(handler), **kwargs)

        from unittest.mock import patch

        with patch("services.ollama_service.httpx.AsyncClient", side_effect=client_factory):
            with self.assertLogs("services.ollama_service", level="ERROR"):
                result = await generate_whiteboard("Inheritance")
        self.assertEqual(result.topic, "Concept relationships")
        self.assertEqual(len(requests), 2)
        retry_messages = requests[1]["messages"]
        self.assertEqual(retry_messages[-2], {"role": "assistant", "content": invalid_response})
        self.assertIn("Failure stage: JSON extraction/parsing", retry_messages[-1]["content"])

    async def test_model_timeout_returns_http_504(self):
        async def handler(request: httpx.Request) -> httpx.Response:
            raise httpx.ReadTimeout("model request timed out", request=request)

        transport = httpx.MockTransport(handler)
        original_client = httpx.AsyncClient

        def client_factory(**kwargs):
            return original_client(transport=transport, **kwargs)

        from unittest.mock import patch

        with patch("services.ollama_service.httpx.AsyncClient", side_effect=client_factory):
            try:
                await generate_whiteboard("A topic")
            except HTTPException as error:
                self.assertEqual(error.status_code, 504)
            else:
                raise AssertionError("Model timeout did not return HTTP 504")


class SemanticDiagramSchemaTests(unittest.TestCase):
    def _semantic_lesson(self) -> dict:
        return {
            "topic": "Java Collections Framework",
            "diagram_type": "hierarchy",
            "introduction": "Java Collections organize data structures under unified interfaces.",
            "steps": [
                {
                    "title": "Root interface",
                    "explanation": "Iterable and Collection sit at the top.",
                    "nodes": [
                        {"id": "collection", "label": "Collection", "type": "interface", "level": 0},
                        {"id": "list", "label": "List", "type": "interface", "level": 1},
                    ],
                    "connections": [
                        {"from": "collection", "to": "list", "relationship": "extends", "type": "extends"}
                    ],
                    "drawings": [],
                }
            ],
            "important_concepts": ["Collection", "List"],
            "conclusion": "List extends Collection.",
        }

    def test_semantic_diagram_validates_and_serializes_with_from_to_aliases(self):
        parsed = WhiteboardResponse.model_validate(self._semantic_lesson())
        dumped = parsed.model_dump(by_alias=True)
        self.assertEqual(dumped["diagram_type"], "hierarchy")
        self.assertEqual(dumped["steps"][0]["connections"][0]["from"], "collection")
        self.assertEqual(dumped["steps"][0]["connections"][0]["to"], "list")
        self.assertEqual(dumped["steps"][0]["connections"][0]["relationship"], "extends")

    def test_semantic_diagram_rejects_unknown_node_references(self):
        payload = self._semantic_lesson()
        payload["steps"][0]["connections"][0]["to"] = "missing_node"
        with self.assertRaises(ValidationError):
            WhiteboardResponse.model_validate(payload)

    def test_semantic_diagram_rejects_self_connections_by_default(self):
        payload = self._semantic_lesson()
        payload["steps"][0]["connections"][0]["to"] = "collection"
        with self.assertRaises(ValidationError):
            WhiteboardResponse.model_validate(payload)

    def test_semantic_diagram_rejects_duplicate_connections(self):
        payload = self._semantic_lesson()
        payload["steps"][0]["connections"].append(
            {"from": "collection", "to": "list", "relationship": "extends", "type": "extends"}
        )
        with self.assertRaises(ValidationError):
            WhiteboardResponse.model_validate(payload)

    def test_semantic_inheritance_topic_accepts_nodes_and_connections(self):
        payload = self._semantic_lesson()
        payload["topic"] = "Java Inheritance"
        parsed = WhiteboardResponse.model_validate(payload)
        self.assertEqual(parsed.topic, "Java Inheritance")

    def test_follow_up_semantic_nodes_and_connections_validate(self):
        follow_up = {
            "answer": "ArrayList implements List with a resizable array.",
            "nodes": [{"id": "arraylist", "label": "ArrayList", "type": "class"}],
            "connections": [
                {"from": "arraylist", "to": "list", "relationship": "implements", "type": "implements"}
            ],
            "drawings": [],
            "important_concepts": ["ArrayList"],
        }
        parsed = _parse_follow_up(json.dumps(follow_up), {"collection", "list"}, "What implements List?")
        self.assertEqual(parsed.nodes[0].id, "arraylist")
        self.assertEqual(parsed.connections[0].to_id, "list")

