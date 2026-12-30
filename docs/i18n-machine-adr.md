# ADR (draft): verified on-device dictionary translation

Status: research and transport/cache prototype only. No machine-translated locale is enabled. No model weights or new dependencies are distributed by this PR checkpoint. English and Russian must not use a machine model.

## Candidates and constraints

The earlier independent repository investigation (2026-12-30) identified the following candidates. These are candidate measurements/metadata, not measured mobile inference results. Recheck exact revisions, license files, conversion provenance, tokenizer assets and bytes before choosing one.

| Candidate | Preliminary evidence | Decision |
|---|---|---|
| Browser-managed Chrome Translator API | [Chrome documentation](https://developer.chrome.com/docs/ai/translator-api); availability differs by platform and language pair, requires browser-managed model downloads, not a pinned distributable app asset | Cannot be the baseline backend for an offline cross-browser PWA. Consider only optional device capability after explicit experiment; not a fallback to a remote text service. |
| Mozilla/Bergamot | [Mozilla translations](https://github.com/mozilla/translations), [Bergamot](https://github.com/browsermt/bergamot-translator). Previously identified compact model candidates roughly 17.1 MB EN→EL and 31.6 MB EN→DE/ES/FR/UK plus vocabulary/lexical data/runtime | Promising size; verify each weight and tokenizer license rather than assuming all files inherit MPL-2.0. Measure worker WASM memory and performance, packaging and Safari compatibility before enabling any language. |
| Marian / OPUS-MT | [Helsinki-NLP](https://huggingface.co/Helsinki-NLP), [Xenova](https://huggingface.co/Xenova). Earlier EN→DE q8 candidate at revision `1ca130c44c4c5441ef16d48aae521a424ab644f7` ~112 MB per pair and existing ONNX Web runtime ~12.36 MB | Investigate exact upstream CC BY 4.0 terms/attribution and converter license. Existing ONNX runtime might reduce duplicate runtime but per-pair size and memory are substantial. |
| NLLB | [Meta NLLB model card](https://huggingface.co/facebook/nllb-200-distilled-600M); noncommercial model terms unsuitable for general distribution | Exclude from default distributable candidates. |

Existing distribution prior to i18n was approximately 284.7 MB. GitHub Pages limits and the ordinary repository per-file limit must be checked for each lazy candidate ([Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits), [large files](https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github)). Never hide model costs behind the main PWA install. Pin and hash resources, document provenance, provide visible byte estimates and reject invalid downloads.

## Staged implementation

- `src/i18n/machine/protection.ts`: deterministic transport markers for source parameters, technical tokens, URLs, inline tags and quantities; unknown, missing, duplicated markers and unsafe new tokens reject. Plain text output only.
- `prepare.ts`: injected local engine contract, canonical EN dictionary only, verified pack descriptor, no EN/RU inference, progress callback, cancellation guards; versioned/hash invalidation and cache validation. This prototype deliberately leaves plural messages to English fallback until target grammar has an explicit validated contract. It is **not** complete support for any target.
- `cache.ts`: independent IndexedDB database, no domain tables or backup changes, bounded by count/encoded bytes, lazy initialization only by future caller, per-language and all-cache clear.
- Unit tests use a synthetic echo engine and fake IndexedDB. They do not prove translation quality, real ML performance, offline model loading or worker compatibility.

## Experiment gate before implementation of a concrete backend

1. Choose one candidate pair. Record exact model/tokenizer/runtime artifact URLs, SHA-256, compressed and uncompressed bytes, architecture/quantization, applicable redistribution license text and notices.
2. Run from same-origin worker in actual Chromium desktop and Android Chrome / iOS Safari where available. Separate warm and cold setup, peak memory, elapsed inference time, cache hits, abort/network failure handling, offline after preparation. Do not claim physical device measurements from desktop device emulation.
3. Evaluate a fixed synthetic sample across navigation, product measurements, nutrition, stock, expiry, planner, legal labels, domain errors and protected parameters. Fluent reviewers judge semantic equivalence; require explicit target-specific forms for plural and unit expressions. Check technical tokens exactly and document any unacceptable translations.
4. Select only verified languages in a registry, lazily load assets with integrity checks, cancellable progress/retry and bounded resources; do not send source strings or private content to network services. A failed pack uses English without affecting records, forms or built-ins. Do not translate consent or legal text without unambiguous canonical-version indicator.
5. Integrate only after complete EN/RU migration; the app currently stays in RU with an explicit preview flag for development. Complete PWA/browser/backup/offline and accessibility gates independently before merging.
