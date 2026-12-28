# Experimental Food Vision model

Unmodified ONNX model by Hugging Face user **AlexKoff88**, repository
[AlexKoff88/mobilenet_v2_food101](https://huggingface.co/AlexKoff88/mobilenet_v2_food101).
The author declares Apache-2.0 in the [model card](https://huggingface.co/AlexKoff88/mobilenet_v2_food101/blob/821cd0efcdc70411e110e5a1ece4eec9340ae627/README.md).
Redistributed for the explicitly requested device evaluation only.

- [Exact file revision](https://huggingface.co/AlexKoff88/mobilenet_v2_food101/blob/7d05d3878ee7f2aad7ad159018a8e5fdb4953d41/mobilenet_v2_food101.onnx)
- File: model.onnx (original mobilenet_v2_food101.onnx, bytes unchanged)
- Size 9,835,830 bytes; SHA-256 af237923fd4636f5c6156059e372871a2b63e4a851f377f1b92ae8c71d018890
- [Food-101 dataset statement](https://huggingface.co/datasets/ethz/food101/blob/1ac27ab4707a642b84c229d077056d0f25a62fa7/README.md):
  rights in original photographs are separate and not cleared for this distribution.
  None of the training photographs or dataset files are redistributed. Underlying
  training-data and backbone provenance review for a commercial release remains
  incomplete. This experiment is not a production or commercial qualification.
- No claim of accuracy for home meals, ingredients, allergens or nutrition.
- Local standalone runtime ONNX Runtime Web 1.24.3, existing
  [license](onnxruntime-LICENSE.txt) and
  [third-party notices](onnxruntime-ThirdPartyNotices.txt).


## ORT standalone, exact runtime 1.24.3

The distributed JS/MJS and non-JSEP baseline WASM are exact files from
the pinned npm package onnxruntime-web 1.24.3 (see SHA-256 manifest).
No Paddle SDK or OpenCV dependency is included in this release candidate.
The [official v1.24.3 MIT license](https://github.com/microsoft/onnxruntime/blob/v1.24.3/LICENSE)
and complete [ThirdPartyNotices](https://github.com/microsoft/onnxruntime/blob/v1.24.3/ThirdPartyNotices.txt)
are copied unchanged. The upstream aggregate notice is not a claim that every
component is linked into this artifact; the exact native link map is unavailable.
For any Eigen MPL-covered component, the exact release-manifest source is
available at [Eigen revision 1d8b82b0740839c0de7f1242a3585e3390ff5f33](https://github.com/eigen-mirror/eigen/archive/1d8b82b0740839c0de7f1242a3585e3390ff5f33/eigen-1d8b82b0740839c0de7f1242a3585e3390ff5f33.zip),
SHA-1 05b19b49e6fbb91246be711d801160528c135e34. The original
[ORT dependency source manifest](https://github.com/microsoft/onnxruntime/blob/v1.24.3/cmake/deps.txt)
is included as onnxruntime-deps.txt for source availability. Supplemental
Emscripten, musl and LLVM compiler runtime notices are supplied conservatively
from previously reviewed build-era sources (not claims about the exact ORT
compiler revision). See notice-manifest.json for exact source links and hashes.
Before broader commercial release obtain/review the native link inventory.

The npm source map `ort.wasm.min.mjs.map` (SHA-256
a6d6f49db40ffea4a9fe037fd994ae228049484d2ef5930ecb23047514313baf)
lists only 34 ORT common and native-WASM JavaScript/TypeScript source files;
there are no separate third-party JavaScript modules embedded per that
inventory. The map itself is not distributed in this app. The exact npm lock
still pins the runtime's package dependency closure.
