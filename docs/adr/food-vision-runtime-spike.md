# #57 Food Vision — isolated WASM runtime spike

**Result: PASS only for the synthetic runtime path. Food-model P0 remains BLOCKED.** The [P0 architecture](food-vision-p0.md) and independent model/license decision are separate. No trained model, image, dataset, proprietary weights, dependency changes, production bundle or phone measurement.

## Exact executable experiment

- Source: `scripts/spikes/food-vision/`, original graph emitted from a minimal protobuf wire encoder (no ONNX generator dependency). ONNX IR8/opset13, Conv (8×3×3×3 deterministic constant parameters), ReLU, GlobalAveragePool. Input 1×3×224×224 all 0.5, output 1×8×1×1; analytic outputs 0.2109375 × (1…8), exact dimensions and tolerance 1e−5 checked on every one of 35 calls per profile.
- Graph size: 1,060 bytes, SHA-256 `8e8d81956c006779fe97aaf61034a2a6ea6a6b31c51a4c0e0be7858cd62d3b2a`; **not a food classifier**, no training or classification labels.
- Direct official installed `onnxruntime-web@1.24.3`, WASM baseline, explicit numThreads=1, proxy=false, no WebGPU/COOP/COEP. Exact JS/MJS/WASM byte hashes in worker and runner; 49,997 + 24,274 + 12,361,745 = 12,436,016 bytes of runtime (uncompressed). JS/MJS imported from verified immutable Blob bytes; WASM fetched with size/SHA check; XHR fallback disabled before SDK import. One worker, one in-flight request, no queue, tensors disposed and session released. Termination aborts pending request.
- Local ephemeral HTTP server serves exact allowlist on loopback only, no SW control, all other browser context network routes denied and checked. No cache warmup for runtime download; local server reads verified bytes once. Cold time includes worker init, local runtime fetch, SHA, import, session create (not real WAN).
- Actual browser: Chromium 158.0.8127.0, desktop Chrome and Pixel 7 browser emulation on the **same server CPU**, sequential, one worker. Browser emulation is not an Android phone. No Safari/iOS device, NPU, thermal/energy or physical camera claim.

## Results (actual recorded sample)

| Profile | Worker cold init | UI wall init | Warm inference p50 | Warm inference p95 | Measured calls |
|---|---:|---:|---:|---:|---:|
| Desktop Chromium | 577.9 ms | 612 ms | 1.3 ms | 2.5 ms | 30 |
| Mobile viewport/device emulation | 678.1 ms | 709 ms | 1.3 ms | 2.0 ms | 30 |

Five initial inference calls excluded from warm latency, then 30 measured sequentially. Measured interval is only `session.run` for original graph (not capture, preprocessing, catalogue search or UI). Main-page `performance.memory.usedJSHeapSize` reported 10,000,000 bytes in both runs; this is coarse **not worker/WASM peak memory**. Raw recorded data, requests and individual timings in [observed-report.json](../../scripts/spikes/food-vision/observed-report.json).

Both profiles:
- expected outputs/shape all correct, one in-flight guarded;
- corrupted WASM denied even without SW, two attempted requests each of type fetch, no XHR and no output;
- delayed verified runtime request canceled, worker terminated, no residual worker;
- zero external requests. No user image/embedding or DB operation exists in harness.

No real-food model opset/quantization/external-data compatibility, sustained video FPS/temperature, browser memory bound, unknown class, top-1/top-3, or physical-device p95 is established. These toy graph results **must not** be used as performance/accuracy claims for #57 or to choose a food model. The actual model/license gate, holdout, true Android/iOS comparison, and approved actual-only nutrition/stock operations remain required.

## Reproduce with existing pinned installed files

From the repository, only after exact package-lock install is available:

```sh
MORE_FOOD_SPIKE_NODE_MODULES=node_modules node scripts/spikes/food-vision/run.mjs
```

Optional `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` selects a locally available test Chromium; otherwise existing Playwright browser distribution. Optional `MORE_FOOD_SPIKE_REPORT` writes JSON to a chosen file. Script deliberately fails if actual ORT packaged hashes/version differ; never downloads assets. Runtime served only from node_modules in this temporary research process; no copy into public/dist, no production JS or generated model committed.
