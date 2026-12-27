# Tesseract.js-core 7.0.0 native dependencies and build-runtime notices

The npm package `tesseract.js-core@7.0.0` is published under Apache-2.0. Its
embedded native code is built from multiple third-party components. Preserve
their license/copyright notices when distributing the unchanged WASM assets.

## Provenance

- Upstream annotated tag: [v7.0.0](https://github.com/naptha/tesseract.js-core/tree/v7.0.0)
- Peeled commit: `acffef2b66eb44a31df297e11d905f4b39001068`
- The installed package's six `.wasm` and six corresponding `.wasm.js` files
  were checked with Git blob hashing against this exact commit; all match
  byte-for-byte.
- The [build script](https://github.com/naptha/tesseract.js-core/blob/acffef2b66eb44a31df297e11d905f4b39001068/build.sh)
  builds nine native submodules; all nine pinned commits and the actual
  license files are in `native-sources.tsv`. The table includes the
  Independent JPEG Group's README (containing its legal terms), the zlib README
  (containing its copyright/license), libwebp's patent grant, and libtiff's
  COPYRIGHT file.
- The [Docker recipe](https://github.com/naptha/tesseract.js-core/blob/acffef2b66eb44a31df297e11d905f4b39001068/build-with-docker.sh)
  specifies Emscripten 4.0.15. Included conservatively: the official Emscripten
  license and its exact-version musl, libc++, libc++abi and compiler-rt
  notices, from the official Emscripten repository at tag `4.0.15`.
- SHA256 fingerprints of downloaded native notices are in `native-sha256.txt`.
  Language-model notices and upstream Tesseract.js package licenses are supplied
  separately in the distribution.

## Remaining verification for external distribution

Upstream [issue #44](https://github.com/naptha/tesseract.js-core/issues/44)
documents the native license inventory and explicitly raises the missing
release-specific effective link-map/runtime notice inventory. The exact
native source submodules and several runtime notices have been recovered
here. This is a conservative notice set, not a proof of exhaustive per-binary
linked contents. Before external public distribution, review additional
toolchain runtime components if applicable and any notices then supplied by
upstream, and reproduce/check the output assets' bundled third-party notices.
