# Intel AI — architecture (PROMPT 18)

The AI layer is **assistive and grounded**: every generated answer is built
from retrieved platform data, cites its Intel refs, distinguishes verified
from unverified, and can never see content the requester couldn't read
directly. Nothing the AI produces ever mutates report or incident state.

## Layers

```
 POST /v1/ai/assistant ─┐
                        │   intent parse → retrieval → LlmProvider.synthesize
                        ▼
 AssistantService ── AiRetrievalService ──► intel_reports
                        │                    (PUBLIC + PUBLISHED/UPDATED/
                        │                     CORRECTED only, diplomatic
                        │                     fence applied per-viewer)
                        ▼
                   LlmProvider ──► answer text + citations persisted
                        │             (ai_conversations / ai_messages)
        ┌───────────────┴───────────────┐
 ExtractiveLlmProvider          HttpLlmProvider
 (default, in-process,          (env-gated: AI_EXTERNAL_ENABLED +
  deterministic, no calls)       AI_LLM_BASE_URL/KEY/MODEL —
                                  OpenAI-compatible /chat/completions)
```

## Provider abstraction (E)

`LLM_PROVIDER` is a token; the factory picks `HttpLlmProvider` only when
`AI_EXTERNAL_ENABLED=true` AND base URL + key + model are set — otherwise
`ExtractiveLlmProvider`. Swapping vendors = implementing `LlmProvider`
(`synthesize`, optional `translate`) and changing the factory. No
application code touches a vendor SDK.

**Fallback**: any external failure or a response that cites a ref not in
the retrieved set is discarded → extractive composer answers instead.
Hallucinated citations are post-validated out, not merely discouraged.

## Privacy controls (E)

- `LlmContext` is the only shape allowed across the provider boundary:
  publicRef, title, timestamps, verification status, geo **names**
  (locality/area/country) — never author IDs/handles, contact data, or
  coordinates beyond locality names. Restricted coordinates are never
  selected at all.
- Anonymous callers get stateless answers (no conversation rows) and only
  what an unauthenticated viewer could see.
- Retrieval hardwires `visibility=PUBLIC` +
  `lifecycle∈{PUBLISHED,UPDATED,CORRECTED}`; FOLLOWERS_ONLY/RESTRICTED
  intel is unreachable by construction (spec-verified).
- The diplomatic country fence applies per-viewer — a restricted scope
  returns a limitation, not data.

## Capabilities (A)

| Capability | Where |
|---|---|
| Category classification | `HeuristicAiAdvisor.classifyText` — keyword lexicon → category + confidence + matched terms |
| Subcategory suggestions | same call returns `suggestedSubcategoryKeys` via seeded-key lexicon |
| Geographic entity resolution | `AiRetrievalService.resolvePlace` — locality → admin area → country, exact then prefix |
| Duplicate detection | advisor `detectDuplicates` — media sha256 + pg_trgm text similarity |
| Incident clustering | `GET /v1/ai/clusters` — same country+area+category within 72h → suggestion payloads |
| Language translation | `POST /v1/ai/translate` — external provider only; honest 503 when unconfigured |
| Report summarization | extractive composer + `GET /v1/pulse/summary` (hierarchical drill-down) |
| Search assistance | assistant NL intent parse → structured retrieval |
| Moderation assistance | `GET /v1/ai/analysis/:reportId` — duplicates, suspicious flags, evidence comparison, location consistency |
| Evidence inconsistency | `compareEvidence` (hash mismatches/dupes) + `checkLocationConsistency` (author-declared country vs report country) |

## Assistant (B/C/D)

- `POST /v1/ai/assistant {question, conversationId?}` →
  `{answer, citations[], scope, window, counts, confidence, limitations[], provider, intent}`
- Intent parser handles: place (`in/around/near/at <place>`), temporal
  (today→24h, yesterday, week, month, latest→72h), categories (11-key
  lexicon), verification (disputed/verified filters), refs (`OI-`,
  `INC-`), and question kind (situation/summary/list/incident/status).
- Geographic hierarchy: the resolved scope IS the level — country →
  admin area → locality — so "in Kano" vs "around Lekki" vs "in Nigeria"
  naturally drill Country → State → City/Locality.
- Persistence: `ai_conversations` + `ai_messages` (citations + meta
  stored per answer — the audit trail of what the AI claimed and on
  what evidence).

## Async processing (E)

`POST /v1/ai/triage/:reportId` (VERIFICATION role) → `ai.triage.requested`
outbox event → `OutboxRelayService.onAiTriageRequested` runs the advisory
analysis off the request path, stores an `ai_triage_results` row, and
notifies the requester (`AI_TRIAGE` kind). Outbox retry/dead-letter
machinery applies unchanged.

## Evaluation tests

`assistant.service.spec.ts` — 12 specs: intent parsing (place/temporal/
verification/category/refs), cited answer construction, diplomatic-fence
limitation, honest no-data, disputed-only retrieval, PUBLIC-visibility
hardwiring, hallucinated-ref rejection, provider-failure fallback,
authed-only persistence.
