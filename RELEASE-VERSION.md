# Версии More Food

С релиза **0.2.0** каждый последующий релизный PR увеличивает стабильную
SemVer `X.Y.Z` (три целых компонента 0–9999, без префиксов, ведущих нулей
и prerelease-меток). Уже выпущенные версии и проверенные предшествующие PR
не переписываются. Версия приложения — не SHA коммита и не fingerprint
кэша PWA: несколько бинарных сборок одной версии возможны при проверках
PR и слиянии, однако новый релиз в main всегда имеет следующую версию.

1. Сверить `package.json.version` с **текущим main**. Новая возможность —
   следующий minor (Z=0); исправление, небольшое улучшение или техдолг —
   следующий patch. Выбор обосновать в PR. Major агент не меняет.
2. В рабочей ветке обновить версию командой `npm version minor --no-git-tag-version`
   или `npm version patch --no-git-tag-version` **один раз**, без нового
   тега/commit автоматически. Проверить корневую `version` и
   `packages[""].version` в package-lock.json, вместе сохранить в PR.
3. `node scripts/check-release-version.mjs --base origin/main` сравнивает
   локальную версию с main; CI на PR явно обновляет origin/main, а на push
   сравнивает новый main с предыдущим commit из push event. CI требует
   точный следующий patch/minor, проверяет lockfile и отрицательные примеры.
   При параллельных релизах перед merge пересчитать версию относительно
   актуального main и повторить CI. Retry того же commit не меняет версии.
4. Исключение major допускается **только** после отдельного явного
   разрешения владельца. Владелец/администратор устанавливает доверенную
   GitHub repository variable `MORE_FOOD_APPROVED_MAJOR_VERSION` в точную
   следующую major-версию (например `1.0.0`); после публикации удаляет её.
   PR не может предоставить такое разрешение через код/label/commit.
5. Settings «О приложении» показывает `Версия X.Y.Z` из встроенного в
   запущенную страницу package.json. Офлайн и при ожидании новой версии SW
   эта строка остаётся версией активного JS. Встроенная версия build
   берётся из того же package.json, без времени, сети, тега или формата SHA.

В экспортируемом журнале `app.appVersion` и `records[].version` —
SemVer страницы, `app.gitCommitSha` — точный source commit; `runtime.serviceWorker.activeVersion`
и `availableVersion` — fingerprint кэшей (не SemVer), отдельные
`activeAppVersion`/`availableAppVersion` — SemVer ответивших работников.
Старый worker без этого поля даёт null. Никаких сетевых запросов за версией.
