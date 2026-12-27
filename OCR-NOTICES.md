# Local OCR: dependencies, models and notices

More Food uses an on-device OCR worker built with the following exact npm packages:

| Package | Version | Upstream | License |
|---|---:|---|---|
| tesseract.js | 7.0.0 | https://github.com/naptha/tesseract.js | Apache-2.0 |
| tesseract.js-core | 7.0.0 | https://github.com/naptha/tesseract.js-core/tree/v7.0.0 | Apache-2.0, embedded third-party notices below |
| @tesseract.js-data/rus | 1.0.0 | https://github.com/naptha/tessdata | npm wrapper metadata MIT; model files from Apache-2.0 tessdata_best |
| @tesseract.js-data/eng | 1.0.0 | https://github.com/naptha/tessdata | npm wrapper metadata MIT; model files from Apache-2.0 tessdata_best |

The Naptha project describes `4.0.0_best_int` as integerized Tesseract Best LSTM language data: https://github.com/naptha/tessdata/blob/gh-pages/README.md. Upstream models: https://github.com/tesseract-ocr/tessdata_best (Apache-2.0), license text copied from https://raw.githubusercontent.com/tesseract-ocr/tessdata_best/main/LICENSE. Naptha upstream data-repository license copied from https://raw.githubusercontent.com/naptha/tessdata/gh-pages/LICENSE. Model bytes are unchanged from package versions locked by npm.

Additional language assets are sourced from the official Apache-2.0
[tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast) repository at
commit `87416418657359cb625c412a48b6e1d6d41c29bd`. The pinned root Git tree
contains 121 additional distinct language models (the `frk` symlink is an
alias of `deu_latf`, not an additional file; `osd` and `equ` are not
language models). With the existing Russian and English integerized Best
models, 123 selectable models/variants are available. All model bytes and
sizes were checked against the upstream Git tree and individually pinned
raw SHA256 in `src/infrastructure/ocr/model-manifest.json`, shipped as
`ocr/licenses/model-manifest.json`. The exact upstream license is shipped
as `ocr/licenses/tessdata-fast-LICENSE`.

SHA256 of the existing optimized model gzip files:

- rus: f51f5edc992249ff9b70a227b22f242dfa47b2b1bbc7ae0ea74908640c101f6a
- eng: 45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91

Tesseract.js-core npm binaries were checked against Git tag v7.0.0 (all six wasm.js/wasm pairs match upstream tag commit). Native submodule and Emscripten 4.0.15 licenses, source URLs and fingerprints are recorded in `third-party/ocr/OCR-NATIVE-NOTICES.md`, `native-sources.tsv`, `native-sha256.txt` and included license files. See upstream license inventory issue https://github.com/naptha/tesseract.js-core/issues/44: upstream does not publish an exhaustive effective link map for native binary runtime components. The checked-in notices are a conservative exact-component set, not a claim that upstream has resolved that issue. Review any upstream notice update before changing OCR versions or external distribution.

This software is based in part on the work of the Independent JPEG Group.

Build script `scripts/prepare-ocr-assets.mjs` copies package licenses and
unchanged local worker/core assets. For the additional models, the
build-only cache `.cache/ocr-models` is verified by decompressed size and
raw SHA256 each build. If cache files are missing or corrupt, the build
retrieves one exact official archive (352,216,124 bytes, SHA256
`20fb02fa4999a394ed8408a5ed187168bf22df6e177826018c62e78df2addde1`)
from its pinned commit, checks the archive hash, extracts only explicitly
listed regular root model files, verifies each raw model, and gzips it.
No model binaries are tracked in the repository. An already verified
archive may be provided offline via `MORE_FOOD_OCR_ARCHIVE`; the cache path
can be overridden via `MORE_FOOD_OCR_CACHE`. No credential or arbitrary
model-server URL is needed. The CI cache key includes the manifest hash;
restored caches are not trusted without re-verification.

The full language bundle is approximately 173 MiB gzipped (raw 329 MiB);
the user downloads only the one or two explicitly selected models, not
the full bundle. Build output `public/ocr` is ignored in git. The PWA shell
does not precache any language model; static assets are served from the
application's own origin. The verified classic worker adapter wraps the
unchanged upstream Tesseract worker, limits requests to same-origin
read-only OCR assets, validates each model's bounded decompressed bytes
against its raw SHA256, and stores only selected verified language bytes
in a separate versioned CacheStorage namespace scoped to the app path.
Repeated use rechecks the model hash, discards corrupted entries and
recovers with a verified same-origin request if connected. Old model-cache
versions are not forcibly deleted while other app versions may use them.
Browser storage can be evicted; first use of a language may need a network
connection to the static app files. No third-party CDN or photo upload.

Tesseract.js 7.0.0's documented direct `Lang[]` byte-loading interface
does not consistently initialize language names (its installed initialize
implementation joins `.data`, not `.code`, for object languages). The
wrapper keeps the supported string language selection path and verifies
bytes before the unchanged vendor worker consumes them, with vendor IDB
model caching disabled. This also prevents an old unverified vendor cache
from being substituted after upgrade. Selected package photo Blobs and
OCR text stay in browser memory; only the optional original photo is
stored after explicit product save. OCR result remains a review-only draft.

Verification 2026-12-27: standalone npm lock audit --omit=dev reported zero vulnerabilities; root integrated lock still needs its own audit. Production build using relative Vite base served under /more-food/ and real Chromium OCR succeeded on synthetic Cyrillic package image: correct 500 g net (gross 520 g), 350 kcal, per100g, 12.5 g protein, 68.4 g carbohydrate. Printed zero was OCR-read as Cyrillic О, left unknown and manually corrected to 0; no silent replacement. Request capture was same-origin worker/core/rus/eng only and two local blob URLs, no failed requests.
