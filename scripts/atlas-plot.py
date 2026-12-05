"""Plot a course atlas (tools/course-atlas.test.ts): plan, side, and the ant-colony view.
usage: python3 scripts/atlas-plot.py atlas.json out.png"""
import json, sys
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

d = json.load(open(sys.argv[1]))
G = d['gutters']
main = next(g for g in G if g['level'] == 0)
# the depth view is measured from the main line smoothed over ~200 m (so its loops and lift don't spike it)
raw = [(p[0], p[2]) for p in main['pts']]
mh = {}
for i, (t0, _) in enumerate(raw):
    lo, hi = max(0, i - 50), min(len(raw), i + 51)
    mh[round(t0 / 2) * 2] = sum(h for _, h in raw[lo:hi]) / (hi - lo)
col = {0: '#e8a33d', 1: '#18c8e0', 2: '#9a5cff', 3: '#ff2f7a', -1: '#7fbf6a'}
fig, ax = plt.subplots(3, 1, figsize=(16, 17), gridspec_kw={'height_ratios': [1.3, 0.8, 0.9]})
fig.patch.set_facecolor('#0e1116')
for a in ax:
    a.set_facecolor('#0e1116'); a.tick_params(colors='#9aa4b2'); [s.set_color('#333a44') for s in a.spines.values()]
for g in sorted(G, key=lambda g: -g['level']):
    kind = g.get('kind', '')
    c = '#ffd166' if kind == 'riser' else col.get(g['level'], '#7fbf6a') if kind != 'branch' else '#7fbf6a'
    lw = 2.4 if g['level'] == 0 else 1.0 if kind in ('chute', 'riser') else 1.6
    xs = [p[1] for p in g['pts']]; zs = [p[3] for p in g['pts']]; ys = [p[2] for p in g['pts']]; ts = [p[0] for p in g['pts']]
    ax[0].plot(xs, zs, color=c, lw=lw, alpha=0.95)
    ax[1].plot(ts, ys, color=c, lw=lw)
    dep = [p[2] - mh.get(round(p[0] / 2) * 2, p[2]) for p in g['pts']]
    lab = None if kind in ('chute', 'riser', 'branch') else (g['name'] if g['level'] != 0 else 'main course')
    if kind != 'branch': ax[2].plot(ts, dep, color=c, lw=lw, label=lab)
for p in d['pits']:
    g = next(x for x in G if x['id'] == p['gutterId'])
    q = min(g['pts'], key=lambda q: abs(q[0] - p['start']))
    ax[2].plot([p['start']], [q[2] - mh.get(round(q[0] / 2) * 2, q[2])], 'v', color='white', ms=6)
ax[2].plot([], [], color='#ffd166', lw=1.0, label='risers (the way back up)')
ax[2].plot([], [], 'v', color='white', label='sinkholes')
for lab, s in d['labels']:
    if lab in ('spiral', 'loop', 'corkscrew', 'woodFork', 'burrowIn', 'funnel', 'bigLift', 'finish', 'wallRide', 'steepDrop', 'millSweep', 'camels', 'firstDrop'):
        ax[1].annotate(lab, (s, mh.get(round(s / 2) * 2, 0)), color='#cdd3db', fontsize=8, rotation=60, xytext=(0, 8), textcoords='offset points')
        p = next((q for q in main['pts'] if q[0] >= s), None)
        if p: ax[0].annotate(lab, (p[1], p[3]), color='#cdd3db', fontsize=8)
ax[0].set_aspect('equal'); ax[0].set_title('Plan (from above)', color='#e6e9ee')
ax[1].set_title('Height against distance down the course (m)', color='#e6e9ee')
ax[2].set_title('The colony: depth under the main course (m) against distance down it', color='#e6e9ee')
ax[2].legend(loc='lower left', fontsize=8, facecolor='#151a21', labelcolor='#cdd3db', ncol=4)
plt.tight_layout(); plt.savefig(sys.argv[2], dpi=90, facecolor=fig.get_facecolor())
