"""Saves TCGplayer's lowest listing price for every Magic card, and prices of sealed boxes and Commander decks, for the app to read.

    python3 tools/lowest_prices.py OUT_DIR [PREVIOUS_STAMP] [PREVIOUS_BOXES_JSON]

Data comes from tcgcsv.com, whose guidelines are followed here: one pull a day, only when there is a
new build, a named User-Agent, a pause between requests, and never a request from the app itself.
Output is one small file per 1000 TCGplayer product ids, {"id": [regular, foil]} in US dollars, and
boxes.json, [{id, set, date, boxes: [[id, name, lowest, market]], decks: [the same]}]. Product names are large to download and rarely
change, so they are read again only for new and upcoming sets and, on Mondays, for all.
"""
import datetime, json, os, re, sys, time, urllib.request

BASE = 'https://tcgcsv.com/'
out, previous = sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else ''


def get(path):
    for attempt in range(4):
        try:
            req = urllib.request.Request(BASE + path, headers={'User-Agent': 'mtg-binder-scanner/1.0'})
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.read().decode()
        except OSError as e:
            error = e
            time.sleep(5 * (attempt + 1))
    raise error


stamp = get('last-updated.txt').strip()
if stamp == previous.strip():
    print('No new prices since', stamp)
    sys.exit(0)

try:
    with open(sys.argv[3]) as f:
        yesterday = {g['id']: g for g in json.load(f)}
except (IndexError, OSError, ValueError, KeyError, TypeError):
    yesterday = {}
known = yesterday
today = datetime.datetime.now(datetime.timezone.utc)
if today.weekday() == 0:
    known = {}
RECENT = (today - datetime.timedelta(days=60)).strftime('%Y-%m-%d')
IS_BOX = re.compile(r'\b(booster (box|display)|bundle|fat pack)\b', re.I)
NOT_BOX = re.compile(r'\b(case|mastercase|topper|sample|set of|booster pack)\b', re.I)
IS_DECK = re.compile(r'\bcommander\b.*\bdecks?\b|^commander 20\d\d - set of\b', re.I)
NOT_DECK = re.compile(r'\b(kit|minimal packaging|sleeves?|sample)\b', re.I)
NO_BOXES = re.compile(r'secret lair|promo', re.I)  # their "bundles" are single-card drops


def sealed_in(g):
    """The set's boxes and Commander decks, as two lists of (id, name)."""
    if NO_BOXES.search(g['name']):
        return [], []
    old = known.get(g['groupId'])
    if old and 'decks' in old and (g.get('publishedOn') or '')[:10] < RECENT:
        return [(b[0], b[1]) for b in old['boxes']], [(b[0], b[1]) for b in old['decks']]
    time.sleep(.1)
    products = json.loads(get(f"tcgplayer/1/{int(g['groupId'])}/products"))['results']
    names = [(int(p['productId']), p['name']) for p in products if not any(e.get('name') in ('Rarity', 'Number') for e in p.get('extendedData') or [])]
    return ([n for n in names if IS_BOX.search(n[1]) and not NOT_BOX.search(n[1])],
            [n for n in names if IS_DECK.search(n[1]) and not NOT_DECK.search(n[1])])


files, failed, count, sealed = {}, 0, 0, []
groups = json.loads(get('tcgplayer/1/groups'))['results']
for g in groups:
    time.sleep(.1)
    rows = boxes = None
    try:
        rows = json.loads(get(f"tcgplayer/1/{int(g['groupId'])}/prices"))['results']
        boxes, decks = sealed_in(g)
    except (OSError, ValueError, KeyError) as e:
        failed += 1
        print('Skipped', 'prices of' if rows is None else 'products of', g['name'], e)
        if failed > 10:
            sys.exit('Too many failures, keeping the previous prices.')
        # One bad download must not make a set disappear: yesterday's boxes stand in for today's.
        if g['groupId'] in yesterday:
            sealed.append(yesterday[g['groupId']])
    by_id = {r['productId']: r for r in rows or []}
    if boxes is not None:
        # Sets without boxes are kept too, so their product lists are not downloaded again tomorrow.
        sealed.append({'id': int(g['groupId']), 'set': g['name'], 'date': (g.get('publishedOn') or '')[:10],
                       **{kind: [[i, n, by_id.get(i, {}).get('lowPrice'), by_id.get(i, {}).get('marketPrice')] for i, n in items]
                          for kind, items in (('boxes', boxes), ('decks', decks))}})
    for r in rows or []:
        low, slot = r.get('lowPrice'), {'Normal': 0, 'Foil': 1}.get(r.get('subTypeName'))
        if isinstance(low, (int, float)) and slot is not None:
            pid = int(r['productId'])
            files.setdefault(pid // 1000, {}).setdefault(pid, [None, None])[slot] = low
            count += 1
if count < 50000:
    sys.exit(f'Only {count} prices found, which looks wrong. Keeping the previous ones.')

os.makedirs(os.path.join(out, 'low'), exist_ok=True)
for k, v in files.items():
    with open(os.path.join(out, 'low', f'{k}.json'), 'w') as f:
        json.dump(v, f, separators=(',', ':'))
with open(os.path.join(out, 'boxes.json'), 'w') as f:
    json.dump(sealed, f, separators=(',', ':'))
with open(os.path.join(out, 'updated.txt'), 'w') as f:
    f.write(stamp)
with open(os.path.join(out, 'README.md'), 'w') as f:
    f.write('Lowest TCGplayer prices, rebuilt daily by the workflow on the main branch. Thanks to https://tcgcsv.com\n')
print(count, 'prices from', len(groups) - failed, 'sets in', len(files), 'files, and', sum(len(s['boxes']) for s in sealed), 'boxes and', sum(len(s['decks']) for s in sealed), 'Commander decks, built', stamp)
