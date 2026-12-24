"""Builds the library of fingerprints of every paper Magic card, for the app to know a card without being told its set.

    python3 tools/library.py OUT [PUBLISHED] [--keep FILE]      from Scryfall; PUBLISHED holds the files published last time, and FILE the
                                                                pictures seen so far, already small, so that none is fetched twice
    python3 tools/library.py OUT [PUBLISHED] --from PRINTS PICTURES LOOKS   from files on disk, to try things out

Cards that look alike share one "look": the same art in the same kind of frame. Each look is kept as a few numbers worked out
from its small official picture, so that no picture has to be downloaded by a phone, and each picture is fetched here only once.
A part, once published, never changes. New cards go into a new part, so a phone that has the others fetches only that one.

Files, all described in library.json. Their names end in the start of their checksum, so what has a name never changes:
- basis-....gz: the numbers that turn a photo into the same kind of fingerprint. They were learned once and are in basis.npz.
- part-000-....gz, ...: looks (first: the first look, 1 signed byte per number; close: the closer look, 1 byte per piece of the card;
  strong: contrast of the print; art: which looks have the same art) and prints (id, set, number, name, language, finishes, ...).
- known.gz: what this script needs to go on next time. Phones do not read it.
"""
import datetime, gzip, hashlib, io, json, os, sys, time, unicodedata, urllib.request
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
FORMAT = 1                       # goes up when js/search.js can no longer read older files; js/catalog.js has the same number
PER_PART = 8192                  # looks in one part, so that a phone never has to hold much at once
NONE = 0xffffffff
FINISHES, RARITIES = ['nonfoil', 'foil', 'etched'], ['common', 'uncommon', 'rare', 'mythic', 'special', 'bonus']

# ---------- fingerprints ----------
# The same sums as in search.mjs, for many pictures at once. A picture is brought down to 32 by 48 cells of its average colour.
GX, GY, PX, PY = 32, 48, 8, 12   # cells of a card, and pieces of 4 by 4 cells
OFF = 14.                        # added before taking logarithms, so that noise in the dark does not count
WINDOW, EPS = 8, .5              # a piece is judged with 2 cells around it; how faint a pattern must be to be no pattern


def small_picture(im):
    """Average colours of 32 by 48 cells of a picture [h, w, 3]."""
    h, w = im.shape[:2]
    I = np.zeros((h + 1, w + 1, 3))
    I[1:, 1:] = im[..., :3].astype('f8').cumsum(0).cumsum(1)
    x, y = np.floor(w * np.arange(GX + 1) / GX + .5).astype(int), np.floor(h * np.arange(GY + 1) / GY + .5).astype(int)
    c = I[y][:, x]
    s = c[1:, 1:] - c[:-1, 1:] - c[1:, :-1] + c[:-1, :-1]
    return np.uint8(np.floor(s / (np.diff(y)[:, None] * np.diff(x)[None])[..., None] + .5))


def halve(p):
    return (p[:, ::2, ::2].astype('f4') + p[:, 1::2, ::2] + p[:, ::2, 1::2] + p[:, 1::2, 1::2]) / 4


def surroundings(v, R):
    """For each cell of [n, h, w, ...] the average of the (2R + 1)^2 cells around it, as far as there are any."""
    n, h, w = v.shape[:3]
    I = np.zeros((n, h + 1, w + 1) + v.shape[3:], 'f4')
    I[:, 1:, 1:] = v.cumsum(1).cumsum(2)
    ya, yb, xa, xb = np.maximum(0, np.arange(h) - R), np.minimum(h, np.arange(h) + R + 1), np.maximum(0, np.arange(w) - R), np.minimum(w, np.arange(w) + R + 1)
    at = lambda y, x: I[:, y][:, :, x]
    area = ((yb - ya)[:, None] * (xb - xa)[None]).reshape((1, h, w) + (1,) * (v.ndim - 3))
    return (at(yb, xb) - at(ya, xb) - at(yb, xa) + at(ya, xa)) / area


