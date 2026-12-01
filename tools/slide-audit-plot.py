"""Plot traces from node tools/slide-audit.ts. Usage: python tools/slide-audit-plot.py [audit-dir]."""
import csv
import json
from pathlib import Path
import sys

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

folder = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("build/slide-audit")
report = json.loads((folder / "slide-audit.json").read_text())
lift_at = report["liftBeginsS"]
fig, (slip, path) = plt.subplots(1, 2, figsize=(11.2, 5.1), gridspec_kw={"width_ratios": [1.5, 1]})
fig.subplots_adjust(left=0.078, right=0.975, top=0.77, bottom=0.20, wspace=0.27)
colors = {"catch": "#176081", "hold": "#B94A35"}
labels = {"catch": "Поймать", "hold": "Удержать боком"}
slip.axvspan(1.55, lift_at, facecolor="#e5f0e6", zorder=0)
slip.axvline(lift_at, color="#596861", linestyle="--", lw=1)
slip.text(2.0, 32, "полный газ", color="#425a4d", fontsize=9)
slip.text(lift_at + 0.12, 32, "сброс газа", color="#43554d", fontsize=9)
for mode, color in colors.items():
    with (folder / f"coupe-{mode}.csv").open() as f:
        rows = [{key: float(value) for key, value in row.items()} for row in csv.DictReader(f)]
    times = [row["time_s"] for row in rows]
    # A negative body-frame lateral velocity in this right turn means the tail is moving out.
    body = [-row["body_sideslip_deg"] for row in rows]
    x = [row["x_m"] for row in rows]
    z = [row["z_m"] for row in rows]
    stroke = {"color": color, "lw": 2.5}
    slip.plot(times, body, label=labels[mode], **stroke)
    path.plot(x, z, **stroke)
    at_lift = min(range(len(rows)), key=lambda i: abs(times[i] - lift_at))
    path.scatter(x[at_lift], z[at_lift], s=45, color="white", edgecolor=color, linewidth=1.9, zorder=3)
    path.scatter(x[-1], z[-1], s=32, color=color, zorder=3)

slip.set(xlim=(0, report["trialSeconds"]), ylim=(-5, 35.5), xlabel="Время, с", ylabel="Угол заноса, °")
slip.legend(loc="upper right", bbox_to_anchor=(1, 0.81), frameon=False)
path.set_aspect("equal", adjustable="box")
path.set(xlim=(-4, 85), ylim=(-5, 142), xlabel="Вперёд от старта, м", ylabel="Вправо от старта, м")
path.text(2, 3, "старт", color="#48534f", fontsize=9)
for ax in (slip, path):
    ax.spines[["top", "right"]].set_visible(False)
    ax.grid(color="#a5b0ab", alpha=0.23)
fig.text(0.078, 0.925, "Один поворот на учебном купе", size=20, weight="bold", color="#172829")
fig.text(0.078, 0.853, "Одинаковые команды руля и газа, вход на 50 км/ч, сухой асфальт", size=11.5)
fig.text(0.078, 0.055, "Угол показывает, насколько нос разошёлся с направлением движения. На плане кружком отмечен сброс газа.", size=9)
fig.savefig(folder / "powered-slide.png", dpi=170, facecolor="white")
