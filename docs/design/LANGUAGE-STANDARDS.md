# Language Standards — Plain Language Contract

Our Intel is used by ordinary people, including first-time smartphone
users and people reporting under stress. Every user-facing string must
be understandable without technical or domain knowledge. The platform
must never make a user feel unintelligent.

## Rules

1. **Say what it does, not what it's called.** Prefer the action's
   outcome over the system's vocabulary.
2. **One idea per sentence.** Short sentences. Present tense.
3. **Questions for inputs.** Labels phrased as the question the user is
   answering ("Where did it happen?", "When did this happen?").
4. **No codes in user copy.** Never show HTTP codes, enum names, or
   stack fragments. Status names (VERIFIED etc.) may appear only where
   a plain-language explanation sits next to them.
5. **Failures are reassuring.** State what happened, that nothing was
   lost, and what to do next — always with a retry when retryable.
6. **Technical definitions are opt-in.** Concepts get a one-line plain
   explanation via `Term`; deeper detail only on request.

## Vocabulary

| Don't say | Say |
|---|---|
| Corroborate Intel | Confirm what you saw |
| Corroboration | Other people reporting the same thing |
| Geospatial intelligence | What's happening in this area |
| Administrative area / subdivision | State, region or city |
| Incident cluster | Related reports |
| Submit evidence | Add a photo or video |
| Evidence submission | A photo or video that supports your report |
| Verification pending | Waiting for review |
| Feed synchronization failed | Couldn't refresh — your saved content is still here |
| HTTP 5xx / Service unavailable | Our Intel is having trouble connecting. Try again shortly |
| 401 / Unauthorized | Please sign in again |
| 403 / Forbidden | You don't have access to this |
| 404 / Not found | We couldn't find that |
| Geolocation coordinates | Exact spot (optional) |
| Authenticate / Sign-in token | Sign in |
| Draft synchronization | Draft saved |
| Publish artifact | Publish report |
| Cursor / pagination token | Show more |

## Glossary (one-line explanations — source of truth in `lib/plain.ts` / `plain.dart`)

- **Intel** — a report about something happening in a place.
- **Verification** — checks that decide how much a report can be trusted.
- **Corroboration** — other people independently reporting the same thing.
- **Evidence** — a photo, video or recording that supports a report.
- **Developing incident** — a situation still unfolding, updated as new reports arrive.
- **Following a place** — seeing new reports from an area in your feed.
- **Anonymous reporting** — publishing without your name attached; your identity stays hidden from the public.

## Error message pattern

`What went wrong` + `reassurance` + `next step`.
Example: "Couldn't refresh the feed. Your saved reports are still here — try again."

Staff-facing surfaces (admin, verification console, Pro API docs) may
keep precise technical terms — those users opted into the vocabulary.
