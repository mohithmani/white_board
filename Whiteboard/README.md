# Focusly AI Whiteboard

A standalone React whiteboard and FastAPI service that asks a local Ollama
`gemma3:4b` model for validated explanations and SVG drawing instructions.

## Tests

From `Whiteboard\backend`, run:

```powershell
python -m unittest discover -s tests -v
```

## Run locally

1. Make sure Ollama is running and `gemma3:4b` is available
   (`ollama pull gemma3:4b` if needed).
2. Start the API:

   ```powershell
   cd Whiteboard\backend
   python -m pip install -r requirements.txt
   python -m uvicorn main:app --reload --host 127.0.0.1 --port 8000
   ```

3. In another terminal, start the React app:

   ```powershell
   cd Whiteboard\frontend
   npm install
   npm run dev
   ```

4. Open `http://127.0.0.1:5173`.

The API uses `OLLAMA_CHAT_URL`, `OLLAMA_MODEL`, and
`OLLAMA_TIMEOUT_SECONDS` environment variables when set. The frontend API
origin can be changed with `VITE_API_URL`.

Generate endpoint: `POST /api/whiteboard/generate` with
`{"topic":"Java inheritance"}`. Model output is schema-validated before it is
returned; malformed JSON or drawings outside the SVG canvas produce an explicit
502 error rather than being rendered.

The lesson is navigable and plays in order: introduction, animated drawing
reveal, spoken step explanation, and conclusion. Browser speech synthesis is
used when available; otherwise visual playback remains available with a
timed-step fallback. `POST /api/whiteboard/follow-up` accepts the current lesson
context and returns an answer plus optional additional drawings, which are
appended without removing previous whiteboard elements.
