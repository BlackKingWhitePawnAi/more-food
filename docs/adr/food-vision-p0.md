# #57 Food Vision — P0: проектирование и критерии допуска

**Статус:** исследование, не реализация. Основа исходников: `e986bf9` (будущая v8). [Issue #57](https://github.com/BlackKingWhitePawnAi/more-food/issues/57). Не добавляем модель, зависимости, миграцию, сетевой API или кнопку распознавания до допуска P0. Ни качество, ни мобильная производительность пока не измерены.

## Фактическая архитектура

- Единственная камера: `features/scanner/ScannerDialog.tsx`, header-режим `features/smart-scanner/SmartScannerFlow.tsx`. SKU-сканеры внутри форм остаются строго товарными. Камера уже имеет один MediaStream, generation/accepted guard, закрытие worker/track при выключении/скрытии и смене объектива, безопасное чтение фото, отдельные ручные fallback для header.
- `infrastructure/scanner/live-frames.ts`: последовательный code loop, приоритет рамки с периодическим полным кадром, rVFC metadata + timer fallback для raw decode, guard поздних callbacks. `live-decoder.ts` переносит владение RGBA ArrayBuffer в ZXing worker, один pending request; нельзя читать его после transfer. `decoder.ts` локальный ZXing-WASM, raw first и ограниченный linear rescue. Улучшенный EAN требует повторения на другом представленном кадре; QR/GS1/фискальный/MoreFood не заменяются.
- `classification.ts`: текущий `ScannerResult` строго product/receipt/share, `ScannerDetection` results/unsupported/enhanced. `acceptScan` и шэринг ожидают этот союз. Не помещать food в него как «ещё один код» — это предположение и другой этап подтверждения.
- OCR пользовательский, отдельный путь Tesseract (по умолчанию) или явно выбранный PaddleOCR, не live OCR. Поддержка кириллицы, фото/кадры локальны.
- Dexie один: ingredients/products/recipes/recipeItems, cookedBatches/mealPlans, stockLots/stockOperations, venues/menuImports, receipt/sharing и cookingSeries. Статический набор UniTools — отдельные шаблоны для просмотра/явного переноса, не DB-рецепты и не достоверные нутриенты готового блюда.

## Предлагаемый минимальный интерфейс (только контракт)

```ts
type FrameKey = { generation: number; sequence: number; mediaTime?: number }
type VisionSource = 'photo' | 'video'
type LabelCandidate = { labelId: string; label: string; modelScore: number }
type FoodMatch = {
  labelId: string; label: string; modelScore: number; matchScore?: number
  entity:
    | { kind: 'ingredient'; ingredientId: string }
    | { kind: 'product'; productId: string; ingredientId: string; lotId?: string }
    | { kind: 'recipe'; recipeId: string }
    | { kind: 'prepared'; preparedBatchId: string; recipeId: string }
    | { kind: 'starter'; templateId: string }
  basis: 'exact-alias' | 'reviewed-class-map' | 'manual'
}
type FoodVisionResult = {
  type: 'food'; source: VisionSource; modelId: string; modelVersion: string
  frame: FrameKey; status: 'candidates' | 'ambiguous' | 'unknown'
  candidates: readonly LabelCandidate[]
  matches: readonly FoodMatch[]
  // MVP classification: geometry absent, never fabricated.
  geometry?: { kind: 'box'; x: number; y: number; width: number; height: number }
}
type SmartObservation =
  | { type: 'code'; result: ScannerDetection }
  | FoodVisionResult
// Recognition worker: pixels in / visual label scores out only, DTO not DB.
interface FoodVisionRecognizer {
  infer(input: ImageBitmap | ImageData, key: FrameKey): Promise<readonly LabelCandidate[]>
  close(): Promise<void> | void
}
```

DTO parse strict: finite scores (scale defined in versioned manifest), bounded list/label lengths, unique class IDs, finite geometry if a later detector really produces it in normalized image coordinates, every entity reference validated with current DB on selection. Softmax/similarity are ranking scores, not probability. Unknown is a separately displayed state, not label fallback. Manual selection is explicit, not evidence of a model hit. Worker never owns a DB handle and emits no quantity, product brand, GTIN, ingredients, allergen assertion or nutrition.

## Одна камера, арбитраж и ограниченное время работы

1. Порядок P0: сначала opt-in «Еда» и фото/явный снимок в существующем header ScannerDialog; те же контролы медиапотока и фото. Без пригодной модели остаётся обычный кодовый сканер и ручной выбор, не имитируем распознавание. P0-видео — только после измерений фото. Не включать модель при открытии приложения или при использовании вложенных barcode-сканеров.
2. Единственный захватчик кадров, монотонная generation/sequence. Первым отправляет кодовый ROI/полный кадр в уже существующий ZXing worker. Для Food Vision по отдельной квоте копирует/создаёт маленький пропорциональный полный кадр (не переданный/отсоединённый RGBA). Ориентацию фото с EXIF проверять; letterbox/crop, цвет, размер, layout/dtype и mean/std исключительно из model card. Не растягивать тарелку без предусмотренного моделью преобразования.
3. Один отдельный ленивый ML worker, один pending; никаких очередей. Пока code worker busy — не добавлять ML; после сырого результата без кода и достаточно устойчивого изображения можно послать ML без await в code-loop. Следующий код не ждёт ML. Изменение камеры/accept/minimize/visibility/close прекращает inference, инвалидирует обе generation; pending ML игнорируется и worker освобождается. Останавливать ML при OCR, не держать параллельные тяжёлые сессии. Stop/close обязаны быть мгновенными; ImageBitmap.close/transfer, Tensor.dispose, Session.release и worker.terminate; отмена загрузки, тайм-аут. Не возобновлять камеру после resume без действия. Никакого автоматического сохранения/съёмки.
4. Code prior: валидный EAN/UPC, GS1, fiscal QR, namespace MF/share или несколько кодов — блокируют ML и продолжают текущий review. `unsupported` блокирует food proposal. Сейчас classify игнорирует isValid=false, а ZXing может не возвращать совсем неразобранный QR. Для auto нужен отдельный **code evidence** (наличие invalid/unsupported decoder symbol, проверка опции returnErrors на точном ZXing); не считать `results=[]` гарантией отсутствия QR. При неоднозначном/плохом QR просить пользователя выбрать режим; не интерпретировать QR как еду. Пока нет надёжной проверки, только явный режим Food после review отсутствия распознанного кода. Ни один результат еды не принимается автоматически.
5. Предварительный rate limit: код 5–10 попыток/с по существующей адаптации, ML не чаще 2–3/с, один in-flight; измерить реальные p95 и кодовую задержку при CPU-конкуренции, снижать частоту до остановки ML если кодовый цикл деградирует. Preview ориентир 30 FPS — не гарантия. При слабом устройстве — фото/снимок. Стабилизация видео: одинаковый labelId/top-k agreement по нескольким различным rVFC кадрам, ограниченное окно (предварительно 3 из 5 в ~2 с, выбирается на validation); timer без metadata не доказывает новую картинку. При изменении/unknown сброс, просроченный результат не показывать. Даже стабильный кандидат требует явного выбора.
6. Авто: модель warm только после opt-in первого загрузочного действия. Ошибка, отсутствие памяти/worker/модели или отключённая сеть не блокируют QR и ручной путь; при ошибке ML не выдавать guessed result. Никакого синхронного тяжёлого inference на UI.

## Runtime и ресурсы: решение ещё не допущено

В lock будущей v8 уже есть прямой `onnxruntime-web@1.24.3` для экспериментального Paddle. В установленном exact npm пакете проверены официальные entrypoints `onnxruntime-web/wasm`, `onnxruntime-web/webgpu`. Отдельная WASM baseline пара в dist: `ort-wasm-simd-threaded.wasm` 12 361 745 байт и `ort-wasm-simd-threaded.mjs` 24 274 байт (не модель); JSEP-WASM 25 014 754 байт уже существует для Paddle. Paddle SDK worker содержит собственный встроенный ORT JS и не предоставляет совместимую общую InferenceSession — не переиспользовать внутренний API или смешивать различные JS/WASM сборки.

Кандидат минимального runtime — прямой **тот же pinned ORT Web 1.24.3 WASM**, только отдельный worker и модуль при выборе Food Vision. По [официальной документации ORT](https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html) JS/WASM надо согласовать по сборке; на GitHub Pages не предполагаем cross-origin isolation или SharedArrayBuffer: `wasm.numThreads=1`, proxy false, явные локальные URL, их точный контракт проверяется прототипом. WebGPU только после отдельной проверки capability, session init, операторов модели и реального iOS/Android; при ошибке закрывать GPU-сессию и явно переключать на WASM, не загружать два runtime одновременно. NPU не предполагается. [ORT deploy](https://onnxruntime.ai/docs/tutorials/web/deploy.html) описывает развёртывание ресурсов; CDN по умолчанию недопустим.

Ресурсы version/hash/size/immutable revision в manifest: SDK/runtime/MJS/WASM, ONNX (включая external-data при необходимости, без внешних URL), labels, preprocessing, license texts и derived conversion record. Build-time проверка исходных SHA и вывода, lazy same-origin runtime/model paths с BASE_URL, Cache Storage/SW optional (не shell precache), bounded stream/read; cached hash проверяется каждый раз, одна allowlisted reload, fail closed. Проверять реальные executable bytes без controlling SW, не полагаться на URL: verified import/bytes API, deny XHR/Emscripten fallback, запрет внешних fetch. Тот же принцип, что в `verified-paddle-worker.template.js`, но отдельный прямой ORT API, новый независимый security test. Не отправлять кадры, эмбеддинги, текст или каталожные ID. Предварительно показывать полный объём загрузки (runtime + модель), прогресс байтов, cancel, удалить **только Vision** ресурсы, retry. Не удалять OCR/ZXing кэш. Quota/eviction/private mode/airplane/cold start — отдельные сценарии.

**PWA gate:** текущий `scripts/generate-service-worker.mjs` относит к optional известные OCR-ресурсы и WASM; новый динамический импорт сам по себе НЕ исключает ONNX, loader MJS и vision-only JS chunk из core precache. До реализации добавить явную узкую классификацию всех Vision-only runtime/worker/chunk/model/label ресурсов (не общий wildcard с другими функциями), точный scoped manifest/hash, а тест должен показать ноль запросов этих файлов при свежей установке PWA под `/more-food/` и обычном сканировании штрихкода. Проверить явную загрузку, warmed airplane mode, отсутствие/eviction/обновление модели и доступность QR/OCR без Vision. OFF остаётся отдельным явно инициированным поиском распознанного упаковочного кода; не выгружать каталог, фото или эмбеддинги.

### Модели и правовой допуск

Сравнить food-specific классификатор MobileNetV2/V3/EfficientNet-B0 (точные готовые веса и схема классов) с компактным image-text encoder, если правовой и размерный фильтр пройден. Архитектура не означает готовую food-модель. Предварительная независимая проверка не одобряет скачивание Food-101 производных весов с неясными правами датасета (тег Apache на модели не достаточен), MobileCLIP с research-only условиями весов и SigLIP2 с непроверенными правами обучающих данных и тяжёлым inference (опубликованные варианты энкодеров значительно выше целевого <=20 МБ). Никаких весов не скачано. Финальную матрицу лицензий готовит независимый архитектор; до её утверждения нет выбранной модели. Если доступен только корректно лицензированный узкий набор — ограничить поддерживаемые блюда, сохранить unknown/ручной поиск; если нет ни одного кандидата — P0 BLOCKED и никакого Food Vision release.

Требовать immutable code/weights revision, SHA-256, явно допустимые коммерческое использование и распространение (включая производное quantization/ONNX conversion), происхождение и права датасета/классов/предобучения, полный notice inventory и аудит точного runtime, model architecture/opset/operator list, input/output tensors, preprocessing, метрики **собственного** теста. Синтетическая модель без food weights может проверить только технический worker, НЕ точность еды. Текущий результат модели NOT RUN. [Изолированный синтетический runtime spike](food-vision-runtime-spike.md) проверил только техническую локальную WASM и отмену; правовой и food-model gate не пройден. [Отдельная матрица моделей и лицензий](food-vision-models.md). [Food-101](https://huggingface.co/datasets/ethz/food101), [MobileCLIP](https://github.com/apple/ml-mobileclip) — исследовательские ссылки, не разрешение.

## Сопоставление и факт питания

Сначала model label → проверенная bilingual таблица классов/синонимов. Нормализация русских названий как в существующем каталоге (включая е/ё), стабильные ID, точное сопоставление по нормализованным alias/name и явно утверждённым class-map; не выдавать совпадение «по части названия» за факт. Сузить supported classes на validation; русские блюда (борщ, гречка, пельмени, сырники, оливье, окрошка, винегрет, котлеты, драники, блины) тестировать отдельно, не подменять «soup» на борщ. Для text encoder сравнить RU/EN prompt sets только на tuning и зафиксировать. Визуальный score и match score разделены; priority готовая партия/план сегодня/личный рецепт/реально доступный товар/шаблон/ингредиент — только tie/limited context boost, никогда не отменяет визуальный unknown или неподходящую единицу. Top-3 с подписью источника, отдельным ручным поиском по уже существующим SearchSelect. Если несколько партий, выбор конкретной; остатки и expiry/резервы — только текущий read. Нет нового каталога/векторной БД; модельные embeddings не сохраняются в MVP.

Используем текущие операции там, где контракт действительно подходит:
- `planning.recordProductEating({id,productId,date,quantity,unit})` — уже actual-only, идемпотентно, замороженное КБЖУ, без движения запасов. `EatScannedProduct` — существующая reviewed форма; base quantity milli или явно известная доля упаковки, не предполагаем упаковку по изображению.
- `planning.directStock(date)`, `planning.batches()` / meals — реальные доступные записи. `scheduleDirectEating`, `scheduleEating`, затем `markCooked` сегодня — существующая логика, **но два отдельных UI вызова не атомарны**. Нужна отдельная инфраструктурная операция немедленного факта с одним ключом, одной внешней Dexie транзакцией и полной областью таблиц (meals/batches/stock/operations/ingredients/products/cookingSeries), reuse существующего валидатора/markCooked внутри неё, idempotency same input, conflict changed input. Выбранный lot/batch не заменять другим, положительное quantity/servings, дата <=today, expiry и reserved qty проверяются заново. Только явный выбор «из запасов» меняет соответствующий остаток. Выбранная готовая партия использует frozen snapshot, не списывает ингредиенты второй раз.
- `planning.purchase` — только реальный явно выбранный/созданный SKU, подтверждённое количество/date, no auto purchase. Если нет товара, существующая форма создания и никакой записи до явного Save.
- Настоящий ресторанный menu recipe: `scheduleRestaurantEating` с expectedUpdatedAt и actualDate использует существующую venue evidence, без запасов. Нельзя выдавать домашний рецепт за ресторанный.
- **Пробел в домене:** текущий `fromOutsideStock:true` тип/backup требует продукт, один item, без recipeId; для generic ингредиента или домашнего рецепта вне запасов нет корректной операции. Не подставлять фиктивный SKU, cooked batch, venue или planned cooking. Для полного #57 нужен новый отличимый actual-only evidence type (ingredient/recipe), проверка каталога и количества, frozen nutrition, no stock/recipe creation, исключение из планового forecast, отдельные labels analytics, guards удаления, idempotency и строгий совместимый следующий backup codec. Это отдельный review/gate перед UI. До него поддерживать только реально существующие product/menu сценарии и ручной переход в обычный каталог. Browse шаблонов не создаёт рецепты; явный import/review/save, затем отдельная операция, не подменять источник оценкой UniTools.
- Перед любым commit — пользователь выбирает сущность/количество/дату/«из запасов или вне», видит preview КБЖУ/unknown, затем явный submit; ID операции стабилен на retry, DB транзакция rollback на ошибке/двойном клике. Не сохранять фото/embedding автоматически.

## Протокол измерений и P0 gate

Сначала собственный малый spike набор с разрешёнными фото, явным размером, классы и unknown; затем ≥1000 изображений до итогового выпуска. Источник/лицензия/согласие каждого файла, не использовать пользовательские данные без отдельного разрешения, исключить EXIF/GPS; разделить по блюду/источнику/сессии/near-duplicate, не split кадры одной тарелки между tuning/test. Стратифицировать поддерживаемые RU классы, обычные домашние/кафе, lighting/background, несколько ракурсов, empty plate, упаковка, QR/чек, непищевые предметы, незнакомые блюда. Для персональных эталонов отдельный split позже. Не использовать тестовую выборку для prompt/threshold/quantization tuning.

Отчёт для каждого exact model/runtime/device:
- top-1/top-3 на поддерживаемых классах (включая отказы как ошибки) и отдельно среди принятых, macro recall/per-class counts, confusion, bootstrap CI по независимым сессиям; threshold, coverage, unknown false accept и false confident; исходный Food-101 score не доказательство. Предлагаемый gate unknown false confident <=5%, known coverage >=70% вместе с issue top1>=75%, top3>=90%; подтвердить пороги до замороженного теста.
- CPU/WASM cold first download/verify/load, warm inference p50/p95 ≥30 повторов и десятиминутная сессия с реальным video pipeline; модель, runtime, cached bytes, peak JS/WASM memory (доступные API отдельно), FPS preview/processed, code p95 до/после ML, stall/drop, cancel latency, батарея/нагрев (доступные device metrics, иначе NOT MEASURED). Цель warm p95 <=1с, 2–5 обработанных/с совместимые устройства, модель желательно <=20 МБ отдельно от runtime. WebGPU и WASM отдельно; андервольт/батарея не угадывать.
- Реальный бюджетный Android Chrome, средний/старший Android, iPhone Safari (точная модель, OS/browser, power state); desktop Chromium дополнительно. Физические устройства сейчас не доступны; fake camera/CPU throttling не заменяют тест телефонов. Если видео не выдерживает gate — photo-only; если классы неточны — узкий перечень + unknown/manual; если нет лицензии или приемлемой модели — feature не публиковать.
- Regression: unit preprocessing/maps/ranking/unknown/stabilization, integration mocked transport scheduling/cancel/stale/current generation/transfer detached/atomic facts/no partial write, backup roundtrip old/current/next, scanner EAN/UPC/GS1/fiscal+MF transfer/OCR; real browser synthetic fixture + licensed holdout, offline warmed exact assets, model eviction/private/quota/corrupt bytes with/without SW (XHR/remote bypass fail), no photo/text/embedding requests. Permission denial, visibility/suspend/close and camera lifecycle. Mobile keyboard/320/200 accessible editable candidate review, no auto writes.
- P1 local reference photos/embeddings and P2 segmentation deferred; separate opt-in, deletion, backup/version policy and holdout improvement evidence. Weight/volume/allergens from pixels not in MVP.

## Следующее решение

1. Независимый лицензионный допуск хотя бы одного compact exact weight; согласовать runtime/budget, тестовый набор и unknown thresholds. Если не пройден — STOP, ручной путь без fake recognition.
2. Узкий фото PoC с подтверждёнными весами, локальная загрузка/операторы/worker/benchmark, отдельный review доменных actual-only операций и backup. Только после pass — UI photo + catalogue review.
3. Видео и общий арбитр в header, then real Android/iOS gate. Ни P1/P2, ни любые claims о составе/массе не входят в это решение.
