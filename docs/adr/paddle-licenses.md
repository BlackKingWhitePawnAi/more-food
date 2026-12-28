# Experimental PaddleOCR: distribution evidence and release constraints

The static release must ship the full notice set alongside its optional Paddle
worker, same-origin runtime and pinned models. The settings license index links
all retained original texts and provenance. See
[public/licenses/paddle/PADDLE-NOTICES.md](../../public/licenses/paddle/PADDLE-NOTICES.md)
for upstream source links, actual embedded JS source-map evidence, source
availability for Eigen, exact native build evidence, model repackaging and
immutable-YAML mitigation. No claim of a complete object-level native link map:
review this limitation before enabling public distribution. Do not infer
native components from npm dependency ranges or describe embedded js-yaml as
updated merely because the standalone npm dependency is newer.

Retain the exact notice file bytes, source inventory and package/source-map
checks. Changes to the SDK worker, models or ORT runtime require an independent
licensing/native dependency review; fail closed on unexpected checksums.
