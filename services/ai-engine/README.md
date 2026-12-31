# ai-engine

Python (FastAPI) intelligence service for Our Intel — classification,
duplicate detection, summarization and the conversational assistant
(Prompt 18).

## Development

```bash
cd services/ai-engine
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env
uvicorn app.main:app --reload --port 8000
```

- Health: `GET /health`, `GET /ready`
- Capabilities: `GET /v1/capabilities`
- Tests: `pytest`
- Lint/format: `ruff check .` / `ruff format .`

Hard rule: AI may suggest and prioritize — it must never auto-declare
sensitive allegations true/false or invent events. Every answer cites
source Intel IDs.
