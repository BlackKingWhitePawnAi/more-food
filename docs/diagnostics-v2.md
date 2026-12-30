# Диагностика More Food: как передать и исследовать инцидент

1. Настройки → Диагностический журнал → «Подробный» для повторения бага или «Производительность» для распознавания. По умолчанию журнал основных операций включён. Повторить действие, затем скачать JSON за 1/24/168 часов. Передать файл по собственному решению; приложение его никуда не отправляет.
2. Проверить структуру с `diagnosticExportSchema` из `src/infrastructure/diagnostics/export-schema.ts`. Отмеченные sourceSchemaVersion:1 строки не имеют trace/SHA — не приписывать им текущий релиз.
3. Сопоставить SHA записи, а не только appVersion, с GitHub commit; app.gitCommitSha относится к странице, runtime.serviceWorker.activeBuildSha и availableBuildSha — к ответившим работникам. Старый SW может не отвечать; null честно означает неизвестно. В CI сборка идентифицирована фактическим GITHUB_SHA; хеши артефактов **изменятся при слиянии**, если изменился commit SHA.
4. Отсортировать по UTC timestamp, группировать по traceId, внутри — spanId/parentSpanId. Незавершённая операция имеет started без terminal (например приложение было закрыто). Success OFF не означает найденный товар: смотреть context.outcome.
5. Проверить код/тип ошибки, безопасные агрегаты, outcome транзакции и возможную потерю записей по bounds. Не считать неизвестное нулём; не диагностировать дефицит без кода INSUFFICIENT_STOCK и фактических счётчиков. Сверить соответствующую реализацию по SHA, воспроизвести синтетическим тестом и проверить CI.
6. При проблемах производительности сравнить Basic и Performance в том же сценарии на устройстве: запуск камеры, modelLoad (загрузка/инициализация), inference (вычисление), scanner.camera (время открытого видеопотока), processedFrames/skippedFrames и агрегированные longTasks. Вычисления объединённых моделей не сравнивают несовместимые confidence: средняя собственная оценка top-score считается по каждой модели отдельно только для распознанных кадров; confidenceSamples показывает размер выборки, inferenceMs — среднее время одного вычисления, durationMs — сумма этих вычислений. Метрика не вероятность конкретного блюда. Неподдерживаемые метрики не подменять нулём.

## Синтетический пример (не данные реального пользователя)

```json
{
  "sourceSchemaVersion": 2,
  "timestamp": "2026-12-29T12:20:49.218Z",
  "eventId": "00000000-0000-4000-8000-000000000001",
  "sessionId": "00000000-0000-4000-8000-000000000002",
  "traceId": "00000000-0000-4000-8000-000000000003",
  "spanId": "00000000-0000-4000-8000-000000000004",
  "category": "planning",
  "action": "markCooked",
  "status": "rejected",
  "level": "warn",
  "durationMs": 74,
  "version": "0.1.0",
  "gitCommitSha": "1111111111111111111111111111111111111111",
  "route": "meal-plan",
  "errorCode": "INSUFFICIENT_STOCK",
  "error": {"code":"INSUFFICIENT_STOCK","type":"BusinessRuleError","message":"Insufficient stock"},
  "context": {"requiredIngredientsCount":4,"missingIngredientsCount":1,"transaction":"rolledBack","outcome":"rolledBack"}
}
```

Коды: INSUFFICIENT_STOCK — обязательный запас отсутствует, NOT_FOUND — отсутствует запись, INVALID_STATE — операция в недопустимом состоянии, INVALID_DATE — дата не подходит, INVALID_RECIPE — невозможна валидация рецепта, CONFLICT — конфликт операции; aborted — отмена, permission_denied — разрешение, storage_unavailable — storage/transaction, timeout — таймаут, network — сеть, invalid — валидация, unavailable — ресурс недоступен, unknown — не классифицировано.

Сканер: session, camera, cameraInitialized, barcodeDetected, lookupCatalogue, lookupOff, modelLoad, inference, foodRecognition, foodPrediction, qr, actionSelected, actionCompleted. Для OFF важны HTTP status, found/notFound и причина отмены; QR логирует только формат. Не хранить исходное значение. Полный каталог действий и безопасных полей — в коде Logger и экспортной схеме, правила изменения — в [навыке релиза](../.agents/skills/more-food-release/DIAGNOSTICS.md).

С 0.2.0 поле `app.appVersion` берётся из package.json и соответствует строке «Версия» запущенной страницы в настройках. `runtime.serviceWorker.activeVersion` и `availableVersion` остаются fingerprint кэшей; отдельные nullable `activeAppVersion` и `availableAppVersion` содержат SemVer ответивших работников. Для старого SW без такого поля — null, без угадывания. Схема v2 принимает старые экспорты без новых полей. См. [RELEASE-VERSION.md](../RELEASE-VERSION.md).
