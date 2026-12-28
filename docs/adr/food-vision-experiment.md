# Food Vision experimental device evaluation (#57)

Opt-in **Еда (эксперимент)** in header Smart Scanner. On entry, the pinned
repository ONNX model is fetched from the app origin with progress and
cancellation; it is an optional PWA resource, not a blocking shell resource.
No manual download/import is required. The large verified ORT runtime is
also optional. A warmed service worker cache can work offline. The exact
experimental model is declared Apache-2.0 by its author; see the distributed
[notice](../../public/licenses/food-vision/NOTICE.md). Production/commercial
provenance and actual device/holdout gates remain open.

The current experiment accepts a photo or an explicitly captured frame of
the same live scanner stream. It does not run a continuous food loop.
Before inference that complete frame is checked for supported and
invalid/unsupported detected codes; codes take precedence. The worker
never receives a DB handle and cannot fetch images/catalogue or reach
a CDN. Model, worker, runtime JS and WASM are SHA-256 verified, and close,
cancel, visibility changes and camera changes terminate work or discard
late results. No model/vision runtime request is required on normal
installation or barcode scanning.

The model produces only ranked Food-101 class suggestions. This dataset
does not cover every dish: class scores are not calibrated probabilities.
There is always a manual local catalogue search; selecting a product opens
the existing scan result with separate confirmed buy/eat actions.
Recipe, ingredient and existing prepared batch matches are informational
only in this experiment pending domain review of atomic actions.
No weight, quantity, calories, ingredient composition or allergens are
inferred from a photo, and no inventory, diary or recipe record is written
by the experiment.

Input: RGB, shortest-edge 256, centre crop 224 (browser interpolation),
float32 NCHW normalization with ImageNet mean/std; output shape [1,101],
alphabetically sorted torchvision Food-101 targets. See the pinned author
model revisions in NOTICE and the versioned manifest for hashes.

## Следующий эксперимент: автоматическое объединение (2026-12-28)

По запросу пользователя режимы «Продукты» и «Блюда» объединяются в едином smart scanner. Полностью проверенный кодовым декодером кадр без кодов можно передавать в обе модели с их собственным препроцессингом. Ранжирование внутри модели, нормализация общих классов, union с указанием источника. Оценки разных моделей не калиброваны совместно, поэтому не объединяются арифметически. Допустим частичный результат при недоступной модели; ошибку не считать неизвестной едой. Одна задача в полёте, ограниченная частота, без задержки обработки кодов, отмена при смене камеры/размонтировании/скрытии или кодовом результате. Необходимое решение пользователя — нажать предложение и выбрать вариант/товар, без автоматического изменения данных. Локальные модели остаются в репозитории и загружаются автоматически при фактическом использовании, без сторонней передачи фото. Проверка физической производительности и юридическая provenance остаются открытыми.