def describe(raw):
    """[n, 24, 16, 3] colours to [n, 1152] numbers without the light. This is `describe` of js/recognize.js."""
    L = np.log(raw.astype('f4') + OFF)
    r, g, b = L[..., 0], L[..., 1], L[..., 2]
    v = np.stack([.3 * r + .59 * g + .11 * b, r - g, b - g], -1)
    d = v - .8 * surroundings(v, 3)
    d -= d.mean((1, 2), keepdims=True)
    k = np.array([1, .6, .6], 'f4') / (np.sqrt((d ** 2).mean((1, 2), keepdims=True)) + .04)
    return np.clip(d * k, -2.5, 2.5).reshape(len(raw), -1)


def luma(c):
    return .3 * c[..., 0] + .59 * c[..., 1] + .11 * c[..., 2]


def flat(l):
    """[n, 48, 32] brightness to logarithms less their surroundings."""
    v = np.log(l.astype('f4') + OFF)
    return v - surroundings(v, 6)


def windows(v):
    """[n, 48, 32] to [n, 96, 64]: every piece with the cells around it; at the edge of the card its last cells repeat."""
    p = (WINDOW - 4) // 2
    w = np.lib.stride_tricks.sliding_window_view(np.pad(v, ((0, 0), (p, p), (p, p)), mode='edge'), (WINDOW, WINDOW), axis=(1, 2))
    return w[:, ::4, ::4].reshape(len(v), PX * PY, -1)


def even(w):
    """Pieces made about equally strong, so that light and haze do not count, but faint ones kept faint."""
    return w / (np.linalg.norm(w, axis=2, keepdims=True) + EPS)


def pieces(l, B):
    """[n, 48, 32] brightness to [n, 96, K] numbers per piece, and how strong they were before the last step."""
    y = even(windows(flat(l))) @ B['pattern']
    s = np.linalg.norm(y, axis=2, keepdims=True)
    return y / (s + B['faint']), s[..., 0]


def nearest(x, c):
    """Which of the rows of c is nearest to each row of x."""
    h = (c ** 2).sum(1) / 2
    return np.concatenate([(x[i:i + 20000] @ c.T - h).argmax(1) for i in range(0, len(x), 20000)] or [np.zeros(0, int)])


def fingerprints(small, B):
    """What the library keeps of small pictures [n, 48, 32, 3]: first look, closer look, contrast."""
    first, close, strong = [], [], []
    for i in range(0, len(small), 2000):
        s = np.asarray(small[i:i + 2000])
        v = (describe(halve(s)) - B['mean']) @ B['W']
        v /= np.linalg.norm(v, axis=1, keepdims=True)
        first.append(np.clip(np.round(v * B['k']), -127, 127).astype('i1'))
        l = luma(s.astype('f4'))
        v, _ = pieces(l, B)
        close.append(nearest(v.reshape(-1, v.shape[2]), B['typical']).astype('u1').reshape(len(s), -1))
        # How strong the patterns of its pieces are, all in all
        strong.append(np.clip(np.round(np.linalg.norm(windows(flat(l)) @ B['pattern'], axis=2).mean(1) * STRONG), 1, 255).astype('u1'))
    return np.concatenate(first), np.concatenate(close), np.concatenate(strong)


STRONG = 8.


# ---------- files ----------
def pack(**what):
    """A gzipped file: the length of a table of contents, the table (JSON), then plain arrays. The table also holds what is not an array."""
    table, body, at = {'arrays': {}}, [], 0
    for k, v in what.items():
        if not isinstance(v, np.ndarray):
            table[k] = v
            continue
        scale = 1
        if v.dtype.kind == 'f':  # 16 bits are plenty
            scale = float(abs(v).max() / 32767) or 1.
            v = np.round(v / scale).astype('i2')
        b = v.astype(v.dtype.newbyteorder('<')).tobytes()
        b += bytes(-len(b) % 8)
        table['arrays'][k] = [v.dtype.str[1:], at, v.size, scale]
        body.append(b)
        at += len(b)
    head = json.dumps(table, ensure_ascii=False, separators=(',', ':')).encode()
    head += b' ' * (-(len(head) + 4) % 8)
    return gzip.compress(np.uint32(len(head)).tobytes() + head + b''.join(body), 9, mtime=0)


def unpack(data):
    data = gzip.decompress(data)
    n = int(np.frombuffer(data, '<u4', 1)[0])
    t = json.loads(data[4:4 + n])
    for k, (kind, at, size, scale) in t.pop('arrays').items():
        v = np.frombuffer(data, '<' + kind, size, 4 + n + at)
        t[k] = v if scale == 1 else v * np.float32(scale)
    return t


