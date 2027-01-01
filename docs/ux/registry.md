# UI Registry — фактические контролы More Food

Найти контрол по **ID**, затем открыть указанный исходный файл и найти **Test ID**. Это стабильная привязка к реальному DOM через `data-testid` (или существующие props общего компонента, которые его передают). Для старых контролов ID в документации — семантический псевдоним *единственной* существующей DOM-привязки; не добавлять второй атрибут, не переименовывать onboarding/test IDs ради унификации. Новые контролы используют ID непосредственно как test ID. Имя не зависит от языка, позиции, стилей или данных человека.

Проверять актуальные строки через `src/i18n/en.ts` / `src/i18n/ru.ts` и их импортированные фрагменты, не копировать переводы в реестр. В столбце ключей «-» означает описание, заголовок или имя из данных/дескриптора вызывающей операции (объяснение в области), а не непереведённую строку. Ключи для меняющихся подписей привязаны к контексту и не являются идентификатором. «×2» — существующие строго документированные legacy-вариации одной привязки; для повторяемых строк выбирать область конкретной карточки/операции или открытый диалог, не индекс DOM. Контекст экземпляра в runtime использует существующий React/domain identity, не выносить личные ID в публичный реестр.

Реестр охватывает основные разделы, диалоги, меню, фильтры, поля и действия. Это не полный перечень второстепенных DOM-элементов или вариантов состояний; фактические переходы определяют компоненты, тесты и домен, не таблица. Добавлять новые значимые контролы и уточнять строки затронутого сценария в его PR. Не создавать DSL или runtime-зависимость от этих таблиц. `npm run lint` проверяет уникальность ID, соответствие исходному коду, ключи обеих локалей и регистрацию новых dotted test IDs. Независимое ревью проверяет смысл переходов и условия доступности, hosted Playwright — реальные действия, а не наличие строки в документации.

