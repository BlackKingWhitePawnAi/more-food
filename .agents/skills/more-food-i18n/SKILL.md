---
name: more-food-i18n
description: Локализация More Food — канонический English, редакторский ru, typed messages, content projections, locale preference, безопасная подготовка локальных переводов.
---

# Интернационализация

Прочитать docs/i18n-inventory.md, docs/content-i18n-inventory.md (при наличии) и design.md. Открытый #178 — поэтапный PR: не включать реальный язык и не публиковать неполный интерфейс. Preview-only явно отмечен VITE_I18N_PREVIEW=true; I18N_RELEASE_READY=false, release guard блокирует незакрытый аудит.

- Стабильные семантические keys, первоисточник en, отдельно выверенный ru, типизированные параметры, plural Intl, одинаковые ключи/params, никаких составных предложений из переводных фрагментов. useLocale() → locale/t/preference/changePreference. Не remount-ить приложение или форму. Системный порядок BCP47/manual override; fallback English, storage failure явно сообщать; режим отдельно от model/cache. html lang/dir и RTL. Не использовать геолокацию.
- Поэкранные fragments и общий t. Для ошибок, notify, вопросов/истории хранить code/key+params; не переводить raw диагностические идентификаторы и пользовательский текст. Stable test ID вместо локализованного aria-label. Intl dates/numbers/units only display; ISO и calculation/storage unaffected.
- Встроенный контент отображать по stable ID и источнику, хранить оригинал, не переводить пользовательские имена/бренды/GTIN и не создавать новые сущности/снимки. Проверенная проекция отдельно от исходной записи.
- Backup preference только в отдельном envelope metadata V17 после V13 reminder, V14 undo, V15 grouped eating и V16 recipe evidence, валидация до транзакции, применение после успеха. Старые файлы без metadata сохраняют предпочтение. Model/cache исключить, не изменять IDB домен.
- Локальная ML адаптация только после ADR прав/bytes/hash/quality/mobile. English→утверждённый target locale, не DOM/пользовательский текст; en/ru никогда не вызывают модель. Same-origin lazy assets, worker, progress/cancel, versioned cache, generation guard, reject broken placeholders, safe fallback; не HTML.
- CI lint: check-i18n.mjs inventory fingerprints + parity/plural/params tests; не увеличивать baseline, технический false positive документировать; новые literal candidates от предшественника переводить или индивидуально триажить, без runtime allowance/exclusion; release gate только по исчерпанному аудиту. Проверка offline, reload, 320/200%, обе темы, доступность и незавершённые формы. Физические iOS/Android отдельно.

- Новые отказы домена/репозитория несут стабильный code/reason/params/field, сохраняют прежний класс и диагностический код, не пишут параметры в диагностику и не меняют транзакции. UI адаптирует известный код, неизвестный прежний текст не выдумывает; legacy exact bridge — временный долг. Нативные RU grammar names фиксируются из ru независимо от текущего языка, EN validation берёт доступную подпись поля. Semantic descriptors для notify/question и временных draft display, исходные ID/даты/единицы/количества не меняются.
