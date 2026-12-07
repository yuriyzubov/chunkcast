"""The two figures of step 1 (docs/design.md), from out/step1.json:

* fig1_time_vs_sigma.png: the time for one chunk against sigma, for options a, b and c.
* fig2_parts.png: where b's and c's time goes, at sigma 1 and 16.

Run: uv run --with matplotlib python bench/plot.py
"""

import json
import statistics as st
from pathlib import Path

import matplotlib.pyplot as plt

HERE = Path(__file__).resolve().parent
OUT = HERE / "out"
SERIES = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac"]  # categorical slots 1-5, fixed order
TEXT, MUTED, GRID = "#1a1a1a", "#6b6b6b", "#e6e6e6"
LABELS = {
    "a": "a. Pyodide alone (scipy, CPU)",
    "b": "b. Pyodide + GPU shader (option 4)",
    "c": "c. GPU shader alone (option 2)",
}
MARKERS = {"a": "o", "b": "s", "c": "^"}


def source(d: dict) -> str:
    gpu = " ".join(v for v in d["gpu"].values() if v) or "unnamed GPU"
    chrome = next((t for t in d["browser"].split() if t.startswith("Chrome/")), "browser")
    return (f"Data: bench/out/step1.json, {d['date'][:10]}. GPU: {gpu}, {chrome.replace('/', ' ')}, "
            f"Pyodide {d['pyodide']}. Chunk {d['chunk']}³ {d['dtype']} with a halo of "
            f"4 sigma, {d['repeats']} runs per point after {d['warmup']} warm-up runs.")


def style(ax):
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)
    for side in ("left", "bottom"):
        ax.spines[side].set_color(MUTED)
    ax.tick_params(colors=MUTED, labelcolor=TEXT)
    ax.grid(True, color=GRID, linewidth=0.8)
    ax.set_axisbelow(True)


def fig1(d: dict):
    fig, ax = plt.subplots(figsize=(9, 5.6), dpi=150)
    style(ax)
    for i, opt in enumerate("abc"):
        pts = sorted((p for p in d["points"] if p["option"] == opt), key=lambda p: p["sigma"])
        x = [p["sigma"] for p in pts]
        med = [st.median(p["runs_ms"]) for p in pts]
        lo = [m - min(p["runs_ms"]) for m, p in zip(med, pts)]
        hi = [max(p["runs_ms"]) - m for m, p in zip(med, pts)]
        ax.errorbar(x, med, yerr=[lo, hi], color=SERIES[i], linewidth=2, marker=MARKERS[opt],
                    markersize=7, markeredgecolor="white", markeredgewidth=1.2, capsize=3,
                    label=LABELS[opt], zorder=3 + i)
        # direct label at the right end; b above its line, c below (they lie close together)
        dy = {"a": 0, "b": 6, "c": -12}[opt]
        ax.annotate(f"{opt}: {med[-1]:.0f} ms" if opt == "a" else f"{opt}: {med[-1]:.1f} ms", (x[-1], med[-1]), xytext=(10, dy),
                    textcoords="offset points", va="center", color=TEXT, fontsize=10)
    ax.set_xscale("log", base=2)
    ax.set_yscale("log")
    ax.set_xticks([0.5, 1, 2, 4, 8, 16], ["0.5", "1", "2", "4", "8", "16"])
    ax.set_xlim(0.4, 30)
    ax.set_xlabel("sigma of the Gaussian, voxels (log scale)  →  heavier kernel", color=TEXT)
    ax.set_ylabel("time for one chunk, ms (log scale)  ↓ lower is better", color=TEXT)
    ax.legend(loc="upper left", frameon=False, labelcolor=TEXT)
    fig.suptitle("Is the GPU faster than Pyodide for one chunk, and does Python cost much on top of the GPU?",
                 x=0.02, ha="left", fontsize=12.5, color=TEXT)
    ax.set_title("Median of 10 runs; bars from the fastest run to the slowest. " + source(d),
                 loc="left", fontsize=8, color=MUTED, wrap=True)
    fig.tight_layout()
    path = OUT / "fig1_time_vs_sigma.png"
    fig.savefig(path)
    return path


PARTS = [("toGpu", "to GPU"), ("shader", "shader"), ("fromGpu", "from GPU"),
         ("intoArray", "into array"), ("python", "Python call")]


def fig2(d: dict):
    rows = []
    for sigma in (1, 16):
        for opt in "bc":
            p = next(p for p in d["points"] if p["option"] == opt and p["sigma"] == sigma)
            parts = {k: st.median(q[k] for q in p["parts"]) for k, _ in PARTS if k in p["parts"][0]}
            rows.append((f"sigma {sigma}, {opt}", parts))
    fig, ax = plt.subplots(figsize=(9, 4.6), dpi=150)
    style(ax)
    ax.grid(True, axis="x", color=GRID, linewidth=0.8)
    ax.grid(False, axis="y")
    y = list(range(len(rows)))[::-1]
    for i, (key, name) in enumerate(PARTS):
        left = [sum(v for k, v in parts.items() if [n for n, _ in PARTS].index(k) < i) for _, parts in rows]
        width = [parts.get(key, 0) for _, parts in rows]
        ax.barh(y, width, left=left, color=SERIES[i], edgecolor="white", linewidth=2, height=0.6, label=name)
    for yy, (_, parts) in zip(y, rows):
        total = sum(parts.values())
        ax.annotate(f"{total:.1f} ms", (total, yy), xytext=(6, 0), textcoords="offset points",
                    va="center", color=TEXT, fontsize=10)
    ax.set_yticks(y, [r for r, _ in rows])
    ax.set_xlabel("time for one chunk, ms  ← lower is better", color=TEXT)
    ax.legend(loc="upper center", bbox_to_anchor=(0.5, -0.2), frameon=False, labelcolor=TEXT, ncols=5)
    fig.suptitle("Where does the GPU's time go: in the copies, in the shader, or in Python?",
                 x=0.02, ha="left", fontsize=12.5, color=TEXT)
    ax.set_title("Median of each part over 10 runs; the label is their sum. " + source(d), loc="left", fontsize=8, color=MUTED, wrap=True)
    fig.tight_layout()
    path = OUT / "fig2_parts.png"
    fig.savefig(path)
    return path


if __name__ == "__main__":
    data = json.loads((OUT / "step1.json").read_text())
    for p in (fig1(data), fig2(data)):
        print(p)
