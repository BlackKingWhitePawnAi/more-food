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
  [license](../paddle/onnxruntime-LICENSE.txt) and
  [third-party notices](../paddle/onnxruntime-ThirdPartyNotices.txt).

## Experimental product detector (COCO)

Unmodified quantized SSD-MobileNetV1-12 model from the official
[ONNX Model Zoo](https://huggingface.co/onnxmodelzoo/ssd_mobilenet_v1_12-int8).
The pinned model card metadata declares Apache-2.0; the upstream
[SSD-MobileNetV1 README](https://github.com/onnx/models/blob/main/validated/vision/object_detection_segmentation/ssd-mobilenetv1/README.md)
states MIT. Preserve both notices; the discrepancy and underlying COCO
image rights are not cleared for commercial qualification. No dataset
photographs or annotations are redistributed. User-authorized experimental
device evaluation only, not universal raw-food recognition.

- [Unmodified ONNX, pinned revision](https://huggingface.co/onnxmodelzoo/ssd_mobilenet_v1_12-int8/blob/929618539097dbeb779c13aed75dfe346d016d48/ssd_mobilenet_v1_12-int8.onnx)
- File products.onnx; size 9,540,809 bytes; SHA256
  2b79e6a7fb1ec6a33f332b9b10d82d9de4b7b49dcd26b5946921bb356895c954.
- Upstream contributors Shirley Su, mengniwang95, yuwenzho, airMeng, hshen14;
  conversion via TensorFlow/tf2onnx, quantization via Intel Neural Compressor.
- COCO category mapping checked against the official TensorFlow
  [COCO label map](https://github.com/tensorflow/models/blob/master/research/object_detection/data/mscoco_label_map.pbtxt),
  SHA-256 bac43afbd919df8cb70a357227f3dbc77e12283cac8494254ed99ec7d5371316.
  Only numeric category IDs 52–61 are used (banana through cake).
- RGB uint8 NHWC, full-frame 300×300 resize, detected boxes/classes/scores,
  experimental threshold 0.65 and overlapping-box suppression. Other foods
  and non-food are unknown; scores are not calibrated probabilities.
- User's private apple photo was evaluated locally and not redistributed.
  On that one image the detector returned apple, unlike the prior Food-101
  output. This is not a benchmark or general accuracy claim.

The upstream MIT permission text (where applicable): Permission is hereby
granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software
without restriction, including without limitation the rights to use, copy,
modify, merge, publish, distribute, sublicense, and/or sell copies of the
Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions: The above copyright notice and this
permission notice shall be included in all copies or substantial portions
of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY
KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
USE OR OTHER DEALINGS IN THE SOFTWARE.
