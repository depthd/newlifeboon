"""Plot measured cross-sections exported by tools/terrain-review.ts --profiles=FILE."""
import csv
import sys
from collections import defaultdict

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

sections = defaultdict(list)
with open(sys.argv[1], newline="", encoding="utf-8") as source:
    for row in csv.DictReader(source):
        sections[row["pass"]].append((float(row["offset_m"]), float(row["displacement_cm"])))

fig, axes = plt.subplots(3, 1, figsize=(9.0, 7.8), sharex=True, constrained_layout=True)
panels = [
    ("Мокрая глина, сечение X = 43 м", [
        ("clay-second", "Повторный", "#173e50", "-", 3.2),
        ("clay-first", "Первый", "#bb5c24", "--", 1.8),
        ("neighbour-after", "Соседняя после проезда", "#ba6219", ":", 1.6),
        ("neighbour-before", "Соседняя до проезда", "#6a7269", "--", 1.2),
    ]),
    ("Снег и плотный грунт, сечение X = 44 м", [
        ("snow-loose", "Рыхлый снег", "#357989", "-", 2.4),
        ("snow-packed", "Укатанный снег", "#39679a", "--", 2),
        ("dirt", "Плотный грунт", "#8d5b39", ":", 2),
    ]),
    ("Брод глубиной 18 см, сечение дна X = 48 м", [
        ("water-clay-0.18", "Глинистое дно", "#855637", "-", 2.4),
        ("water-rock-0.18", "Каменное дно", "#426e7e", "--", 2),
    ]),
]
for axis, (title, lines) in zip(axes, panels):
    axis.axhline(0, color="#a8aca7", linewidth=.7)
    for name, label, colour, style, width in lines:
        offset, height = zip(*sections[name])
        axis.plot(offset, height, style, c=colour, lw=width, label=label)
    axis.set_title(title, fontsize=11, loc="left")
    axis.set_ylabel("Смещение, см")
    axis.grid(axis="y", alpha=.22)
    axis.spines[["top", "right"]].set_visible(False)
    axis.legend(loc="lower center", fontsize=8, ncol=2, frameon=False)
axes[-1].set_xlabel("Поперечное расстояние от оси выбранной полосы, м")
fig.savefig(sys.argv[2], dpi=155)
