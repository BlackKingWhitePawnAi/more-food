# Local OCR: dependencies, models and notices

More Food uses an on-device OCR worker built with the following exact npm packages:

| Package | Version | Upstream | License |
|---|---:|---|---|
| tesseract.js | 7.0.0 | https://github.com/naptha/tesseract.js | Apache-2.0 |
| tesseract.js-core | 7.0.0 | https://github.com/naptha/tesseract.js-core/tree/v7.0.0 | Apache-2.0, embedded third-party notices below |
| @tesseract.js-data/rus | 1.0.0 | https://github.com/naptha/tessdata | npm wrapper metadata MIT; model files from Apache-2.0 tessdata_best |
| @tesseract.js-data/eng | 1.0.0 | https://github.com/naptha/tessdata | npm wrapper metadata MIT; model files from Apache-2.0 tessdata_best |

The Naptha project describes `4.0.0_best_int` as integerized Tesseract Best LSTM language data: https://github.com/naptha/tessdata/blob/gh-pages/README.md. Upstream models: https://github.com/tesseract-ocr/tessdata_best (Apache-2.0), license text copied from https://raw.githubusercontent.com/tesseract-ocr/tessdata_best/main/LICENSE. Naptha upstream data-repository license copied from https://raw.githubusercontent.com/naptha/tessdata/gh-pages/LICENSE. Model bytes are unchanged from package versions locked by npm.

SHA256 of selected model gzip files:

- rus: f51f5edc992249ff9b70a227b22f242dfa47b2b1bbc7ae0ea74908640c101f6a
- eng: 45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91

Tesseract.js-core npm binaries were checked against Git tag v7.0.0 (all six wasm.js/wasm pairs match upstream tag commit). Native submodule and Emscripten 4.0.15 licenses, source URLs and fingerprints are recorded in `third-party/ocr/OCR-NATIVE-NOTICES.md`, `native-sources.tsv`, `native-sha256.txt` and included license files. See upstream license inventory issue https://github.com/naptha/tesseract.js-core/issues/44: upstream does not publish an exhaustive effective link map for native binary runtime components. The checked-in notices are a conservative exact-component set, not a claim that upstream has resolved that issue. Review any upstream notice update before changing OCR versions or external distribution.

This software is based in part on the work of the Independent JPEG Group.

Build script `scripts/prepare-ocr-assets.mjs` copies package licenses and bundled worker notices, all tracked `third-party/ocr` notices, and the unchanged local JS/WASM/model assets into `public/ocr` (ignored in git). No CDN, no model downloads at app runtime from third parties. First OCR needs only the app's same-origin assets (~9.5 MB selected LSTM/model bundle; all three architecture variants total ~17 MB static distribution). The main application does not fetch models until explicit OCR. Selected package photo Blobs and OCR text stay in browser memory/local IndexedDB. Only the optional user-selected original photo is stored with explicit product save; raw OCR is review-only.

Verification 2026-12-27: standalone npm lock audit --omit=dev reported zero vulnerabilities; root integrated lock still needs its own audit. Production build using relative Vite base served under /more-food/ and real Chromium OCR succeeded on synthetic Cyrillic package image: correct 500 g net (gross 520 g), 350 kcal, per100g, 12.5 g protein, 68.4 g carbohydrate. Printed zero was OCR-read as Cyrillic О, left unknown and manually corrected to 0; no silent replacement. Request capture was same-origin worker/core/rus/eng only and two local blob URLs, no failed requests.
