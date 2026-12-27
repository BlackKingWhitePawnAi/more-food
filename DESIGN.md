# More Food — дизайн (D01)

Светлая визуальная система Material 3 с энергичными зелёным и жёлтым акцентами. Не вводим внешние шрифты, UI-библиотеки или сети. Apple-first системный стек: `-apple-system, BlinkMacSystemFont, system-ui, "Segoe UI", sans-serif`.

## Семантические токены
| Роль | Цвет |
|---|---|
| primary / on-primary | #2D7A40 / #FFFFFF |
| primary-container / on-primary-container | #D8F5C2 / #182B1B |
| secondary / on-secondary | #FFD747 / #182B1B |
| secondary-container / on-secondary-container | #FFF3B5 / #633C00 |
| surface / on-surface | #FFFDF5 / #182B1B |
| surface-container / low | #F3F5E9 / #FAFAF1 |
| on-surface-variant | #52664E |
| outline / outline-variant | #73836B / #D5DDCE |
| error / on-error | #BA1A1A / #FFFFFF |
| error-container / on-error-container | #FFDAD6 / #410002 |
| inverse-surface / inverse-on-surface | #253629 / #FFFDF5 |

Используйте CSS custom properties с одинаковыми именами через дефис, не произвольные hex в компонентах. Старые `--accent`, `--canvas`, `--ink` и др. пока алиасы; переносим экраны последующими PR.

## Компоненты и поведение

- Сетка 4/8 px; карточки 16 px, диалоги 28 px, чипы/кнопки — pill. Основные действия зелёные, жёлтый — акцент или вторичная ценность, не предупреждение об ошибке. Состояния обозначаем текстом и иконкой, не только цветом.
- Карточки отделяются от фона мягкой тенью `--shadow-1`, диалоги используют `--shadow-2`; не рисуем рамку по периметру обычной карточки. Вложенные группы полей и превью отделяем оттенком `--surface-container`, без каскада теней. Контуры полей, фокус, ошибки и выделение сохраняются.
- `src/ui/components.tsx`: Button (primary/secondary/tonal/text/danger, optional IconName), IconButton (обязательный label), Card, Badge (neutral/success/info/error), Chip (aria-pressed), Field (явная label/control связь, hint/error через aria-describedby и aria-invalid; передать один input/select/textarea). Нажимаемая зона ≥48px, визуальный pill около 38px; поля не ниже 48px, текст поля 16px. React/CSS Modules, SVG Icon, без нового пакета.
- `useNotify()` → `notify(message, 'success'|'info'|'error')`: один видимый snackbar из очереди (повтор одинакового текста и типа игнорируется, ошибки приоритетны), 4.5 с для успеха/информации (таймер приостанавливается на hover/focus); ошибка остаётся до закрытия. role=status/alert; единственный portal host перемещается в актуальный верхний native modal (порядок открытия, а не DOM), постоянные aria-live области не перемонтируются; визуальный текст скрыт от скринридера, чтобы не повторять сообщение. Критические ошибки всё равно рядом с полем/формой, не только уведомление. Не отправлять уведомления на каждый ввод.
- Фокус 2px + отступ, клавиатурное управление и `prefers-reduced-motion`. Не убирать подтверждения удаления, неизвестные поля КБЖУ или проверки количеств ради компактности.
- <600px — bottom bar с 4 разделами и safe area; 600–839px — rail с подписями; ≥840px — расширенная боковая навигация. Настройки отдельно. Активный раздел имеет aria-current и зелёный pill.

## Следующие PR
- D02: Рацион/закупки/остатки, плотные карточки и календарь.
- D03: Рецепты/каталог, конструктор, импорт, фильтры и карточки.
- D04: OCR/сканер/настройки; диалоги, подтверждения, snackbar, финальные тесты.

D01 меняет оболочку и общие примитивы, не бизнес-логику, IndexedDB, PWA, фоновые процессы или правила расчёта продуктов.
