# Архитектура More Food

More Food — local-first PWA (React + TypeScript, CSS Modules, Dexie/IndexedDB).
Доменные расчёты живут в `src/domain`, транзакции — в
`src/infrastructure`, пользовательские экраны — в `src/features`.
Данные питания остаются на устройстве; загрузка модели или внешнего
справочника не должна создавать записи в рационе или запасах.

## Экран «Рацион»

- App владеет выбранной локальной гражданской датой (`YYYY-MM-DD`) в
  рамках сессии. `MealPlan` получает её и обратный вызов изменения даты;
  переходы в соседние дни выполняются существующим календарным
  доменным помощником, без прибавления 24 часов к локальному времени.
- При открытии виден компактный дневной дашборд: SVG-кольцо калорий,
  три полосы БЖУ, предыдущий/следующий день и нативный input даты.
  Цель читается реактивно из действующих настроек КБЖУ. При отсутствии
  цели переход открывает существующие настройки.
- Дашборд агрегирует только подтверждённое потребление по фактической
  дате, используя замороженные снимки и подтверждённые дополнения
  v8. Будущие планы, приготовление без употребления, пропуски,
  отменённые ресторанные факты, покупки и QR-передача порций не
  увеличивают съеденное. Пустой день — 0, неизвестный факт — не 0.
  Неполный итог не используется как точный остаток дневной нормы.
- Выбор даты остаётся чтением; календарная модель, проекция серий,
  планирование, учёт запасов, закупки, журнал и резервные копии
  не изменены. Месячная аналитика остаётся в разделе «Графики».

## Локальные напоминания (этап A)

Правила в `src/domain/notifications` читают реальный запас, прогноз и
фактические калории с учётом уточнений. IndexedDB v8 выделяет хранилища
настроек и истории с уникальным ключом типа и дня. Backup v9 сохраняет
их, объединяя историю при восстановлении и отключая системный режим
до явного разрешения. Колокольчик и системные сообщения доверенного
worker в своём scope открывают тот же выбранный день «Рациона» либо
фильтр «Закупок». Проверки при активном приложении не гарантируют
доставку в закрытом PWA. См. [ADR](docs/adr/local-notifications.md).

См. [README](README.md), [дизайн](design.md), [ADR](docs/adr/) и
[навыки репозитория](AGENTS.md).

Проверка дизайна обязательна: используйте семантические токены и PR-чеклист из design.md; `npm run lint` запрещает визуальные хардкоды в CSS и JSX/JS.

### Staged i18n (#178, not released)

See [i18n inventory and ADR](docs/i18n-inventory.md). Canonical English and manually curated Russian messages share typed semantic keys and Intl plural/formatting. LocaleProvider changes context without remounting visited screens or draft editors; display-only locale preference stored separately from IndexedDB domain records and future language caches. Preview backup V17 wraps the full V16 recipe evidence codec with separate locale preference metadata, following V13 reminder / V14 undo; V1–V16 remain readable and old backups leave preference unchanged. Production export stays V16 and translation caches are excluded. Semantic notice/question descriptors and stable source failure reasons preserve diagnostic codes, legacy refusal behavior, user data and stored identities; remaining legacy errors are presentation debt. Shared UI and minimized drafts derive locale display from stable IDs/dates rather than storing translated labels. The strict literal inventory is zero after individually documented technical-only audit entries (exact path, fingerprint, occurrence count and reason), but this is not full language acceptance. Source-derived bundled ready ingredient/recipe projections keep canonical stored names/instructions and stable IDs; edited originals are never relabelled as pristine. Translation model is a separate opt-in research stage, not a normal runtime dependency: local EN→uk Bergamot worker and cache/integrity/cancel proof has actual synthetic-corpus evidence, but semantic/plural, native license and physical mobile gates are unresolved. No binaries bundled or enabled additional locale. MachineLocaleCoordinator and separate explicit-source free text adapter have synthetic generation/fallback tests. The draft source-language annotation UI records an explicit canonical BCP47 tag, stable entity/field key and exact UTF-8 SHA256 in independent durable more-food-original-text Dexie metadata; no original text or translation is duplicated, stale hash is inert, known user intent only, no UI/OCR inference. Optional separate metadata-only archive merge validates a fixed schema, adds missing refs atomically, preserves conflicts, never changes culinary V1–17 or cache. Locale/dir of the original text and badge refresh on successful same-/cross-tab annotation commits. Only verified built-in source projections expose Show original/translation; arbitrary user-text machine translation is not enabled. Release gate remains off until full UI/content/accessibility/legal/notification audit, hosted CI and physical mobile/offline/model checks pass.


## Импорт рецептов
Текст/JSON v1/v2/подборка → канонический extraction draft → пошаговые решения → транзакционный repository. Нормализованные `items` отделены от структурированного источника `ingredientIntents`; хранение nullable servings и partial guard в домене. [ADR](docs/adr/recipe-import-v2.md), [инварианты](docs/recipe-import-intent-contract.md).
