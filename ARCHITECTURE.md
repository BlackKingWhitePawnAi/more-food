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

See [i18n inventory and ADR](docs/i18n-inventory.md). Canonical English and manually curated Russian messages share typed semantic keys and Intl plural/formatting. LocaleProvider changes context without remounting visited screens or draft editors; display-only locale preference stored separately from IndexedDB domain records and future language caches. Backup V14 envelope metadata is reserved after the previous V13 reminder schema; final integration must preserve all previous codecs. Translation worker/model is a separate unimplemented research stage, not runtime dependency. Release gate remains off until entire screen, content, accessibility, legal and notification audit is complete.
