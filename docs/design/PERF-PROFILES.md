# Adaptive Performance Profiles — Capability Assessment & Profiling Report

Prompt 10 deliverable: how Our Intel detects device capability, the three
experience profiles, what each profile changes, and how to reproduce the
measurements on representative hardware.

## 1. Detection signals

Real hardware/OS signals only — device brand is never consulted.

| Signal | Web source | Mobile source | Used for |
|---|---|---|---|
| RAM | `navigator.deviceMemory` (coarse buckets; Firefox/Safari → null) | `/proc/meminfo` MemTotal (Android/Linux; iOS → null) | strongest lite signal |
| CPU cores | `navigator.hardwareConcurrency` | `Platform.numberOfProcessors` | secondary |
| GPU | `WEBGL_debug_renderer_info` unmasked renderer + context creation probe | hw-accel assumed (Impeller); RAM+screen carry the signal | software rasterizer / old Mali/Adreno → lite |
| Screen raster | `screen.w × h × devicePixelRatio` | `PlatformDispatcher.views.first` | big raster + weak GPU squeeze |
| Storage | `navigator.storage.estimate()` quota | not needed for classification | informational |
| Hardware accel | WebGL context creates successfully | implicit | no-GPU → lite immediately |
| Reduced motion | `prefers-reduced-motion` | `accessibilityFeatures.reduceMotion` | respects user/OS choice |
| Platform | `navigator.platform` | `Platform.operatingSystem` | informational |

## 2. Scoring

```
RAM   : ≤2GB → +3 | ≤4GB → +1
cores : ≤4   → +2 | ≤6   → +1
GPU   : no hw accel → +4 | known-weak renderer → +3
raster: >4MP on weak GPU/low RAM → +1
motion: reduced-motion → +2
→ score ≥4 LITE | ≥2 BALANCED | else FULL
```

## 3. Profile matrix

| Capability | FULL | BALANCED | LITE |
|---|---|---|---|
| Glass blur | full radii (10–24px) | ~55% radii | off → documented solid fallbacks |
| Motion | all | shorter/staggered | ~instant (1ms), pulses off |
| Ambient layer | animated | animated | static (no controller) |
| Shadows | full | full | flat 2px |
| Feed images | thumbs ≤4 | thumbs ≤4 | thumbs ≤2, decode ≤480px |
| Discovery strip | on | on | off |
| Map | pulse rings, heatmap, ease/fly | standard | lite mode (static markers, jumpTo, no vignette) |
| Video | autoplay + prefetch | autoplay | tap-to-play only |
| List rendering | default | default | tight cacheExtent (400) |
| API timeouts | 12s | 12s | 6s (shares net.constrained) |

## 4. Representative device classes (expected classification)

| Class | Example | Signals | Expected |
|---|---|---|---|
| Entry-level | Galaxy A03s / Redmi A2+ / Tecno Spark Go | 2–3GB RAM, 4–8 small cores, Mali-G52/GE8320 | **LITE** (≥2GB→3 + cores→2, or 3GB→1+cores→2+raster→1) |
| Older mid | Galaxy A32, Redmi Note 11 | 4GB, 8 cores | **BALANCED** (4GB→1 + cores→0? 8 cores →0 → 1 → FULL; on <6.5in FHD+ raster <4MP → FULL* |
| Mid | Pixel 6a, Galaxy A54 | 6GB, 8 cores | FULL |
| Flagship | Pixel 8, iPhone 15 | 8GB+, 8 cores | FULL |
| Desktop web | any | 8 cores, hw accel | FULL |
| Old laptop / 2GB Chromebook | — | 2GB, ≤4 cores | LITE |

*Borderline case: a 4GB/8-core device lands on FULL unless reduced-motion
or a weak-GPU string adds points — intentional: "never force a weaker
mode than the device can handle."

## 5. Graceful degradation map

| Cannot support | Fallback (information preserved) |
|---|---|
| WebGL / map | glass fallback panel (P04) — report list still reachable via feed/search |
| Backdrop blur | `data-perf` swaps glass tints for solid-fallback tokens; `GlassPanel` renders `_solid` fill |
| Video autoplay | poster + tap-to-load (`_ensureController(force: true)`) |
| Image decode cost | `cacheWidth` cap (lite 480 / balanced 720) |
| GPS | manual geo selection — never required (P05) |
| Camera | gallery/file picker path (P05) |
| Long lists | lazy `ListView.separated` + tight cacheExtent |

## 6. Stability rules enforced

- No OOM risk from image decode: `cacheWidth` bounds it.
- Ambient `AnimationController` never starts on lite/reduced-motion.
- No polling loops added by this system — all listeners are event-driven.
- Startup stays lazy: `install()` is async, doesn't block first frame.
- QA hooks: web `perf.simulate('lite'|'balanced'|'full'|null)`;
  both `data-perf` attrs inspectable in DevTools.

## 7. How to verify on real hardware

- **Web**: DevTools → Rendering → "Emulate CSS prefers-reduced-motion" +
  CPU throttling (4x/6x) for representative lite conditions; check
  `<html data-perf>`; `perf.state` in console.
- **Mobile**: Flutter DevTools memory + raster frames; `flutter run
  --profile` on target class; `PerfMonitor.instance.caps.describe()`.
- Expected lite wins: no `BackdropFilter` widgets in the tree,
  `_controllers` empty in Clips until tapped, `data-perf='lite'` zeroes
  all `--oi-motion-*` / `--oi-glass-blur-*` tokens.
