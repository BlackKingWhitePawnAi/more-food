# Barcode reader and writer binary notices

More Food uses the lazy-loaded reader and writer entry points of zxing-wasm 3.1.9 (MIT) at https://github.com/Sec-ant/zxing-wasm/tree/v3.1.9, wrapper commit 2c002980a06a7159f30965837ad8fe91ce060101. The package exports ZXing-C++ submodule commit 16f1d281f280700abb73ea14b16f6af197a98a09 and SHA-256 for zxing_reader.wasm 98354cd653ca45dd875673c34ab4b0e995672f3eda758d6ab79a1ed8b77811f1, verified against the installed package. The writer SHA-256 is 360244f0ae18bbdb285f89f76e93ae4cc9c1983c1accec73e2b2bbea59a4486c, verified against the installed package. Both binaries and their matching JS are served locally from the Vite build; no CDN fetch.

The upstream reader CMake configuration links ZXing-C++ and stb_image and disables writers; the separate writer build enables the upstream zint backend. Relevant exact upstream license texts are included here:
- MIT wrapper (`wrapper-MIT.txt`) from npm package.
- ZXing-C++ and its C++ wrapper Apache-2.0; see https://github.com/zxing-cpp/zxing-cpp/tree/16f1d281f280700abb73ea14b16f6af197a98a09 and wrapper tag `src/cpp/LICENSE`.
- libzueci embedded within ZXing-C++ (BSD-3-Clause; gitlost) and its UTF-8 decoder attribution.
- stb_image source revision 9f755b6 specified in ZXing-C++ `zxing.cmake`: https://github.com/nothings/stb/tree/9f755b6.
- Emscripten 7.0.4 (upstream wrapper build configuration default) and its musl / libc++ / libc++abi / compiler-rt runtime notices: https://github.com/emscripten-core/emscripten/tree/7.0.4.
- zint backend copyright/license scope and BSD-3-Clause notice for upstream writer components (the QR writer runtime uses the backend): https://github.com/zint/zint/tree/55541e139e62b9209b71cd9b0ba9010cec28b1d9.

Vite copies this directory into the static build alongside the automatically generated THIRD_PARTY_LICENSES.md. Keep it with any distribution.