| ID | Test ID | Тип | Привязка | i18n keys | Действие / результат | Область |
| --- | --- | --- | --- | --- | --- | --- |
| analytics.period.select | tour-analytics-period | SegmentedControl | src/features/analytics/Analytics.tsx | analytics.chartPeriod, analytics.week, analytics.month | Выбирает диапазон графиков | Один видимый контрол |
| analytics.report.back | analytics.report.back | IconButton | src/features/analytics/PeriodReport.tsx | report.backCharts | Возвращает графики | Один видимый контрол |
| analytics.report.open | open-period-report | Button | src/features/analytics/Analytics.tsx | analytics.periodReport | Открывает итоговый PNG для выбранного периода | Один видимый контрол |
| analytics.report.preview | period-report-preview | Image | src/features/analytics/PeriodReport.tsx | report.previewAlt | Готовое изображение выбранного периода | Один видимый контрол |
| analytics.report.save | analytics.report.save | Button | src/features/analytics/PeriodReport.tsx | report.saveImage | Выгружает PNG | Один видимый контрол |
| analytics.report.screen | analytics.report.screen | Screen | src/features/analytics/PeriodReport.tsx | report.periodTitle | Экран итогов выбранного периода | Один видимый контрол |
| analytics.report.share | analytics.report.share | Button | src/features/analytics/PeriodReport.tsx | report.share | Нативная передача изображения / fallback download | Один видимый контрол |
| analytics.trend.data | analytics.trend.data | SegmentedControl | src/features/analytics/Analytics.tsx | analytics.trendData, analytics.actual, analytics.planned | Переключает факт / плановые цели | Один видимый контрол |
| analytics.trend.mode | analytics.trend.mode | SegmentedControl | src/features/analytics/Analytics.tsx | analytics.trendMode, analytics.daily, analytics.rolling | Переключает представление тренда | Один видимый контрол |
| catalogue.ingredient.editor | catalogue.ingredient.editor | Dialog | src/features/catalogue/CatalogueScreen.tsx | catalogue.editIngredient, catalogue.copyIngredient, catalogue.newIngredient | Общий редактор ингредиента, в том числе из вложенных форм | Диалог; только открытый экземпляр |
| catalogue.ingredient.save | catalogue.ingredient.save | Button | src/features/catalogue/CatalogueScreen.tsx | catalogue.save, catalogue.saving | Сохраняет ингредиент | Один видимый контрол |
| catalogue.label.dialog | catalogue.label.dialog | Dialog | src/features/catalogue/CatalogueScreen.tsx | catalogue.ocrTitle | Распознавание этикетки с переходом в редактор товара | Диалог; только открытый экземпляр |
| catalogue.list.add | tour-products-add | ActionMenu | src/features/catalogue/CatalogueScreen.tsx | catalogue.add | Меню создания ингредиента/товара | Один видимый контрол |
| catalogue.list.ingredient | catalogue.list.ingredient | MenuItem | src/features/catalogue/CatalogueScreen.tsx | catalogue.addIngredient | Открывает catalogue.ingredient.editor | Открытое меню |
| catalogue.list.label | catalogue.list.label | Button | src/features/catalogue/CatalogueScreen.tsx | catalogue.recognizeLabel, catalogue.label | Открывает catalogue.label.dialog | Один видимый контрол |
| catalogue.list.product | catalogue.list.product | MenuItem | src/features/catalogue/CatalogueScreen.tsx | catalogue.addProduct | Открывает catalogue.product.editor | Открытое меню |
| catalogue.list.scanner | catalogue.list.scanner | Button | src/features/catalogue/CatalogueScreen.tsx | catalogue.scanProduct, catalogue.scan | Открывает scanner.dialog.root в режиме штрихкода товара | Один видимый контрол |
| catalogue.list.search | catalogue.list.search | SearchField | src/features/catalogue/CatalogueScreen.tsx | catalogue.search | Фильтрует каталог | Один видимый контрол |
| catalogue.list.tabs | tour-products-tabs | SegmentedControl | src/features/catalogue/CatalogueScreen.tsx | catalogue.view, catalogue.ingredientCount, catalogue.productCount | Переключает ингредиенты/товары | Один видимый контрол |
| catalogue.product.editor | catalogue.product.editor | Dialog | src/features/catalogue/CatalogueScreen.tsx | catalogue.editProduct, catalogue.newProduct | Общий редактор товара; заголовок также может быть задан вызывающей формой | Диалог; только открытый экземпляр |
| catalogue.product.ingredient | catalogue.product.ingredient | SearchSelect | src/features/catalogue/CatalogueScreen.tsx | catalogue.ingredient | Выбирает базовый ингредиент | Один видимый контрол |
| catalogue.product.save | catalogue.product.save | Button | src/features/catalogue/CatalogueScreen.tsx | catalogue.save, catalogue.saving | Сохраняет товар | Один видимый контрол |
| header.map.back | header.map.back | IconButton | src/app/App.tsx | nav.back | Закрывает карту, возвращает в предыдущий раздел | Один видимый контрол |
| header.map.open | tour-map | IconButton | src/app/App.tsx ×2 | nav.map | Открывает карту | Кнопка при закрытой карте; тот же legacy ID у заголовка при открытой (onboarding), выбирать кнопку по роли |
| header.notifications.open | tour-notifications | IconButton | src/features/notifications/Notifications.tsx | notifications.unreadCount, notifications.title | Открывает notifications.dialog.root | Один видимый контрол |
| header.scanner.open | tour-scanner | IconButton | src/app/App.tsx | shell.scanner | Открывает scanner.dialog.root | Один видимый контрол |
| header.settings.open | tour-settings | Button | src/app/App.tsx ×2 | nav.settings | Открывает settings.dialog.root | Две responsive-вариации, выбирать видимую кнопку; legacy ID onboarding |
| map.city.search | tour-map-city | SearchField | src/features/map/MapScreen.tsx | map.findCity | Локальный поиск города | Один видимый контрол |
| map.menu.dish | map.menu.dish | Button | src/features/map/MapScreen.tsx | map.addDish | Открывает restaurant.dish.editor с выбранным заведением | Один видимый контрол |
| map.menu.import | map.menu.import | Button | src/features/map/MapScreen.tsx | map.importMenu | Открывает restaurant.menu.import | Один видимый контрол |
| map.places.category | map.places.category | SegmentedControl | src/features/map/MapScreen.tsx | map.category, recipe.all, map.stores, map.foodPlaces, map.favorites | Фильтрует категории заведений | Один видимый контрол |
| map.places.nearby | tour-map-search | Button | src/features/map/MapScreen.tsx | map.searchHere, map.searching | Явный ограниченный поиск мест в текущей области | Один видимый контрол |
| map.places.new | map.places.new | Button | src/features/map/MapScreen.tsx | map.addManual | Открывает map.venue.editor | Один видимый контрол |
| map.places.search | map.places.search | SearchField | src/features/map/MapScreen.tsx | map.searchPlaces | Ввод названия места | Один видимый контрол |
| map.screen.root | map.screen.root | Screen | src/features/map/MapScreen.tsx | map.title | Полноэкранный режим карты | Один видимый контрол |
| map.sheet.toggle | map.sheet.toggle | Button | src/features/map/MapScreen.tsx | map.collapsePanel, map.expandPanel | Сворачивает/разворачивает нижнюю панель | Один видимый контрол |
| map.venue.editor | map.venue.editor | Dialog | src/features/map/VenueEditor.tsx | map.editVenue, map.addVenue | Общий редактор реального заведения с координатами | Диалог; только открытый экземпляр |
| map.venue.save | map.venue.save | Button | src/features/map/VenueEditor.tsx | map.saveVenue | Сохраняет заведение после проверки | Один видимый контрол |
| meal.composer.cook | tour-plan-cook | Button | src/features/meal-plan/MealPlan.tsx | meal.planCookAria, meal.cook | Открывает meal.cooking.dialog | Один видимый контрол |
| meal.composer.eat | tour-plan-eat | Button | src/features/meal-plan/MealPlan.tsx | meal.addConsumption, meal.planEatAria, meal.eat, meal.plan | Открывает meal.eating.dialog; будущая дата — план, иначе факт | Один видимый контрол |
| meal.cooking.createRecipe | meal.cooking.createRecipe | IconButton | src/features/meal-plan/PlannedCookingDialog.tsx | planCooking.createRecipe | Открывает recipes.editor.dialog и выбирает сохранённый рецепт | Видимый плюс рядом с полем |
| meal.cooking.dialog | meal.cooking.dialog | Dialog | src/features/meal-plan/PlannedCookingDialog.tsx | readyStock.createTitle, planCooking.titleBatch, planCooking.title | Общий редактор плана готовки или фактической партии | Диалог; только открытый экземпляр |
| meal.cooking.recipe | meal.cooking.recipe | SearchSelect | src/features/meal-plan/PlannedCookingDialog.tsx | planCooking.recipe | Выбирает рецепт, включая готовые | Один видимый контрол |
| meal.eating.batch | meal.eating.batch | SearchSelect | src/features/meal-plan/PlannedEatingDialog.tsx | planEating.batch | Выбирает допустимую партию | Один видимый контрол |
| meal.eating.createBatch | meal.eating.createBatch | IconButton | src/features/meal-plan/PlannedEatingDialog.tsx | readyStock.createBatch, planEating.createBatch | Открывает meal.cooking.dialog; выбирает сохранённую допустимую партию | Видимый плюс рядом с полем |
| meal.eating.dialog | meal.eating.dialog | Dialog | src/features/meal-plan/PlannedEatingDialog.tsx | meal.addConsumption, planEating.title | Общий полноэкранный факт/план употребления | Диалог; только открытый экземпляр |
| meal.eating.source | meal.eating.source | SegmentedControl | src/features/meal-plan/PlannedEatingDialog.tsx | planEating.source, planEating.batchSource, planEating.stockSource, recipe.restaurant | Переключает готовое блюдо / товар из запасов / ресторан | Один видимый контрол |
| meal.event.copy | meal.event.copy | Dialog | src/features/meal-plan/MealPlan.tsx | meal.copyEvent | Копирование события рациона | Диалог; только открытый экземпляр |
| meal.event.move | meal.event.move | Dialog | src/features/meal-plan/MealPlan.tsx | meal.moveEvent | Перенос события рациона | Диалог; только открытый экземпляр |
| meal.ration.summary | day-ration-dashboard | Card | src/features/meal-plan/DayRationDashboard.tsx | ration.dailyProgress | Показывает прогресс цели КБЖУ | Один видимый контрол |
| meal.ready.card | ready-food-card | Card | src/features/meal-plan/ReadyFoodCarousel.tsx | - | Карточка партии для группового выбора | Повторяемая партия; доступное имя из снимка названия |
| meal.ready.eat | ready-food-eat | Button | src/features/meal-plan/ReadyFoodCarousel.tsx | readyFood.eat | Употребляет выбранное количество порций | Повторяемый контрол в meal.ready.card |
| meal.restaurant.createDish | restaurant-eating-create-dish | IconButton | src/features/map/RestaurantEatingForm.tsx | restaurant.createDish | Открывает restaurant.dish.editor и после commit выбирает блюдо | Один видимый контрол |
| meal.restaurant.dish | restaurant-eating-dish | SearchSelect | src/features/map/RestaurantEatingForm.tsx | restaurant.dish | Выбирает ресторанное блюдо | Один видимый контрол |
| meal.restaurant.submit | meal.restaurant.submit | Button | src/features/map/RestaurantEatingForm.tsx | restaurant.record, scanner.drink, meal.eat, restaurant.addPlan | Записывает факт/план ресторанного блюда без домашнего запаса | Один видимый контрол |
| meal.restaurant.venue | restaurant-eating-venue | SearchSelect | src/features/map/RestaurantEatingForm.tsx | restaurant.optionalVenue | Фильтрует ресторанные блюда по заведению | Один видимый контрол |
| meal.stock.lot | meal.stock.lot | SearchSelect | src/features/meal-plan/DirectEatingForm.tsx | directMeal.lot | Выбирает партию товара из запасов | Один видимый контрол |
| meal.stock.submit | meal.stock.submit | Button | src/features/meal-plan/DirectEatingForm.tsx | directMeal.record, directMeal.schedule | Записывает факт или план после проверки | Один видимый контрол |
| navigation.section.analytics | tour-nav-analytics | Button | src/app/navigation.ts | nav.analytics | Открывает раздел analytics | Один видимый контрол |
| navigation.section.mealPlan | tour-nav-meal-plan | Button | src/app/navigation.ts | nav.mealPlan | Открывает раздел meal-plan | Один видимый контрол |
| navigation.section.products | tour-nav-products | Button | src/app/navigation.ts | nav.products | Открывает раздел products | Один видимый контрол |
| navigation.section.recipes | tour-nav-recipes | Button | src/app/navigation.ts | nav.recipes | Открывает раздел recipes | Один видимый контрол |
| navigation.section.shopping | tour-nav-shopping | Button | src/app/navigation.ts | nav.shopping | Открывает раздел shopping | Один видимый контрол |
| notifications.dialog.close | notifications.dialog.close | IconButton | src/features/notifications/Notifications.tsx | notifications.close | Закрывает центр, возвращает фокус | Один видимый контрол |
| notifications.dialog.readAll | notifications.dialog.readAll | Button | src/features/notifications/Notifications.tsx | notifications.readAll | Отмечает уведомления прочитанными | Один видимый контрол |
| notifications.dialog.root | notifications.dialog.root | Dialog | src/features/notifications/Notifications.tsx | notifications.center, notifications.title | Центр уведомлений | Один видимый контрол |
| onboarding.coach.next | tour-forward | Button | src/features/onboarding/Onboarding.tsx | tour.nextAria, tour.finish, settings.done, tour.next | Следующий шаг / завершение | Один видимый контрол |
| onboarding.coach.return | tour-return | Button | src/features/onboarding/Onboarding.tsx | tour.backToTourAria, tour.backToTour | Возвращает фокус к обучению | Один видимый контрол |
| recipes.card.edit | recipes.card.edit | IconButton | src/features/recipes/Recipes.tsx | recipe.card.edit | Открывает recipes.editor.dialog | Повторяемая карточка рецепта |
| recipes.card.share | recipes.card.share | IconButton | src/features/recipes/Recipes.tsx | recipe.card.share | Открывает sharing.dialog.root | Повторяемая карточка рецепта |
| recipes.editor.dialog | recipes.editor.dialog | Dialog | src/features/recipes/Recipes.tsx | recipe.dialog.new, recipe.card.edit, recipeIntegration.review, recipeIntegration.ai, recipeIntegration.import | Единый редактор создания/копии/правки/импорта; заголовок зависит от этапа | Диалог; только открытый экземпляр |
| recipes.editor.ingredient | recipes.editor.ingredient | SearchSelect | src/features/recipes/Recipes.tsx | recipe.row.ingredient | Выбирает ингредиент строки | Повторяемая строка ингредиента в recipes.editor.dialog |
| recipes.editor.product | recipes.editor.product | SearchSelect | src/features/recipes/Recipes.tsx | recipe.row.product | Выбирает необязательный товар строки | Повторяемая строка ингредиента в recipes.editor.dialog |
| recipes.editor.save | recipes.editor.save | Button | src/features/recipes/Recipes.tsx | recipe.form.savingShort, recipe.form.save | Сохраняет рецепт после проверки | Один видимый контрол |
| recipes.import.back | recipes.import.back | Button | src/features/recipes/RecipeImport.tsx | recipeIntegration.back | Возвращается на предыдущий этап без потери черновика | Один видимый контрол |
| recipes.import.next | recipes.import.next | Button | src/features/recipes/RecipeImport.tsx | recipeIntegration.recognizeRecipe, importAi.check, importAi.load, recipeIntegration.toIngredients, recipeIntegration.toSummary, recipeIntegration.confirmNext, recipe.form.savingShort, recipe.form.save, recipeIntegration.continue, recipeIntegration.toRecipes, importAi.done | Выполняет действие текущего шага; label из primaryLabel | Динамическая подпись: шаги определяются в этом компоненте |
| recipes.import.wizard | recipe-import-wizard | Wizard | src/features/recipes/RecipeImport.tsx | recipeIntegration.review, recipeIntegration.ai, recipeIntegration.complete, recipeIntegration.import | Пошаговый обзор источника, ингредиентов, результата | Заголовок задаёт внешний редактор; шаги динамические |
| recipes.list.add | tour-recipes-new | ActionMenu | src/features/recipes/Recipes.tsx | recipe.add | Открывает меню добавления рецепта/карты | Один видимый контрол |
| recipes.list.ai | recipes.list.ai | Button | src/features/recipes/Recipes.tsx | recipe.ai | Открывает recipes.editor.dialog в режиме AI-импорта | Один видимый контрол |
| recipes.list.import | recipes.list.import | Button | src/features/recipes/Recipes.tsx | recipeIntegration.import, recipeIntegration.importShort | Открывает мастер импорта в recipes.editor.dialog | Один видимый контрол |
| recipes.list.library | recipes.list.library | SegmentedControl | src/features/recipes/Recipes.tsx | recipe.libraryTab, recipe.mine, recipe.starter | Переключает свои/готовые рецепты | Один видимый контрол |
| recipes.list.map | recipes.list.map | MenuItem | src/features/recipes/Recipes.tsx | recipe.map | Подсвечивает вход карты через onHighlightMap | Открытое меню |
| recipes.list.new | recipes.list.new | MenuItem | src/features/recipes/Recipes.tsx | recipe.addRecipe | Открывает recipes.editor.dialog | Открытое меню |
| recipes.list.scope | recipes.list.scope | SegmentedControl | src/features/recipes/Recipes.tsx | recipe.scope, recipe.all, recipe.home, recipe.restaurant | Выбирает все/домашние/ресторанные | Один видимый контрол |
| recipes.list.search | recipes.list.search | SearchField | src/features/recipes/Recipes.tsx | recipe.search | Фильтрует сохранённые рецепты | Один видимый контрол |
| recipes.list.starter | tour-recipes-library | SegmentOption | src/features/recipes/Recipes.tsx | recipe.starter | Выбирает готовые рецепты | Один видимый контрол |
| recipes.starter.card | starter-recipe-card | Card | src/features/recipes/StarterRecipeLibrary.tsx | - | Карточка готового рецепта | Повторяемый рецепт; название из проверенного starter content |
| recipes.starter.preview | recipes.starter.preview | Dialog | src/features/recipes/StarterRecipeLibrary.tsx | - | Показывает проверенный готовый рецепт | Открытый диалог; заголовок из проверенного starter content |
| restaurant.dish.createVenue | restaurant-dish-create-venue | IconButton | src/features/map/MenuDialog.tsx | map.addVenue | Открывает map.venue.editor и выбирает сохранённое заведение | Один видимый контрол |
| restaurant.dish.editor | restaurant.dish.editor | Dialog | src/features/map/MenuDialog.tsx | restaurant.dishTitle | Общий редактор ресторанного блюда | Диалог; только открытый экземпляр |
| restaurant.dish.save | restaurant.dish.save | Button | src/features/map/MenuDialog.tsx | restaurant.saveDish | Сохраняет блюдо, возвращает сохранённую карточку; вызывающая форма может менять подпись | Один видимый контрол |
| restaurant.dish.venue | restaurant-dish-venue | SearchSelect | src/features/map/MenuDialog.tsx | restaurant.venue | Выбирает реальное заведение в редакторе | Один видимый контрол |
| restaurant.eating.dialog | restaurant.eating.dialog | Dialog | src/features/map/RestaurantEatingForm.tsx | restaurant.eatingTitle | Отдельный вход в факт/план из карточки ресторана | Диалог; только открытый экземпляр |
| restaurant.list.dish | restaurant.list.dish | SearchSelect | src/features/map/RestaurantRecipes.tsx | restaurant.searchDishes | Фильтр по блюду | Один видимый контрол |
| restaurant.list.screen | restaurant-recipes | Screen | src/features/map/RestaurantRecipes.tsx | restaurant.recipes | Перечень ресторанных блюд | Один видимый контрол |
| restaurant.list.venue | restaurant.list.venue | SearchSelect | src/features/map/RestaurantRecipes.tsx | restaurant.filterVenue | Фильтр по заведению | Один видимый контрол |
| restaurant.menu.import | restaurant.menu.import | Dialog | src/features/map/MenuDialog.tsx | restaurant.importTitle | Импорт меню заведения с проверкой кандидатов | Диалог; только открытый экземпляр |
| scanner.camera.enable | scanner.camera.enable | Button | src/features/scanner/ScannerDialog.tsx | scanner.enableCamera | Явный запуск камеры после отказа/выключения | Один видимый контрол |
| scanner.camera.torch | scanner.camera.torch | IconButton | src/features/scanner/ScannerDialog.tsx | scanner.torchOn, scanner.torchOff | Переключает фонарик только при поддержке | Один видимый контрол |
| scanner.dialog.close | scanner-close | IconButton | src/features/scanner/ScannerDialog.tsx | scanner.close | Закрывает сканер с существующим guard | Один видимый контрол |
| scanner.dialog.root | scanner.dialog.root | Dialog | src/features/scanner/ScannerDialog.tsx | scanner.scanner, scanner.scanProduct | Общий камерный диалог | Один видимый контрол |
| scanner.food.candidates | food-candidates-trigger | Button | src/features/scanner/vision/FoodVisionPanel.tsx | vision.candidates, vision.candidateCount | Открывает список кандидатов еды; подпись зависит от контекста | Один видимый контрол |
| scanner.food.popup | food-candidates-popup | Popover | src/features/scanner/vision/FoodVisionPanel.tsx | vision.candidates | Список кандидатов с явным выбором; заголовок через titleId | Один видимый контрол |
| scanner.known.eat | scanner.known.eat | Dialog | src/features/smart-scanner/EatScannedProduct.tsx | scanEat.drinkNow, scanEat.eatNow | Прямое употребление товара, не из запасов | Диалог; только открытый экземпляр |
| scanner.photo.upload | food-photo-trigger | Button | src/features/scanner/ScannerDialog.tsx | scanner.uploadPhoto | Открывает выбор файла и кадрирование | Один видимый контрол |
| scanner.receipt.dialog | scanner.receipt.dialog | Dialog | src/features/smart-scanner/ReceiptImportDialog.tsx | receipt.title | Общий импорт чека, извлечение и ручная проверка строк | Диалог; только открытый экземпляр |
| scanner.unknown.buy | scanner.unknown.buy | Button | src/features/scanner/ScannerDialog.tsx | scanner.buy | Открывает ввод покупки неизвестного товара | Один видимый контрол |
| scanner.unknown.consume | scanner.unknown.consume | Dialog | src/features/smart-scanner/EatUnknownScannedProduct.tsx | scanEat.drinkNow, scanEat.eatNow, scanEat.consumeNow | Прямое употребление без обязательного создания товара | Диалог; только открытый экземпляр |
| scanner.unknown.create | scanner.unknown.create | Button | src/features/scanner/ScannerDialog.tsx | scanner.createProduct | Открывает создание неизвестного товара | Один видимый контрол |
| scanner.unknown.eat | scanner.unknown.eat | Button | src/features/scanner/ScannerDialog.tsx | scanEat.consumeNow | Открывает быстрое употребление неизвестного товара | Один видимый контрол |
| settings.app.share | settings.app.share | Button | src/features/settings/ShareApp.tsx | share.app | Нативная передача ссылки или fallback copy | Один видимый контрол |
| settings.backup.choose | settings.backup.choose | FileInput | src/features/settings/BackupSettings.tsx | backup.choose | Проверяет выбранную копию перед заменой | Один видимый контрол |
| settings.backup.download | settings.backup.download | Button | src/features/settings/BackupSettings.tsx | backup.download | Выгружает резервную копию | Один видимый контрол |
| settings.backup.restore | settings.backup.restore | Button | src/features/settings/BackupSettings.tsx | backup.replace | Явное восстановление подтверждённой копии | Один видимый контрол |
| settings.diagnostics.clear | settings.diagnostics.clear | Button | src/features/settings/DiagnosticsSettings.tsx | diagnostics.clear | Вопрос и очистка журнала | Один видимый контрол |
| settings.diagnostics.dialog | settings.diagnostics.dialog | Dialog | src/features/diagnostics/ErrorReportDialog.tsx | diagnostics.reportError | Отчёт об ошибке без автоматической отправки | Диалог; только открытый экземпляр |
| settings.diagnostics.download | settings.diagnostics.download | Button | src/features/settings/DiagnosticsSettings.tsx | diagnostics.download | Выгружает журнал | Один видимый контрол |
| settings.diagnostics.report | settings.diagnostics.report | Button | src/features/settings/DiagnosticsSettings.tsx | diagnostics.reportError | Открывает отчёт об ошибке | Один видимый контрол |
| settings.dialog.close | settings.dialog.close | IconButton | src/app/App.tsx | settings.close | Закрывает настройки, если нет блокировки | Один видимый контрол |
| settings.dialog.done | settings.dialog.done | Button | src/app/App.tsx | settings.done | Закрывает настройки | Один видимый контрол |
| settings.dialog.repeatTour | settings.dialog.repeatTour | Button | src/app/App.tsx | settings.repeatTour | Закрывает настройки и запускает обзор текущего раздела | Один видимый контрол |
| settings.dialog.root | settings.dialog.root | Dialog | src/app/App.tsx | nav.settings | Настройки; закрывается после действия или отказа | Один видимый контрол |
| settings.language.choose | settings.language.choose | SegmentedControl | src/features/settings/LanguageSettings.tsx | language.choose, language.system | Системный язык или редакторский EN/RU, сохраняет выбор | Один видимый контрол |
| settings.notifications.save | settings.notifications.save | Button | src/features/notifications/Notifications.tsx | notifications.saveReminders | Сохраняет настройки напоминаний | Один видимый контрол |
| settings.nutrition.calculate | settings.nutrition.calculate | Button | src/features/settings/NutritionNorms.tsx | norm.calculateButton | Открывает settings.nutrition.calculatorDialog | Один видимый контрол |
| settings.nutrition.calculatorDialog | settings.nutrition.calculatorDialog | Dialog | src/features/settings/NutritionNorms.tsx | norm.calculatorTitle | Калькулятор целей; сохраняет только по явному применению | Диалог; только открытый экземпляр |
| settings.nutrition.manual | settings.nutrition.manual | Button | src/features/settings/NutritionNorms.tsx | norm.manualButton | Открывает settings.nutrition.manualDialog | Один видимый контрол |
| settings.nutrition.manualDialog | settings.nutrition.manualDialog | Dialog | src/features/settings/NutritionNorms.tsx | norm.manualTitle | Ручная настройка цели | Диалог; только открытый экземпляр |
| settings.theme.choose | settings.theme.choose | SegmentedControl | src/features/settings/ThemeSettings.tsx | theme.mode, theme.light, theme.dark, theme.schedule | Выбор темы | Один видимый контрол |
| shared.image.crop | shared.image.crop | Dialog | src/ui/ImageCropDialog.tsx | crop.title | Кадрирование и поворот фото; отмена сохраняет исходный файл | Диалог; только открытый экземпляр |
| shared.notice.action | shared.notice.action | IconButton | src/ui/notify.tsx | - | Выполняет действие уведомления с его semantic descriptor | Повторяемое видимое уведомление; подпись из descriptor |
| shared.notice.close | shared.notice.close | IconButton | src/ui/notify.tsx | notice.close | Закрывает конкретное уведомление | Повторяемое видимое уведомление |
| shared.operation.cancel | shared.operation.cancel | Button | src/ui/OperationFab.tsx | operation.cancel | Question перед отменой выбранного черновика | Повторяемый контрол строки операции |
| shared.operation.open | shared.operation.open | Button | src/ui/OperationFab.tsx | operation.count | Раскрывает незавершённые операции | Один видимый контрол |
| shared.operation.resume | shared.operation.resume | Button | src/ui/OperationFab.tsx | operation.resume | Возобновляет выбранную операцию | Повторяемый контрол строки операции |
| shared.question.cancel | shared.question.cancel | Button | src/ui/QuestionDialog.tsx | question.cancel | Отказ, безопасный начальный фокус | Подпись может переопределяться вызывающей операцией |
| shared.question.confirm | shared.question.confirm | Button | src/ui/QuestionDialog.tsx | question.confirm | Явное подтверждение; запись выполняет вызывающий use case | Подпись может переопределяться вызывающей операцией |
| shared.question.dialog | shared.question.dialog | Dialog | src/ui/QuestionDialog.tsx | - | Запрашивает подтверждение; заголовок и сообщение задаёт вызывающая операция | Один видимый контрол |
| sharing.dialog.commit | sharing.dialog.commit | Button | src/features/sharing/ShareDialog.tsx | qr.saving, qr.shared | Явное подтверждение передачи количества | Один видимый контрол |
| sharing.dialog.root | sharing.dialog.root | Dialog | src/features/sharing/ShareDialog.tsx | qr.shareTitle | QR-передача копии/выбранного количества | Диалог; только открытый экземпляр |
| sharing.dialog.show | sharing.dialog.show | Button | src/features/sharing/ShareDialog.tsx | qr.show | Генерирует QR без списания | Один видимый контрол |
| shopping.days.dialog | shopping.days.dialog | Dialog | src/features/shopping/Shopping.tsx | shopping.shoppingDays | Настройки дней закупок | Диалог; только открытый экземпляр |
| shopping.forecast.settings | shopping.forecast.settings | IconButton | src/features/shopping/Shopping.tsx | shopping.shoppingDays | Открывает shopping.days.dialog | Один видимый контрол |
| shopping.forecast.toggle | tour-shopping-plan | DisclosureButton | src/features/shopping/Shopping.tsx | shopping.plan | Раскрывает план закупок | Один видимый контрол |
| shopping.history.toggle | shopping.history.toggle | DisclosureButton | src/features/shopping/Shopping.tsx | shopping.stockHistory | Раскрывает дневную историю запасов | Один видимый контрол |
| shopping.purchase.open | tour-shopping-buy | Button | src/features/shopping/Shopping.tsx | shopping.addPurchase | Открывает shopping.receipt.dialog | Один видимый контрол |
| shopping.ready.actions | shopping.ready.actions | ActionMenu | src/features/shopping/ReadyStock.tsx | readyStock.actions | Меню списания, употребления и передачи | Повторяемый контрол в shopping.ready.card |
| shopping.ready.amount | shopping.ready.amount | Dialog | src/features/shopping/ReadyStock.tsx | readyStock.discardTitle, readyStock.eatTitle | Количество для списания/употребления и соответствующая проверка | Диалог; только открытый экземпляр |
| shopping.ready.card | ready-stock-card | Card | src/features/shopping/ReadyStock.tsx | - | Карточка готовой партии | Повторяемая партия; заголовок из снимка названия |
| shopping.ready.discard | shopping.ready.discard | MenuItem | src/features/shopping/ReadyStock.tsx | shopping.discard | Открывает shopping.ready.amount в режиме списания | Меню конкретной готовой партии |
| shopping.ready.eat | shopping.ready.eat | MenuItem | src/features/shopping/ReadyStock.tsx | readyStock.eat | Открывает shopping.ready.amount в режиме употребления | Меню конкретной готовой партии |
| shopping.ready.share | shopping.ready.share | MenuItem | src/features/shopping/ReadyStock.tsx | shopping.share | Открывает sharing.dialog.root | Меню конкретной готовой партии |
| shopping.ready.toggle | shopping.ready.toggle | DisclosureButton | src/features/shopping/ReadyStock.tsx | readyStock.title | Раскрывает готовые блюда/остатки порций | Один видимый контрол |
| shopping.receipt.import | shopping.receipt.import | IconButton | src/features/shopping/Shopping.tsx | shopping.receiptImport | Открывает scanner.receipt.dialog | Один видимый контрол |
| shopping.stock.adjust | shopping.stock.adjust | Dialog | src/features/shopping/Shopping.tsx | shopping.adjust | Редактирует остаток партии | Диалог; только открытый экземпляр |
| shopping.stock.group | stock-product-group | Disclosure | src/features/shopping/Shopping.tsx | - | Раскрывает партии товара | Повторяемая группа товара; заголовок из значения каталога |
| shopping.stock.toggle | shopping.stock.toggle | DisclosureButton | src/features/shopping/Shopping.tsx | shopping.available | Раскрывает группы запасов | Один видимый контрол |
