# Московские фасады и подъезды

Исходная сборка — [21036de](https://github.com/depthd/newlifeboon/commit/21036debdad71560d4ba788b5479c33c44742e51). Сборка с правками — [5870cb1](https://github.com/depthd/newlifeboon/commit/5870cb1fd107f0428840916f12daf6bc102e39e3).

## Первичные источники

- **Чистопрудный бульвар, 14, строение 3.** В фотофиксации обследования видны узкие и широкие группы окон на главном фасаде, более спокойный кирпичный двор и деревянный парадный вход с арочной фрамугой. В генераторе применены группировка окон по вертикальным осям и выступающие подоконники со стороны улицы, сдержанная отделка и прямая перемычка со двора. [Главный фасад, фото 1–2](https://www.mos.ru/upload/documents/files/5767/AKTGIKEsprilChistoprydnii14str3FKR3Chistoprydnii14str3FKR3.pdf#page=37) · [Двор, фото 4](https://www.mos.ru/upload/documents/files/5767/AKTGIKEsprilChistoprydnii14str3FKR3Chistoprydnii14str3FKR3.pdf#page=38) · [Подъезд, фото 5](https://www.mos.ru/upload/documents/files/5767/AKTGIKEsprilChistoprydnii14str3FKR3Chistoprydnii14str3FKR3.pdf#page=39)
- **П-44 и Нижняя Первомайская, 59.** На обмерных фасадах Москомархитектуры видны повторяемые секции, закрытые торцы и вертикали остеклённых лоджий. На съёмке подъезда читаются самостоятельный козырёк, облицовка и твёрдая площадка перед стальной дверью. В игре лестничные окна теперь выстроены над настоящими дверями. Между лестницами повторяются жилые окна и вертикали лоджий. У ранних панельных домов есть более лёгкий козырёк. [Альбом Москомархитектуры, фото и чертежи П-44](https://www.mos.ru/upload/documents/files/5717/Aktualizatsiya_Alboma_koloristiki_MKA_itog.pdf#page=69) · [Фотография подъезда, lana1501](https://lori.ru/53850109)
- **ЗИЛАРТ, улица Архитектора Щусева, 5к2.** На фотографиях реализованного здания BUROWHITE со двора видны парные окна в кирпичной сетке, протяжённый первый этаж и отдельный вход со стороны пешеходной дорожки. В соседнем корпусе Wowhaus ритм задают вертикальные пилоны и остекление у тротуара. В игре один корпус сохраняет выбранную схему по секциям. Три схемы дают обычные или сгруппированные проёмы, вертикальные простенки либо горизонтальные межэтажные полосы. [BUROWHITE, фотографии Даниила Анненкова](https://burowhite.com/zilart) · [Wowhaus, фотографии и описание реализованного корпуса](https://wowhaus.ru/project/zilart-moskva)

## Наблюдения в игре

- На Литейной улице по одной линии застройки соседствуют разные дома. В исходной сборке большая часть окон каждого фасада шла с одним шагом, а подъезд отличался почти только дверью. Новый уличный фасад объединяет соседние оконные оси. Дворовый фасад сохраняет более ровный шаг. Оконная сетка учитывает место под таблички улицы и номера дома.
- На панельном доме лестничное окно могло оказаться на ближайшей оси оконной сетки сбоку от двери. Теперь лестничная вертикаль центрируется по фактической двери, а оконные ряды отмеряются между соседними лестницами. Глухие торцы сохраняются.
- В ЖК остеклённый вестибюль уже задавал масштаб при подходе, но верхние окна и повторяющиеся балконы слабо отличали секции. Различие теперь видно с уровня глаз по простенкам, группам окон и линии первого этажа.
- У дверей, стоящих на краю дворовой дорожки, мощение шириной 1,45 м выглядело как тропа до самой стены. У стены оно расширяется по типу дома и стыкуется с прежней дорожкой шириной 1,45 м на прежней отметке. Номер на входе совпадает с номером в карте и квартирной ведомости.

## Кадры до и после

Все кадры сняты в обычной игре на Mesa llvmpipe из одних и тех же игровых мест при размере окна 1200×760. Для общего плана персонаж отходит от двери назад и поворачивается на тот же угол в обеих сборках. Кадры рядом с дверью показывают детали с исходной позиции. Полные версии открываются по нажатию.

| Место и seed | До | После |
| --- | --- | --- |
| Улица в центре · 3270427717 | [![Улица в центре до](before/center-street-facade.jpg)](before/center-street-facade.jpg) [Деталь](before/center-street-door.jpg) | [![Улица в центре после](after/center-street-facade.jpg)](after/center-street-facade.jpg) [Деталь](after/center-street-door.jpg) |
| Двор в центре · 31492487 | [![Двор в центре до](before/center-court-facade.jpg)](before/center-court-facade.jpg) [Деталь](before/center-court-door.jpg) | [![Двор в центре после](after/center-court-facade.jpg)](after/center-court-facade.jpg) [Деталь](after/center-court-door.jpg) |
| Панельный дом · 3974987321 | [![Панельный дом до](before/panel-heldout-facade.jpg)](before/panel-heldout-facade.jpg) [Деталь](before/panel-heldout-door.jpg) | [![Панельный дом после](after/panel-heldout-facade.jpg)](after/panel-heldout-facade.jpg) [Деталь](after/panel-heldout-door.jpg) |
| Панельные секции · 44 | [![Панельные секции до](before/panel-series-facade.jpg)](before/panel-series-facade.jpg) [Деталь](before/panel-series-door.jpg) | [![Панельные секции после](after/panel-series-facade.jpg)](after/panel-series-facade.jpg) [Деталь](after/panel-series-door.jpg) |
| Подъезд ЖК · 306050186 | [![Подъезд ЖК до](before/estate-heldout-facade.jpg)](before/estate-heldout-facade.jpg) [Деталь](before/estate-heldout-door.jpg) | [![Подъезд ЖК после](after/estate-heldout-facade.jpg)](after/estate-heldout-facade.jpg) [Деталь](after/estate-heldout-door.jpg) |
| Секции ЖК · 44 | [![Секции ЖК до](before/estate-sections-facade.jpg)](before/estate-sections-facade.jpg) [Деталь](before/estate-sections-door.jpg) | [![Секции ЖК после](after/estate-sections-facade.jpg)](after/estate-sections-facade.jpg) [Деталь](after/estate-sections-door.jpg) |

Позиции у дверей совпали, отклонение общих планов составило до 6,5 см. Журналы записывают положение, угол камеры и текущий масштаб рендера. [Манипуляции камерой и сравнение кадров](comparison.json) · [Журнал до](before/captures.json) · [Журнал после](after/captures.json)

## Измерения

Проверены пять фиксированных seed, включая три контрольных города из прошлой съёмки, и два seed, добавленных для независимой проверки — 117640133 и 2657470198. Сравнение контрольных сумм подтвердило идентичность контуров, этажности, дверей, графа подходов, мест на карте, адресов и коммерческих помещений на всех семи seed. [Измерения по городам](measurement.json)

| Тип жилой застройки | Проверено и расширено подходов | Ширина мощения у стены |
| --- | ---: | ---: |
| Исторические кварталы | 2 294 | 1,82 м |
| Микрорайоны | 5 987 | 2,10 м |
| Современные ЖК | 1 749 | 2,44 м |

У 1 179 входов исторических кварталов, обращённых к ближайшему краю тротуара, расстояние от двери до этого края составило 0,04–4,09 м. Суммарно 90 270 точек на площадках проверены на выход за стену. Отдельная браузерная проверка построила 1 740 порогов с учётом реального мощения на seed 44. Максимальный подъём над отметкой центра двери составил 12,6 см. Край подхода стыкуется с дорожкой с перепадом 1 см. В синтетическом примере совпали обе оси дверей и лестничных окон, жилые двери получили номера 1 и 2 при наличии публичной двери между ними, а таблички адреса попали на сплошной простенок.

Клавиша F открыла подъезд №2 в каждом из трёх типов застройки. Проверка квартирных номеров на seed 44 дополнительно открыла подъезд через карту и поднялась на второй этаж. В обеих сфотографированных здесь сборках на seed 31492487 отсутствовала табличка «КВ. 16–24». [Причина, исправление и кадры из подъезда](../moscow-entrance-directory/README.md)

Замер группы city-facades на четырёх городах дал на 17–22% больше треугольников. Число фасадных мешей в каждой паре совпало и составило от 580 до 609 на город. Журналы кадров включают периодический проход расчёта теней. [Геометрия по материалам и городам](geometry-cost.json)

## Повторение

Из корня проекта на Node 24. Chromium задаётся через CHROMIUM_PATH.

~~~sh
npm ci
npm run build
npm run moscow
CHROMIUM_PATH=/usr/bin/chromium node tools/moscow-facade-fronts.mjs
git worktree add --detach /tmp/moscow-architecture-base 21036debdad71560d4ba788b5479c33c44742e51
node tools/moscow-architecture-audit.mjs /tmp/moscow-architecture-base
~~~

Для съёмки поднять две статические сборки. Значение VITE_BUILD указывает полный SHA, который игра показывает в журнале снимков. Для Mesa использовать системный Chromium, доступный X11-дисплей и LIBGL_ALWAYS_SOFTWARE=1.

~~~sh
(cd /tmp/moscow-architecture-base && npm ci && VITE_BUILD="$(git rev-parse HEAD)" npm run build)
git worktree add --detach /tmp/moscow-architecture-after 5870cb1fd107f0428840916f12daf6bc102e39e3
(cd /tmp/moscow-architecture-after && npm ci && VITE_BUILD="$(git rev-parse HEAD)" npm run build)
python3 -m http.server 4188 --directory /tmp/moscow-architecture-base/dist &
python3 -m http.server 4192 --directory /tmp/moscow-architecture-after/dist &
~~~

~~~sh
MOSCOW_REVIEW_MESA=1 CHROMIUM_PATH=/usr/bin/chromium \
  node tools/moscow-architecture-review.mjs http://127.0.0.1:4188/ /tmp/moscow-before
MOSCOW_REVIEW_MESA=1 CHROMIUM_PATH=/usr/bin/chromium \
  node tools/moscow-architecture-review.mjs http://127.0.0.1:4192/ /tmp/moscow-after
CHROMIUM_PATH=/usr/bin/chromium \
  node tools/moscow-flat-numbers-browser.mjs http://127.0.0.1:4192/
~~~

Проверка охватывает процедурные типы, выбранные семена и фасады с уровня глаз. Схемы передают общие приёмы из московских примеров. Метрики площадок описывают мощение и работу существующих маршрутов. Наклон площадок определяет рельеф города.
