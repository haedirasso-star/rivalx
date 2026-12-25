"""Turns a day's written programme (day-YYYYMMDD.txt) into the races file of the config branch.
A race starts with '# no|name|track|land|kind|surf|rope|purse|dist|HH:MM (Paris)|prices from',
then a line per runner: number|horse|jockey|last results|price|NP. '= 6 5 3' is the arrival."""
import datetime, glob, json, os, re, sys, zoneinfo
SMALL = {'du', 'de', 'des', 'la', 'le', 'les', 'and'}
def name(t):
    w = re.sub(r'\s*\((AQ|ITY)\)', '', t).strip().lower().split()
    out = [x if i and x in SMALL else re.sub(r"(^|['.\-])(\w)", lambda m: m.group(1) + m.group(2).upper(), x) for i, x in enumerate(w)]
    return ' '.join(out)
def form(t):
    return ''.join(x if x.startswith('(') else x[:-1] + x[-1].lower() for x in t.split() if x != '-')
here, races = os.path.dirname(os.path.abspath(__file__)), []
for f in sorted(glob.glob(here + '/day-*.txt'))[-5:]:
    day = re.search(r'(\d{8})', f).group(1); r = None
    for l in open(f):
        l = l.strip()
        if not l: continue
        if l[0] == '#':
            no, nm, track, land, kind, surf, rope, purse, dist, hm, px = l[1:].strip().split('|')
            t = datetime.datetime.strptime(day + hm, '%Y%m%d%H:%M').replace(tzinfo=zoneinfo.ZoneInfo('Europe/Paris'))
            meet, c = no.lower().split('c')
            r = dict(id=f'fr-{day}-{meet}c{c}', no=int(c), name=nm, land=land, track=track, kind=kind, surf=surf, rope=rope, purse=int(purse), dist=int(dist), ts=int(t.timestamp()), px=px, runners=[]); races.append(r)
        elif l[0] == '=': r['order'] = [int(x) for x in l[1:].split()]
        else:
            n, h, j, m, p, *np = l.split('|')
            r['runners'].append('|'.join([n, name(h), name(j), form(m), '' if p == '-' else p] + (['out'] if np and np[0] == 'NP' else [])))
json.dump({'races': races}, open(sys.argv[1], 'w'), ensure_ascii=False, separators=(',', ':'))
for r in races:
    ps = [float(x.split('|')[4]) for x in r['runners'] if x.split('|')[4]]
    print(r['id'], r['name'], len(r['runners']), 'prices', len(ps), round(sum(1 / p for p in ps), 2) if ps else '')
