"""Make master_live.json: master.json brought up to date from the live Location Master sheet (saved by the updater as data/master.json).

New circles, divisions, sub-divisions and sections are added; names and parents follow the sheet; old names
are kept as other spellings so the agenda sheets still match. Run before build_review.py. If the sheet copy is
missing or unreadable, master.json is left as it is.
"""
import json, os, sys

BASE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(BASE, 'data', 'master.json')
if not os.path.exists(SRC):
    SRC = os.path.join(BASE, 'fallback', 'master.json')
if not os.path.exists(SRC):
    print('master sheet copy not found, master.json unchanged'); sys.exit(0)
try:
    T = json.load(open(SRC, encoding='utf-8'))
except Exception as e:
    print('master sheet copy unreadable (%s), master.json unchanged' % e); sys.exit(0)

M = json.load(open(os.path.join(BASE, 'master.json'), encoding='utf-8'))


def tab(name):
    rows = T.get(name) or []
    if not rows: return []
    h = [str(x).strip() for x in rows[0]]
    out = []
    for r in rows[1:]:
        r = [('' if v is None else str(v).strip()) for v in r]
        if r and r[0]: out.append(dict(zip(h, r + [''] * (len(h) - len(r)))))
    return out


def add_variant(level, mid, raw, seen='Master'):
    raw = (raw or '').strip()
    if not raw: return
    v = M['variants'].setdefault(level + '||' + mid, {})
    v.setdefault(raw, [])
    if seen not in v[raw]: v[raw].append(seen)


NAME_COLS = ['Name in Outage', 'Name in Weather', 'Name in Revenue', 'Name in 1912', 'Name in HR', 'Name in Contacts', 'Name in PMSG']
ch = dict(circles=0, divisions=0, subdivs=0, sections=0, new=0, gone=0)

for r in tab('Circle'):
    mid = r['Master ID']
    if not mid.startswith('CI-'): continue
    cur = M['circles'].get(mid)
    if cur is None: ch['new'] += 1
    elif cur[1] != r['Standard Name']: add_variant('Circle', mid, cur[1], 'Old name'); ch['circles'] += 1
    M['circles'][mid] = [r['Discom'] or (cur or ['', ''])[0], r['Standard Name'] or (cur or ['', ''])[1]]
    for c in NAME_COLS: add_variant('Circle', mid, r.get(c), c[8:] or 'Master')

for r in tab('Division'):
    mid = r['Master ID']
    if not mid.startswith('DV-'): continue
    cur = M['divisions'].get(mid)
    if cur is None: ch['new'] += 1
    elif cur[1] != r['Circle ID'] or cur[2] != r['Standard Name']:
        if cur[2] != r['Standard Name']: add_variant('Division', mid, cur[2], 'Old name')
        ch['divisions'] += 1
    M['divisions'][mid] = [r['Discom'] or (cur or [''])[0], r['Circle ID'] or (cur or ['', ''])[1], r['Standard Name'] or (cur or ['', '', ''])[2]]
    for c in NAME_COLS: add_variant('Division', mid, r.get(c), c[8:])


def sync_units(tabname, key, level, fields):
    have = {x['id']: x for x in M[key]}
    for r in tab(tabname):
        mid = r['Master ID']
        x = have.get(mid)
        if x is None:
            x = dict(id=mid, discom=r['Discom'], div=r['Division ID'], std=r['Standard Name'], srcs={}, how='Master sheet')
            M[key].append(x); have[mid] = x; ch['new'] += 1
        before = (x.get('std'), x.get('div'), x.get('sd'), x.get('dt'))
        if r['Standard Name'] and x.get('std') != r['Standard Name']:
            add_variant(level, mid, x.get('std'), 'Old name'); x['std'] = r['Standard Name']
        if r['Division ID']: x['div'] = r['Division ID']
        if r['Discom']: x['discom'] = r['Discom']
        for col, f in fields:
            if r.get(col): x[f] = r[col]
        if before != (x.get('std'), x.get('div'), x.get('sd'), x.get('dt')): ch[key] += 1
        for c in NAME_COLS: add_variant(level, mid, r.get(c), c[8:])


sync_units('Subdivision', 'subdivs', 'Subdivision', [])
sync_units('Section', 'sections', 'Section', [('Subdivision ID', 'sd'), ('District ID', 'dt'), ('Block ID', 'bl')])

# units closed or merged by the MD's decisions: drop them; a merged unit's names now point to the unit it joined
import re as _re
GONE = {}
for t in ('Subdivision', 'Section'):
    for r in tab(t):
        st = r.get('Status', '')
        m = _re.match(r'Merged into (S[DE]-[NS]B-\d+)', st)
        if m: GONE[r['Master ID']] = m.group(1)
        elif st.startswith('Closed'): GONE[r['Master ID']] = None
def _final(u, n=0):
    t = GONE.get(u)
    return t if t is None or t not in GONE or n > 5 else _final(t, n + 1)
for key, level in (('subdivs', 'Subdivision'), ('sections', 'Section')):
    keep = []
    for x in M[key]:
        if x['id'] not in GONE: keep.append(x); continue
        tgt = _final(x['id'])
        if not tgt: keep.append(x); continue        # closed with no replacement: kept so its figures still show
        names = dict(M['variants'].pop(level + '||' + x['id'], {}))
        names.setdefault(x.get('std', ''), ['Merged'])
        if tgt:
            for raw in names: add_variant(level, tgt, raw, 'Merged unit')
    M[key] = keep
for x in M['sections']:                                   # a section under a merged sub-division moves with it
    if x.get('sd') in GONE and _final(x['sd']): x['sd'] = _final(x['sd'])
ch['gone'] = sum(1 for v in GONE.values() if v)

for r in tab('District'):
    if r['Master ID'].startswith('DT-') and r.get('Standard Name (LGD)'):
        M['districts'][r['Master ID']] = r['Standard Name (LGD)']

json.dump(M, open(os.path.join(BASE, 'master_live.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print('master synced from the sheet: %(new)s new, %(circles)s circles, %(divisions)s divisions, %(subdivs)s sub-divisions, %(sections)s sections changed, %(gone)s merged units folded into the unit they joined' % ch)
