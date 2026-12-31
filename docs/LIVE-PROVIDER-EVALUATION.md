# Intel Live — Real-Time Video Provider Evaluation

Evaluated for PROMPT 17. Requirements: sub-second latency (viewer
interactions), recording/replay, web + mobile SDKs, availability in
target markets (Nigeria + global south), sane cost scaling, no custom
media transport.

## Candidates

| | LiveKit | Agora | Cloudflare Stream |
|---|---|---|---|
| Architecture | SFU (WebRTC), open source | Proprietary SFU (WebRTC-like) | Ingest→CDN (RTMP/WHIP in, HLS/LL-HLS out) |
| Latency | ~200ms (true realtime, two-way) | ~300-500ms | 3-10s (LL-HLS) — no real interactivity |
| Cost model | Cloud: free tier 50GB/mo then usage; **self-host: infra only, flat** | Per-participant-minute (expensive at viewer scale) | Flat per-minute-delivered (cheap distribution) |
| Recording | Egress API → S3/MinIO (we already run S3-compatible storage) | Cloud recording add-on, per-minute | Built-in (recordings are the product) |
| Geographic availability | Self-hostable anywhere; cloud regions US/EU/Asia | Global edge incl. Africa PoPs | Cloudflare network — excellent edge, but some markets blocked |
| Mobile compatibility | Official Flutter/iOS/Android SDKs | Official SDKs all platforms | Playback-only (HLS) — broadcast needs separate ingest |
| Viewer interactions | Native (data channels, chat, two-way) | Native | None (one-way) |
| Vendor lock-in | Low — open protocol, self-host exit path | High | Medium |

## Decision: LiveKit

- **Latency + interactivity**: questions/comments/moderator interventions
  need sub-second two-way transport; Cloudflare Stream's HLS pipeline is
  one-way by design, and Agora prices interactivity per-minute per-user.
- **Cost scaling**: per-viewer-minute pricing (Agora) explodes on viral
  broadcasts — exactly our worst case. Self-hosted LiveKit scales on
  bandwidth, not per-minute metering.
- **Recording**: LiveKit Egress writes MP4 straight to our existing
  S3-compatible object store (MinIO dev / S3 prod) → replay becomes a
  normal `intel_media` row through the existing pipeline.
- **Mobile**: first-party Flutter SDK (`livekit_client`) — our mobile
  app is Flutter, so no bridging.
- **Exit path**: MIT-licensed SFU — if LiveKit Cloud pricing changes we
  self-host; zero code changes.

Replay/distribution at very large scale can layer Cloudflare Stream
*behind* LiveKit later (egress → CF for cheap replay CDN) — the
provider seam (`LiveProvider`) allows that without refactoring.

## Integration surface

- Token: LiveKit access token is a standard HS256 JWT with a `video`
  grant — generated server-side, no extra dependency.
- Control: Room/Egress REST APIs (`/twirp/`) — room create/end,
  participant remove (moderator intervention), egress start/stop.
- Webhooks: `POST /v1/webhooks/livekit` (Bearer-token auth) →
  participant join/leave drives `viewerCount`; `room_finished` drives
  ENDED + replay materialization.
- Env: `LIVEKIT_URL` (wss:// or http(s)://), `LIVEKIT_API_KEY`,
  `LIVEKIT_API_SECRET`, `LIVEKIT_WEBHOOK_TOKEN`. Unset → provider
  reports itself unconfigured and endpoints degrade cleanly
  (`live_provider_unavailable`).
EOF
echo done