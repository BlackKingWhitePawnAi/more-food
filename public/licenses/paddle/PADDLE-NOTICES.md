# Experimental PaddleOCR browser distribution — notices and provenance

This is a separate experimental OCR engine, not a claim of accuracy on every label.
More Food's own adapter and verifier are MIT; upstream SDK, libraries, models and
runtime retain their respective terms. No third-party service receives photos or
recognized text. Only verified, immutable model and runtime resources are loaded
from the application's static origin. The notices below are provided even where
a native library may be optional or its exact inclusion could not be determined.

## SDK and actual bundled JavaScript

- `@paddleocr/paddleocr-js@0.4.2`, Apache-2.0, PaddlePaddle Authors.
  npm tarball integrity:
  `sha512-vpwSaFVKcpTaRaNXIXL7R76lyvGjqQ8K17d7L/gsugQZYkNfwMR+yesAkLwzZtXmQVdMhVGtQmqBAQNkjvQ3EQ==`.
  Publish revision from npm metadata:
  [e5046169b225bcdfbe25d45b4e809ff0f1a69c2c](https://github.com/PaddlePaddle/PaddleOCR/tree/e5046169b225bcdfbe25d45b4e809ff0f1a69c2c/paddleocr-js).
  The npm tarball does not ship its LICENSE/NOTICE; the unmodified project license
  from that revision is `paddle-sdk-LICENSE.txt`. Original package SHA-1:
  `cb1f9185725fc5cbbe405d7f9c00b37ccba7a21a`.
- Actual worker `dist/assets/worker-entry-C9UNuyOJ.js` 11,341,486 bytes,
  SHA-256 `477db3f009c118823a5f9ebe15f1e96c1c464165715ba28a9884290f61addf52`.
  Its map is inspection evidence, not required at runtime:
  `9a04c3cb01c1558983a9ff03cd5ebc3bd3a81e271b2b394c388e097610a62d33`.
  SDK entrypoint `dist/index.mjs` original SHA-256
  `8610d82fdc539e48fa0147763be4b676c699d646a8db75fbceb627d9d37deb94`.
  [SDK source lockfile](https://github.com/PaddlePaddle/PaddleOCR/blob/e5046169b225bcdfbe25d45b4e809ff0f1a69c2c/paddleocr-js/package-lock.json)
  SHA-256 `3864e3d79372604e572b9d91d038dd98600f709717ea0a04b8829ea32e204a00`
  identifies the same four versions below. A separate public
  [upstream discussion #18471](https://github.com/PaddlePaddle/PaddleOCR/discussions/18471)
  raises the missing notices and build provenance issue; it has no maintainer
  response as of this review and is not a definitive license or build record.

| Embedded source from worker map | Actual version | SHA-256 of embedded sourceContent | Evidence |
| --- | --- | --- | --- |
| `clipper-lib/clipper.js` | 6.4.2, JS implementation 6.4.2.2 | `a650c6946682edc1a64016f6553eeb5c32ce45eb7ca0ad5d8221961af011d97c` | byte-identical installed npm artifact |
| `@techstark/opencv-js/dist/opencv.js` | 4.10.0-release.1 | `19b46167b59efbef9cc3836264b0b657110833e4b1df84282004b8b3141c048d` | byte-identical npm artifact; package README cites official OpenCV 4.10.0 build |
| `onnxruntime-web/dist/ort.bundle.min.mjs` | 1.24.3 | `647b039fd94e4fd5fc686ec30f637fdf99e164a512a98a84905e12bb54511d86` | byte-identical npm artifact |
| `js-yaml/dist/js-yaml.mjs` | **4.1.1** (embedded banner + publish lock) | `efbc45850bf15f0c8ee3434983f512be656002d7507dc292c7ade4449b5d57fa` | bundled copy, not the newer separately resolved npm dependency |

Clipper's Angus Johnson/Timo and Tom Wu JSBN headers were stripped from the
bundled worker. Their complete original source header is reproduced unmodified
in `clipper-source-notice.txt`; the full Boost Software License 1.0 is
`clipper-Boost-Software-License.txt`. The original JSBN author URL in that
header was unavailable (HTTP 503 via HTTPS). The Tom Wu copyright/permission
and disclaimer are reproduced from the [pinned redistributor's JSBN 1.1.0 source
license](https://github.com/andyperlitch/jsbn/blob/038459dc74668bfb43b45d78b33ffc9c8e7bf34a/LICENSE),
rather than labeling this author-specific text as a guessed generic BSD text.
js-yaml's original MIT text is `js-yaml-LICENSE.txt` from the 4.1.1 tag.

The SDK's bundled parser is still js-yaml 4.1.1 even if npm resolves a newer
package separately. Upstream denial-of-service advisories include
[GHSA-h67p-54hq-rp68](https://github.com/nodeca/js-yaml/security/advisories/GHSA-h67p-54hq-rp68),
[GHSA-pm4m-ph32-ghv5](https://github.com/nodeca/js-yaml/security/advisories/GHSA-pm4m-ph32-ghv5),
[GHSA-2883-xcg3-v3hh](https://github.com/advisories/GHSA-2883-xcg3-v3hh) and
[GHSA-52cp-r559-cp3m](https://github.com/advisories/GHSA-52cp-r559-cp3m).
A lockfile audit does not audit embedded worker copies. Mitigation in this
experimental integration: no user YAML, arbitrary model URL or arbitrary
configuration is passed to the parser; only the two exact allowlisted,
length- and SHA-256-verified archives below are parsed. Worker cancellation
and deadline bound the operation. This is an exposure mitigation, not absence
of vulnerable code; rebuild/update upstream SDK before relaxing those boundaries.

## ONNX Runtime Web

Actual embedded JS version 1.24.3 is paired with the same npm runtime, not a
newer compatible-range guess. The exact delivered ORT assets are recorded in
the application manifest: `ort-wasm-simd-threaded.jsep.mjs` (46,595 bytes),
and `ort-wasm-simd-threaded.jsep.wasm` (25,014,754 bytes). The
[official v1.24.3 MIT license](https://github.com/microsoft/onnxruntime/blob/v1.24.3/LICENSE)
and **complete** [official v1.24.3 ThirdPartyNotices](https://github.com/microsoft/onnxruntime/blob/v1.24.3/ThirdPartyNotices.txt)
are shipped as `onnxruntime-LICENSE.txt` and `onnxruntime-ThirdPartyNotices.txt`.
The aggregate is the upstream release notice, not a claim every component in
it is linked into this WASM. The exact binary-native link map is not published
with this npm artifact.

For any Eigen MPL-covered source applicable to this binary, recipients can
obtain the exact release-manifest source archive directly from
[Eigen revision 1d8b82b0740839c0de7f1242a3585e3390ff5f33](https://github.com/eigen-mirror/eigen/archive/1d8b82b0740839c0de7f1242a3585e3390ff5f33/eigen-1d8b82b0740839c0de7f1242a3585e3390ff5f33.zip).
The corresponding SHA-1 is `05b19b49e6fbb91246be711d801160528c135e34`.
The original [ORT v1.24.3 dependency manifest](https://github.com/microsoft/onnxruntime/blob/v1.24.3/cmake/deps.txt)
is shipped as `onnxruntime-deps.txt` and includes the other pinned source
dependencies. This source-availability notice is provided conservatively; no
claim is made that Eigen's covered code is necessarily present in this binary.

## OpenCV.js and native code

The exact source-map copy of OpenCV.js 4.10.0 is single-file Emscripten code and
embedded WASM. Its own `cv.getBuildInformation()` output is retained unchanged
as `opencv-build-information.txt`: build timestamp 2024-06-02T21:45:35Z,
Emscripten target, C/C++ compiler version 10.0.0, static build, third-party
dependencies zlib and libprotobuf. It reports zlib 1.3.1, protobuf 3.19.1,
builtin FlatBuffers 23.5.9 and a JPEG 2000 OpenJPEG 2.5.0 build. The imgcodecs
module is disabled. Thus build-feature information is not proof that every
listed codec is linked. OpenCV upstream source
[4.10.0](https://github.com/opencv/opencv/tree/4.10.0), the TechStark package's
own Apache text, and the exact vendored source license files for zlib,
protobuf, FlatBuffers and OpenJPEG are supplied. SoftFloat 3c/fdlibm source
copyright and permission notices from OpenCV core are retained; the QR
library quirc notice is included as a precaution, not a verified link.
The exact emsdk revision, precise native compilation flags beyond the
reported build information, transitive object-level link map and any native
source patches are not available from the npm artifact. Supplemental
Emscripten 1.39.20 (release-era licensing evidence), musl copyright, and
LLVM 10.0.0 libc++, libc++abi, compiler-rt notices are supplied conservatively;
this does **not** identify these exact source revisions as the binary build.
ORT's official aggregate remains the authority for its release notices.
Before a broader distribution or upstream version change obtain/review a
complete native build/link inventory rather than assuming this evidence exhaustive.

## Models (Apache-2.0)

PaddlePaddle Authors' official PP-OCRv5 mobile detection model and Cyrillic
mobile recognition model declare Apache-2.0 in their original archive
README/model cards; the two original declarations are included without
modification. The full Apache license is provided in `paddle-sdk-LICENSE.txt`.
Pinned sources:

- [PP-OCRv5_mobile_det_onnx e6f4fa85f00e168c862bc462aebca69eef9b3d3d](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx/tree/e6f4fa85f00e168c862bc462aebca69eef9b3d3d);
  [official archive](https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/PP-OCRv5_mobile_det_onnx_infer.tar)
  SHA-256 `781056046c9ed77a15c94681605db6a0f62317c2e9cce6931c71da2478d4bc30`.
- [cyrillic_PP-OCRv5_mobile_rec_onnx 2cef88145434beb8afa9dd82d77d799eb1ad7b29](https://huggingface.co/PaddlePaddle/cyrillic_PP-OCRv5_mobile_rec_onnx/tree/2cef88145434beb8afa9dd82d77d799eb1ad7b29);
  [official archive](https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/cyrillic_PP-OCRv5_mobile_rec_onnx_infer.tar)
  SHA-256 `3f5657de92e90edeb63483424aadcf19caee571b45d35af75a163a2ca576a260`.

More Food repackages these archives deterministically (only the verified
`inference.onnx` and `inference.yml` are retained; original model data and
configuration bytes unchanged; original repository metadata/cache removed,
tar order/metadata normalized). No model training or weights modification
is performed. Derived `det.tar` SHA-256
`a42ca8ed8491af29ba7828d05c0415c365e92e64173370754d79fdf88c7f883f`;
`rec.tar` SHA-256
`13616ee81ed3de0ebcf169283b9a812bee2a1f1300159276d41a48f2f0e7576d`.
Original/derived sizes, member hashes, source URLs and exact runtime hashes
are pinned in the build manifest. No third-party runtime CDN is required.

See `notice-manifest.json` for exact file SHA-256 and source locations.