# ---------- Scryfall ----------
def get(url, tries=5):
    for n in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'mtg-binder-scanner/0.1', 'Accept': 'application/json;q=0.9,*/*;q=0.8', 'Accept-Encoding': 'gzip'})
            with urllib.request.urlopen(req, timeout=120) as r:
                b = r.read()
                return gzip.decompress(b) if b[:2] == b'\x1f\x8b' else b
        except OSError as e:
            error = e
            time.sleep(3 * (n + 1))
    raise error


# Not cards that sit in a binder page of a set, or larger than a pocket. Searching Scryfall for paper cards leaves them out too.
EXTRA = {'token', 'double_faced_token', 'emblem', 'art_series', 'planar', 'scheme', 'vanguard'}


def from_scryfall():
    """Every paper card, from the file that Scryfall makes once a day for this purpose. Two questions to its server, not a hundred thousand."""
    lists = json.loads(get('https://api.scryfall.com/bulk-data'))['data']
    out = []
    # One card per line
    for c in map(json.loads, get(next(l for l in lists if l['type'] == 'default_cards')['jsonl_download_uri']).splitlines()):
        if 'paper' not in c['games'] or c['oversized'] or c['layout'] in EXTRA or c['set_type'] in ('token', 'memorabilia') or c.get('image_status') in ('missing', 'placeholder'):
            continue
        faces = [f for f in ([c] if 'image_uris' in c else c.get('card_faces', [])) if 'image_uris' in f]
        out.append({'id': c['id'], 'set': c['set'], 'sn': c['set_name'], 'st': c['set_type'], 'num': c['collector_number'], 'name': c['name'], 'rel': c['released_at'], 'lang': c['lang'],
                    'rar': c['rarity'], 'fin': c['finishes'], 'isp': c['promo'], 'frame': c['frame'], 'border': c['border_color'], 'full': c['full_art'], 'fx': c.get('frame_effects', []),
                    'faces': [{'ill': f.get('illustration_id') or c.get('illustration_id'), 'img': f['image_uris']['small']} for f in faces]})
    # Newest first, always in the same order
    return sorted(out, key=lambda c: (c['rel'], c['set'], c['num'], c['id']), reverse=True)


class Kept:
    """Small pictures by their address, in one file. An address changes with its picture."""
    def __init__(self, file):
        self.file, self.have = file, {}
        if os.path.exists(file):
            with np.load(file) as f:
                self.have = dict(zip(f['at'].tolist(), f['small']))
            print(len(self.have), 'pictures from last time', flush=True)

    def __call__(self, url):
        at = digest(url)
        if at not in self.have:
            small = picture(url)
            if small is None:
                return None
            self.have[at] = small
        return self.have[at]

    def save(self):
        os.makedirs(os.path.dirname(self.file) or '.', exist_ok=True)
        np.savez_compressed(self.file, at=np.array(list(self.have), 'u8'), small=np.array(list(self.have.values()), 'u1').reshape(-1, GY, GX, 3))


def picture(url):
    try:
        return small_picture(np.asarray(Image.open(io.BytesIO(get(url))).convert('RGB')))
    except (OSError, ValueError) as e:
        print('No picture', url, e)


# ---------- looks ----------
FX = {'showcase', 'extendedart', 'inverted', 'etched', 'fullart', 'nyxtouched', 'miracle', 'colorshifted', 'shatteredglass'}
# Ordinary sets, as in search.mjs. The List and Mystery Booster call themselves masters sets, but copy cards of other sets.
PLAIN, LISTS = {'expansion', 'core', 'masters', 'draft_innovation', 'commander', 'starter'}, {'plst', 'mb1', 'mb2', 'fmb1', 'cmb1', 'cmb2', 'ulst'}


def look_key(c, f):
    return '|'.join([str(f['ill'] or c['id']), c['frame'], c['border'], '1' if c['full'] else '0', ','.join(sorted(FX & set(c['fx'])))])


def digest(s):
    return int.from_bytes(hashlib.sha256(s.encode()).digest()[:8], 'little')


def face_name(name, k):
    return (name.split(' // ') + [name] * 2)[k] if ' // ' in name else name


