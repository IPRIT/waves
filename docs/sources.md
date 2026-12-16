# Waveorbis · данные и ограничения

## Волны

[Open-Meteo Marine](https://open-meteo.com/en/docs/marine-weather-api) даёт морские параметры, [Open-Meteo Weather](https://open-meteo.com/en/docs) — погоду. Локальная модель учитывает направление, уклон, прикрытие островами, изменение скорости, рефракцию, прилив и ветер. Прогнозные квантили и высота отдельной волны описывают разные вещи. В интерфейсе показана медианная оценка значительной высоты у пляжа. [Пояснение NWS о значительной высоте](https://www.weather.gov/mfl/waves).

Рендер использует эту оценку для настройки серии волн. На Пхукете к форме гребней при обрушении применяется визуальная поправка по периоду и уклону. В штиль и при штормовых настройках она равна нулю. Прогнозные числа и рекомендации от неё не зависят. Оценка наката опирается на [Stockdon et al.](https://pubs.usgs.gov/publication/70030520). Для движения кромки по песку использовано приближение с начальной скоростью и торможением на склоне. Такой подход к моделированию наката описывают [Hughes и Baldock](https://agupubs.onlinelibrary.wiley.com/doi/full/10.1029/2003JC002213). Коэффициенты визуализации не калибровались по местным наблюдениям. Экстремальные настройки служат для проверки рендера. При 18 м и запрошенных 3 с расчёт поднимает период до 13,125 с для ограничения крутизны.

[Виртуальный датчик](checks/surf-render.json) записывает смещение вершины водной сетки у расчётного обрушения каждые 0,05 с в течение шести минут. Фаза задаёт время хода фронта. Эти измерения проверяют согласованность графики с моделью. Внешние проверки [волн в открытом море](checks/offshore.json) и [уровня воды](checks/tide-gauge.json) не дают точности конкретного заплеска на пляже. Для сравнения использованы [NOAA CoastWatch](https://coastwatch.noaa.gov/cwn/products/along-track-significant-wave-height-wind-speed-and-sea-level-anomaly-multiple-altimeters.html), [Open-Meteo Previous Runs](https://open-meteo.com/en/docs/previous-runs-api) и [UHSLC](https://uhslc.soest.hawaii.edu/data/).

## География

Контуры берегов, дорог и строений построены по данным © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. Обзорные слои используют [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/), [ESA WorldCover](https://esa-worldcover.org/en/data-access), [NASA Blue Marble](https://earthobservatory.nasa.gov/features/BlueMarble) и [ETOPO](https://www.ncei.noaa.gov/products/etopo-global-relief-model). Спутниковая подложка в онлайн-режиме и проверка [зон лежаков](loungers.md) используют [Esri World Imagery](https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer).

Для низких участков использованы интерполированные и обрезанные фрагменты [DeltaDTM v1.1, Pronk et al.](https://doi.org/10.4121/21997565.v4), CC BY 4.0, [описание метода](https://www.nature.com/articles/s41597-024-03091-9). DeltaDTM is produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.

Шаг сетки рендера не показывает точность карты высот. Склоны дна у скал, выступ Януи, проход воды через косу, насыпи, камни и зоны установки мебели смоделированы. Точные ямы и сезонные изменения требуют местных промеров. Положение судов условное. Приложение не определяет безопасность купания.

## Материалы

[Poly Haven](https://polyhaven.com) и [Mint](https://mint.gg/free-3d-models/) — исходные материалы и модели CC0. Геометрия судов генерируется в сцене. [Текстуры пены и листвы](texture-prompts.md).
