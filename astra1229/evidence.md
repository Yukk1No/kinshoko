# 查找记录

64 个步骤，71 次查找相关 IPC 记录。逐步比较原版与原型的入参、回包、焦点类型和名称、窗口、顶栏文字、分组按下状态。

高度按原版 / 原型。无请求沿用之前的结果，换页后从全部开始。只列样例编号，完整值见 steps.json。

|步骤|窗口|本步发出的条件（任一用逗号，组间用 &，! 排除，~ 相近）|返回样例 ID|焦点|展开高度 px|
|---|---|---|---|---|---|
|start|1440×900|全部|1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24|DIV k-popup k-groups-pop|323 / 323|
|single|1440×900|(1~16,2,3,4,5,6,7,8,9,10,11,12)|1 2 3 4 5 6 7 8 9 10 11 12 13 16 17 21 22 23 24|BUTTON group-any|323 / 323|
|both|1440×900|(1~16,2,3,4,5,6,7,8,9,10,11,12) & (1~16,2,17)|1 2 3 16 17 21 22 23 24|BUTTON group-any|323 / 323|
|onlyB|1440×900|(1~16,2,17)|1 2 3 16 17 18 20 21 22 23 24|BUTTON group-any|323 / 323|
|BA|1440×900|(1~16,2,17) & (1~16,2,3,4,5,6,7,8,9,10,11,12)|1 2 3 16 17 21 22 23 24|BUTTON group-any|323 / 323|
|sharedRemoved|1440×900|(2,17) & (2,3,4,5,6,7,8,9,10,11,12)|1 3 22 23 24|BUTTON k-token is-28 is-surface is-pick|323 / 323|
|return|1440×900|无||BUTTON k-groups-btn|– / –|
|tab|1440×900|全部|1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24|BUTTON group-any|323 / 323|
|keyAny|1440×900|(1~16,2,3,4,5,6,7,8,9,10,11,12)|1 2 3 4 5 6 7 8 9 10 11 12 13 16 17 21 22 23 24|BUTTON group-any|323 / 323|
|keyBack|1440×900|无||BUTTON k-groups-btn|– / –|
|desktop|1440×900|无||BUTTON k-token-action is-20 is-condition-action|82 / 83|
|exclude|1440×900|!(1~16,2,3,4,5,6,7,8,9,10,11,12)|14 15 18 19 20|BODY|– / –|
|repeatEnter|1440×900|无||BODY|– / –|
|excludedOpen|1440×900|无||BUTTON k-token-action is-20 is-condition-action|82 / 103|
|include|1440×900|(1~16,2,3,4,5,6,7,8,9,10,11,12)|1 2 3 4 5 6 7 8 9 10 11 12 13 16 17 21 22 23 24|BODY|– / –|
|moreBack|1440×900|无||BODY|– / –|
|exact|1440×900|(1,2,3,4,5,6,7,8,9,10,11,12)|1 2 3 4 5 6 7 8 9 10 11 12 13 21 22 23 24|BUTTON k-exact|– / –|
|exactOpen|1440×900|无||BUTTON k-token-action is-20 is-condition-action|82 / 83|
|approx|1440×900|(1~16,2,3,4,5,6,7,8,9,10,11,12)|1 2 3 4 5 6 7 8 9 10 11 12 13 16 17 21 22 23 24|BUTTON k-exact|– / –|
|removed|1440×900|全部|1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24|INPUT|– / –|
|undo|1440×900|无||INPUT|– / –|
|restore|1440×900|(1~16,2,3,4,5,6,7,8,9,10,11,12)|1 2 3 4 5 6 7 8 9 10 11 12 13 16 17 21 22 23 24|BUTTON group-any|323 / 323|
|addB|1440×900|(1~16,2,3,4,5,6,7,8,9,10,11,12) & (1~16,2,17)|1 2 3 16 17 21 22 23 24|BUTTON group-any|323 / 323|
|homonym|1440×900|(1~16,2,3,4,5,6,7,8,9,10,11,12) & (1~16,2,17) & (15)|21|BUTTON k-token is-28 is-surface is-pick is-on|323 / 323|
|negative|1440×900|(1~16,2,3,4,5,6,7,8,9,10,11,12) & (1~16,2,17) & (15) & !(14)|21|BUTTON k-token is-28 is-surface is-pick is-neg|323 / 323|
|four|1440×900|无||BUTTON k-groups-btn|– / –|
|narrow|640×480|无||INPUT|– / –|
|mixed|640×480|无||BUTTON k-token-action is-20 is-condition-action|150 / 178|
|narrowBack|640×480|无||BUTTON search-more-btn|– / –|
|foldBack|640×480|无||BUTTON search-find|– / –|
|ctrlF|640×480|无||INPUT|– / –|
|removeA|1100×600|(1~16,2,17) & (15) & !(14)|21|BUTTON group-any|357 / 357|
|removeB|1100×600|(15) & !(14)|14 15 21|BUTTON group-any|357 / 357|
|removeC|1100×600|!(14)|1 2 4 6 7 8 9 10 11 12 13 14 15 16 17 18 21 22 24|BUTTON k-token is-28 is-surface is-pick|357 / 357|
|removeNegative|1100×600|全部|1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24|BUTTON k-token is-28 is-surface is-pick|357 / 357|
|light|1100×600|(13)|1 4 14 16 20 21 22|BUTTON k-token is-28 is-surface is-pick is-on|357 / 357|
|or|1100×600|(13,14)|1 3 4 5 14 16 19 20 21 22 23|BUTTON k-token is-28 is-surface is-pick is-on|357 / 357|
|pair|640×480|无||BUTTON k-token-action is-20 is-condition-action|42 / 42|
|outside|640×480|无||DIV card|– / –|
|englishA|1080×600|全部 → (1~16,2,3,4,5,6,7,8,9,10,11,12)|1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 → 1 2 3 4 5 6 7 8 9 10 11 12 13 16 17 21 22 23 24|BUTTON group-any|480 / 480|
|englishB|1080×600|(1~16,2,3,4,5,6,7,8,9,10,11,12) & (1~16,2,17)|1 2 3 16 17 21 22 23 24|BUTTON group-any|480 / 480|
|night|800×480|无||BUTTON k-token-action is-20 is-condition-action|156 / 204|
|englishRemaining|1080×600|(1~16,2,17)|1 2 3 16 17 18 20 21 22 23 24|BUTTON group-any|480 / 480|
|darkPicker|1080×600|全部 → (1~16,2,3,4,5,6,7,8,9,10,11,12)|1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 → 1 2 3 4 5 6 7 8 9 10 11 12 13 16 17 21 22 23 24|BUTTON group-any|391 / 391|
|dark|640×480|无||BUTTON k-token-action is-20 is-condition-action|82 / 83|
|pending|1280×720|全部|1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24|DIV k-popup k-groups-pop|93 / 93|
|loaded|1280×720|无||DIV k-popup k-groups-pop|323 / 323|
|pendingBack|1280×720|无||BUTTON k-groups-btn|– / –|
|empty|1280×720|全部|1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24|DIV k-popup k-groups-pop|93 / 93|
|emptyBack|1280×720|无||BUTTON k-groups-btn|– / –|
|error|1280×720|全部|1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24|DIV k-popup k-groups-pop|93 / 93|
|errorBack|1280×720|无||BUTTON k-groups-btn|– / –|
|extra/initial|1440×900|全部|1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24|DIV k-popup k-groups-pop|323 / 323|
|extra/resolving|1440×900|仅解析||BUTTON group-any|323 / 323|
|extra/failure|1440×900|无||BUTTON k-groups-btn|– / –|
|extra/recovered|1440×900|(1~16,2,3,4,5,6,7,8,9,10,11,12)|1 2 3 4 5 6 7 8 9 10 11 12 13 16 17 21 22 23 24|BODY|– / –|
|extra/negativeA|1440×900|!(1~16,2,3,4,5,6,7,8,9,10,11,12)|14 15 18 19 20|BODY|– / –|
|extra/contradiction|1440×900|!(1~16,2,3,4,5,6,7,8,9,10,11,12) & (1~16,2,3,4,5,6,7,8,9,10,11,12)|∅|BUTTON group-any|323 / 323|
|extra/inspectZero|1440×900|无||BUTTON k-token-action is-20 is-condition-action|156 / 204|
|extra/removePositive|1440×900|!(1~16,2,3,4,5,6,7,8,9,10,11,12)|14 15 18 19 20|BUTTON group-any|323 / 323|
|extra/clear|1440×900|全部|1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24|INPUT|– / –|
|extra/double|1440×900|仅解析||BUTTON group-any|323 / 323|
|extra/twoItems|640×480|(13) → (13,14)|1 4 14 16 20 21 22 → 1 3 4 5 14 16 19 20 21 22 23|BUTTON k-token-action is-20 is-condition-action|42 / 42|
|extra/back|640×480|无||BUTTON search-more-btn|– / –|
