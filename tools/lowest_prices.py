"""Saves TCGplayer's lowest listing price for every Magic card, for the app to read.

    python3 tools/lowest_prices.py OUT_DIR [PREVIOUS_STAMP]

Data comes from tcgcsv.com, whose guidelines are followed here: one pull a day, only when there is a
new build, a named User-Agent, a pause between requests, and never a request from the app itself.
Output is one small file per 1000 TCGplayer product ids, {"id": [regular, foil]} in US dollars.
"""
import json, os, sys, time, urllib.request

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

files, failed, count = {}, 0, 0
groups = json.loads(get('tcgplayer/1/groups'))['results']
for g in groups:
    time.sleep(.1)
    try:
        rows = json.loads(get(f"tcgplayer/1/{int(g['groupId'])}/prices"))['results']
    except (OSError, ValueError, KeyError) as e:
        failed += 1
        print('Skipped', g['name'], e)
        if failed > 10:
            sys.exit('Too many failures, keeping the previous prices.')
        continue
    for r in rows:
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
with open(os.path.join(out, 'updated.txt'), 'w') as f:
    f.write(stamp)
with open(os.path.join(out, 'README.md'), 'w') as f:
    f.write('Lowest TCGplayer prices, rebuilt daily by the workflow on the main branch. Thanks to https://tcgcsv.com\n')
print(count, 'prices from', len(groups) - failed, 'sets in', len(files), 'files, built', stamp)
