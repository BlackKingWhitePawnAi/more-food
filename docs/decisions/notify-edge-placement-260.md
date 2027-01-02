# #260 — Notify: predictable safe-edge placement and library assessment

## Decision

Retain the production Notify queue, independent timers, stable native-dialog portal,
opt-in disclosure, accessibility live regions and validated action semantics.
Only the passive placement policy changes: prefer a free top edge, fall back to
a free bottom edge, then a compact disclosure at either edge. If no physical
target is available at an edge, defer painted output (keep queue/live messages).
A free interior hole is not eligible. A small edge margin may clear one or two
dense control rows, bounded by a quarter of the visible viewport. Explicit
disclosure keeps a safe full anchor when available; the compact fallback opens
from the top edge. Ordinary pages retain the existing bottom
safe region above the navigation/FAB. No new runtime dependency.

## Bounded actual browser PoC

Base: live main `67ee05aa8263c33614ce2743419cb8977a684071`,
tree `2e29ea92e9986ca6fe9c7d3a3857af81bed1e411`. Chromium 158.0.8127.0,
393 × 760 emulated phone, React, native fullscreen and nested dialogs, stable
portal target moved to active `showModal()` dialog. Experimental packages
installed locally then removed from package/lock; neither was published.

### [Sonner](https://github.com/emilkowalski/sonner), [options](https://sonner.emilkowal.ski/toaster)

2.0.8, MIT (Copyright 2023 Emil Kowalski), no runtime dependencies,
174012 bytes unpacked; dist JS 69795 bytes (14650 gzip), CSS 17681 bytes
(3314 gzip). Registry integrity:
`sha512-UM/ByIoFra8yzV75n1o0Puu0bw5U/9UNnDacrJNspekBewIfsQ3D6ez1nvlWpt7aTsO6rujQtifBpycwIivqlg==`.
npm audit --package-lock-only --omit=dev at PoC time: 0 findings.

Native portal preserves the same toast across nested dialogs; frame is exactly
393 × 760 before/during. But top-center card at x8 y7.78 width377 height56
intersects the enabled top CTA (the pointer at CTA center resolves to
`<span>Persistent error</span>`). More critically actual
Field A focus → toast Undo click → Field B click leaves active input Field A:
the published implementation restores `lastFocusedElementRef` in list onBlur.
No supported public option disables that behavior. Toaster hardcodes polite
live region; no public option for the required separate assertive error region
or for disabling its live announcements while retaining our own. Infinite
duration/custom card would require retaining the production queue/timers and
private DOM/focus overrides. Reject to avoid the previously fixed stale focus
and action interception regressions.

### [React Hot Toast](https://react-hot-toast.com/docs/toast)

2.6.1, MIT, runtime dependencies goober ^2.1.16 and csstype ^3.1.3,
199417 bytes unpacked. Registry integrity:
`sha512-gjFsf05dxcku0FkyMtFH+XmYFdA2odXfBVknEr/IZ+XpUjwsgvtY2616sOpUynK+l9ykQDRNpaJ1hYfuximUiA==`.

Same native portal/nested handoff passes; Field B correctly retains focus
after Undo; public ariaProps produces role=alert, aria-live=assertive. Default
fixed top-center still covers the top CTA. More importantly actual browser
inserting 21 distinct indefinite error notifications yields exactly 20 alert
nodes and Error 0 disappears. Published store truncates at its default
toastLimit of 20, no public Toaster/useToaster limit option. Default pause is
shared by the toaster, not independently per visible card. A headless renderer
would require retaining our own persistent queue, timers and collision logic.
Reject rather than silently evict errors or introduce a redundant notification
engine.

These are observed diagnostic outcomes, not a full accessibility or security
certification of either library. Official hosted browser regression remains
required before deployment.
