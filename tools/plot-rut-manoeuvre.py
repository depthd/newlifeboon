"""python3 tools/plot-rut-manoeuvre.py measurements.json figure.png"""
import json
import sys
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.ticker import MultipleLocator

with open(sys.argv[1], encoding="utf-8") as source:
    data = json.load(source)
turn, straight = (data["runs"][k] for k in ("turn", "straight"))
z, x_station = data["zGrid"], data["sectionX"]
entry = turn["entry"]
clay, blue, grey = "#9c452c", "#216780", "#52615d"
fig = plt.figure(figsize=(12.2, 8.3), constrained_layout=True)
grid = fig.add_gridspec(2, 2, height_ratios=[1.05, 1])
plan, section, speed = fig.add_subplot(grid[0, :]), fig.add_subplot(grid[1, 0]), fig.add_subplot(grid[1, 1])
for ax in (plan, section, speed):
    ax.spines[["top", "right"]].set_visible(False)
    ax.grid(color="#e0e6e3", linewidth=0.7)
    ax.set_axisbelow(True)
fig.suptitle("Одинаковый вход Нивы в мокрую колею", fontsize=20, fontweight="bold")
plan.set_title("Траектория центра машины после появления нагрузки на стенку", loc="left")
for run, color, label in ((straight, blue, "Руль прямо, газ 85%"), (turn, clay, "Поворот в колее и выравнивание")):
    travel = [p for p in run["trace"] if p["x"] >= 47]
    plan.plot([p["x"] for p in travel], [p["z"] for p in travel], color=color, lw=2.3, label=label)
    after = [p for p in travel if p["t"] >= entry["timeS"]]
    speed.plot([p["t"] - entry["timeS"] for p in after], [p["rear"] for p in after], lw=2.1, color=color)
plan.axvline(x_station, color=grey, ls=":", lw=1.2)
plan.text(x_station + 0.2, -13.1, "Сечение X = 56 м", color=grey, fontsize=9)
plan.scatter([entry["x"]], [entry["z"]], marker="o", s=45, c="#1b2926", zorder=5)
plan.annotate("Нагрузка на стенку", (entry["x"], entry["z"]), xytext=(47.5, -8.3),
              arrowprops=dict(arrowstyle="->", color=grey), fontsize=9)
plan.set(xlabel="X, м", ylabel="Z, м", xlim=(47, 78), ylim=(-14.5, -3.2))
plan.legend(loc="lower left", bbox_to_anchor=(0.30, 0.01), frameon=False, ncol=2)
section.set_title("Профиль при X = 56 м", loc="left")
section.plot(z, [100 * y for y in turn["before"]], color=grey, ls="--", label="До проезда")
section.plot(z, [100 * y for y in turn["after"]], color=clay, lw=2.4, label="После проезда с рулением")
section.plot(z[::3], [100 * y for y in turn["unloaded"][::3]], ls="none", marker="o", mfc="white",
             mec=blue, markersize=4, label="Без местной нагрузки")
section.axhline(-10, color=grey, lw=0.7, ls=":")
lo, hi = turn["wallAfterZ"], turn["wallBeforeZ"]
section.annotate("", (hi, -10), (lo, -10), arrowprops=dict(arrowstyle="<->", color="#182522"))
delta = f"{100 * (hi-lo):.1f}".replace(".", ",")
section.text((hi+lo)/2, -9.0, delta+" см", ha="center", fontsize=9)
section.set(xlim=(-7.4, -5.8), ylim=(-21, -2.0), xlabel="Z, м", ylabel="Высота поверхности, см")
section.legend(loc="lower left", framealpha=0.95, fontsize=9)
speed.set_title("Боковая скорость задней оси", loc="left")
speed.set(xlabel="Время после контакта, с", ylabel="Скорость поперёк кузова, м/с")
speed.axhline(0, color=grey, lw=0.9)
speed.xaxis.set_major_locator(MultipleLocator(1))
speed.text(0.98, 0.97, "Знак задаёт направление", ha="right", va="top", fontsize=9, color=grey, transform=speed.transAxes)
fig.savefig(sys.argv[2], dpi=135)