def main(out, published, prints, pictures):
    B = dict(np.load(os.path.join(HERE, 'basis.npz')))
    basis = pack(**{k: v.astype('f4') if v.dtype.kind == 'f' else v for k, v in B.items()})
    version = hashlib.sha256(basis).hexdigest()[:12]
    old = json.load(open(f'{published}/library.json')) if published and os.path.exists(f'{published}/library.json') else {}
    if (old.get('version'), old.get('format')) != (version, FORMAT):
        old = {'parts': [], 'sets': {}}  # other numbers: every fingerprint has to be made anew
    os.makedirs(out, exist_ok=True)

    def save(name, data):
        with open(f'{out}/{name}', 'wb') as f:
            f.write(data)
        return {'file': name, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}

    def fresh(name, data):
        return save(f'{name}-{hashlib.sha256(data).hexdigest()[:8]}.gz', data)

    # What is there already
    keys, arts, ids, close, names = {}, {}, set(), [], []
    parts = old['parts']
    if parts:
        known = unpack(open(f'{published}/known.gz', 'rb').read())
        keys = {int(k): j for j, k in enumerate(known['looks'])}
        arts = {int(k): int(a) for k, a in zip(known['arts'], known['art'])}
    for p in parts:
        data = open(f"{published}/{p['file']}", 'rb').read()
        save(p['file'], data)
        d = unpack(data)
        close.append(d['close'].reshape(-1, PX * PY))
        first = sum(len(c) for c in close[:-1])
        names += [''] * (first + len(close[-1]) - len(names))
        for i, (n, j) in enumerate(zip(d['name'], d['look'])):
            if j != NONE and not names[j]:
                names[j] = face_name(d['names'][n], 0)
        for i, j in d['back'].reshape(-1, 2):
            names[j] = names[j] or face_name(d['names'][d['name'][i]], 1)
        ids.update(bytes(b).hex() for b in d['id'].reshape(-1, 16))
    had = len(keys)

    # New prints, and the looks that no earlier print has
    new = [c for c in prints if c['id'].replace('-', '') not in ids and c['faces']]
    groups = {}
    for c in new:
        for k, f in enumerate(c['faces']):
            h = digest(look_key(c, f))
            if h not in keys:
                groups.setdefault(h, []).append((c, k))
    best = lambda l: max(l, key=lambda ck: (ck[0]['lang'] == 'en', ck[0]['st'] in PLAIN and ck[0]['set'] not in LISTS, not ck[0]['isp'], ck[0]['rel']))
    chosen = [(h, *best(l)) for h, l in groups.items()]
    with ThreadPoolExecutor(16) as ex:
        small = list(ex.map(pictures, [c['faces'][k]['img'] for _, c, k in chosen]))
    chosen = [(v, s) for v, s in zip(chosen, small) if s is not None]  # the others wait for next time
    print(len(prints), 'prints,', len(new), 'of them new;', len(groups), 'new looks,', len(groups) - len(chosen), 'without a picture', flush=True)
    for (h, c, k), _ in chosen:
        keys[h] = len(keys)
        names.append(face_name(c['name'], k))
    small = np.stack([s for _, s in chosen]) if chosen else np.zeros((0, GY, GX, 3), 'u1')
    F1, F2, F3 = fingerprints(small, B) if chosen else (np.zeros((0, B['W'].shape[1]), 'i1'), np.zeros((0, PX * PY), 'u1'), np.zeros(0, 'u1'))
    close = np.concatenate(close + [F2])

    # Looks with the same art get the same number. Now and then Scryfall gives one picture two ids: pictures of cards with the same name
    # that are all but equal count as the same art too.
    art = np.zeros(len(keys), 'u4')
    if had:
        art[:had] = known['lookart']
    by_name = {}
    for j, n in enumerate(names):
        by_name.setdefault(n, []).append(j)
    count = int(max(arts.values(), default=-1)) + 1
    unit = B['typical'] / np.maximum(1e-6, np.linalg.norm(B['typical'], axis=1, keepdims=True))
    for j in range(had, len(keys)):
        (h, c, k), _ = chosen[j - had]
        ill = digest(str(c['faces'][k]['ill'] or c['id']))
        if ill not in arts:
            twins = [t for t in by_name[names[j]] if t < j]
            if twins:
                like = (unit[close[twins]] * unit[close[j]][None]).sum(2).mean(1)
                if like.max() > ALIKE:
                    arts[ill] = int(art[twins[int(like.argmax())]])
        if ill not in arts:
            arts[ill] = count
            count += 1
        art[j] = arts[ill]

    # Prints go into the first part that has all their looks
    sets = dict(old['sets'])
    rows = []
    for c in new:
        looks = [keys.get(digest(look_key(c, f))) for f in c['faces']]
        if None not in looks:
            rows.append((max(looks), looks, c))
            sets[c['set']] = [c['sn'], c['st'], min(c['rel'], sets.get(c['set'], [0, 0, '9'])[2])]
    cuts = list(range(had, len(keys), PER_PART)) + [len(keys)] if len(keys) > had else [had, had]
    parts = list(parts)
    for a, b in zip(cuts, cuts[1:]):
        last = b == len(keys)
        mine = [r for r in rows if (r[0] >= a or a == had) and (r[0] < b or last)]
        if a == b and not mine:
            break
        codes, texts, langs = (list(dict.fromkeys(f(c) for _, _, c in mine)) for f in (lambda c: c['set'], lambda c: c['name'], lambda c: c['lang']))
        at = [{v: i for i, v in enumerate(t)} for t in (codes, texts, langs)]
        day = lambda s: (datetime.date.fromisoformat(s) - datetime.date(1993, 1, 1)).days
        kind = lambda c: sum(1 << i for i, f in enumerate(FINISHES) if f in c['fin']) | RARITIES.index(c['rar']) << 3 | c['isp'] << 6
        u = lambda t, f: np.array([f(l, c) for _, l, c in mine], t)
        data = pack(looks=b - a, prints=len(mine), start=a, sets=codes, names=texts, langs=langs, nums='\n'.join(c['num'] for _, _, c in mine),
                    first=F1[a - had:b - had].T.ravel(), close=F2[a - had:b - had].ravel(), strong=F3[a - had:b - had], art=art[a:b],
                    id=np.frombuffer(bytes.fromhex(''.join(c['id'].replace('-', '') for _, _, c in mine)), 'u1'), set=u('u2', lambda l, c: at[0][c['set']]),
                    name=u('u4', lambda l, c: at[1][c['name']]), lang=u('u1', lambda l, c: at[2][c['lang']]), kind=u('u1', lambda l, c: kind(c)), day=u('u2', lambda l, c: day(c['rel'])),
                    look=u('u4', lambda l, c: l[0]), back=np.array([v for i, (_, l, _) in enumerate(mine) if len(l) > 1 for v in (i, l[1])], 'u4'))
        parts.append({**fresh(f'part-{len(parts):03d}', data), 'looks': b - a, 'prints': len(mine)})
    save('known.gz', pack(looks=np.array(list(keys), 'u8'), lookart=art, arts=np.array(list(arts), 'u8'), art=np.array(list(arts.values()), 'u4')))
    index = {'format': FORMAT, 'version': version, 'date': datetime.date.today().isoformat(), 'looks': sum(p['looks'] for p in parts), 'prints': sum(p['prints'] for p in parts),
             'basis': fresh('basis', basis), 'parts': parts, 'sets': dict(sorted(sets.items(), key=lambda s: s[1][2], reverse=True))}
    with open(f'{out}/library.json', 'w') as f:
        json.dump(index, f, ensure_ascii=False, separators=(',', ':'))
    print(index['looks'], 'looks and', index['prints'], 'prints in', len(parts), 'parts,', round(sum(p['bytes'] for p in parts) / 1e6, 1), 'MB')


ALIKE = .94

if __name__ == '__main__':
    args = sys.argv[1:]
    if '--from' in args:
        i = args.index('--from')
        prints, folder, looks = args[i + 1:i + 4]
        args = args[:i]
        at = {o['img']: j for j, o in enumerate(json.load(open(looks)))}
        cards = [c for c in map(json.loads, open(prints)) if not c['size']]
        pictures = lambda url: small_picture(np.asarray(Image.open(f'{folder}/{at[url]}.jpg').convert('RGB'))) if url in at else None
    else:
        kept = None
        if '--keep' in args:
            i = args.index('--keep')
            kept = Kept(args[i + 1])
            args = args[:i]
        cards, pictures = from_scryfall(), kept or picture
    main(args[0], args[1] if len(args) > 1 else None, cards, pictures)
    if isinstance(pictures, Kept):
        pictures.save()
