"""Turns a drawing into a printing block for the game.

Two files per drawing, because the light is decided in the browser and not here:
  <name>.c.webp   flat colours of the second block
  <name>.t.webp   grey planes stacked top to bottom:
                    tone   how readily this spot is carved (bright goes first)
                    gouge  a streak pattern that follows the form (line integral convolution)
                    shape  silhouette, only for figures cut out of a magenta background
The shader in web/press.js prints colour wherever tone * light beats the gouge pattern.

  python3 tools/cut.py plate  drawing.png web/art/stairs 1872
  python3 tools/cut.py figure drawing.png web/art/dom-sleep 640
"""
import json, os, sys
import numpy as np, cv2

def flow(gray, sigma=7):
    g = cv2.GaussianBlur(gray, (0, 0), 1.2)
    gx, gy = cv2.Sobel(g, cv2.CV_32F, 1, 0, ksize=3), cv2.Sobel(g, cv2.CV_32F, 0, 1, ksize=3)
    a, b, c = (cv2.GaussianBlur(x, (0, 0), sigma) for x in (gx * gx, gx * gy, gy * gy))
    ang = 0.5 * np.arctan2(2 * b, a - c) + np.pi / 2          # along the edge, not across it
    a, b, c, ang = (x.astype(np.float32) for x in (a, b, c, ang))
    conf = np.sqrt((a - c) ** 2 + 4 * b * b) / (a + c + 1e-4)
    strength = np.clip((a + c) / (np.percentile(a + c, 70) + 1e-6), 0, 1) * conf
    base = np.float32(np.deg2rad(-28))                                     # the hand's resting angle on empty wall
    vx = np.cos(2 * ang) * strength + np.cos(2 * base) * (1 - strength) * .6
    vy = np.sin(2 * ang) * strength + np.sin(2 * base) * (1 - strength) * .6
    th = 0.5 * np.arctan2(vy, vx)
    return np.cos(th).astype(np.float32), np.sin(th).astype(np.float32)

def lic(vx, vy, length=22, width=2.1, seed=7):
    h, w = vx.shape
    rng = np.random.default_rng(seed)
    n = cv2.GaussianBlur(rng.random((h, w)).astype(np.float32), (0, 0), width)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    acc = n.copy()
    for s in (1, -1):
        x, y = xx.copy(), yy.copy()
        px, py = vx * s, vy * s
        for i in range(length):
            x += px; y += py
            nx, ny = cv2.remap(vx, x, y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT), cv2.remap(vy, x, y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
            sg = np.sign(nx * px + ny * py); sg[sg == 0] = 1
            px, py = nx * sg, ny * sg
            acc += cv2.remap(n, x, y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
    r = acc.ravel().argsort().argsort().reshape(h, w).astype(np.float32) / (h * w)   # flat histogram
    return r

def tone(rgb, lo=2, hi=98):
    L = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB)[..., 0].astype(np.float32) / 255
    a, b = np.percentile(L, (lo, hi)); L = np.clip((L - a) / (b - a), 0, 1).astype(np.float32)
    fine = L - cv2.GaussianBlur(L, (0, 0), 5)
    wide = L - cv2.GaussianBlur(L, (0, 0), 28)
    return np.clip(L + fine * 1.6 + wide * .5, 0, 1).astype(np.float32)


def inks(rgb, mask=None, k=7, chroma=1.7, light=(150, 214)):
    """Flat second-block colours: k-means in Lab, then pushed towards printing-ink strength."""
    lab = cv2.cvtColor(cv2.bilateralFilter(rgb, 9, 50, 9), cv2.COLOR_RGB2LAB).astype(np.float32)
    pts = lab.reshape(-1, 3) if mask is None else lab[mask > .5]
    w = np.float32([.4, 2, 2])
    cv2.setRNGSeed(3)
    pick = pts[np.random.default_rng(3).integers(0, len(pts), 60000)] * w
    _, _, cen = cv2.kmeans(pick, k, None, (3, 40, .2), 3, cv2.KMEANS_PP_CENTERS)
    d = np.stack([cv2.GaussianBlur(((lab * w - c) ** 2).sum(-1), (0, 0), 2.5) for c in cen], -1)
    ix = d.argmin(-1)
    cen = cen / w
    order = cen[:, 0].argsort().argsort() / max(1, k - 1)
    cen[:, 0] = light[0] + (light[1] - light[0]) * order          # ink is ink: no muddy darks, the key block does those
    cen[:, 1:] = np.clip((cen[:, 1:] - 128) * chroma, -62, 62) + 128
    pal = cv2.cvtColor(np.clip(cen, 0, 255).astype(np.uint8)[None], cv2.COLOR_LAB2RGB)[0]
    return pal[ix], pal

def hand_block(name, size):
    """Rooms are nearly grey in the drawing, so their colour block is cut by hand: polygons in 1248-wide units, or `unit`."""
    spec = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'blocks.json'))).get(name)
    if not spec: return None
    rgb = lambda h: tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))
    im = np.full((size[1], size[0], 3), rgb(spec['base']), np.uint8)
    k = np.float32([size[0] / spec['unit'], size[1] / spec['unit']]) if 'unit' in spec else size[0] / 1248   # figures: 0..unit both ways
    for colour, xy in spec['cut']:
        cv2.fillPoly(im, [np.round(np.array(xy, np.float32).reshape(-1, 2) * k).astype(np.int32)], rgb(colour))
    return im

def silhouette(rgb):
    r, g, b = (rgb[..., i].astype(np.float32) for i in range(3))
    magenta = np.clip((np.minimum(r, b) - g) / 90, 0, 1)
    solid = (magenta < .5).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(solid)
    keep = np.isin(lab, [i for i in range(1, n) if st[i, 4] > solid.size * .0006]).astype(np.uint8)
    keep = cv2.erode(keep, np.ones((3, 3), np.uint8))
    return cv2.GaussianBlur(keep.astype(np.float32), (0, 0), .9)

def main():
    kind, src, out, width = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
    chroma = float(sys.argv[5]) if len(sys.argv) > 5 else 1.7
    rgb = cv2.cvtColor(cv2.imread(src, cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB)
    mask = whole = None
    if kind == 'layer':                                            # a piece of a room that stands in front of figures
        W, H = rgb.shape[1], rgb.shape[0]
        name, xy = sys.argv[6], np.array([float(v) for v in sys.argv[7].split(',')], np.float32).reshape(-1, 2)
        mask = np.zeros((H, W), np.uint8); cv2.fillPoly(mask, [np.round(xy * W / 1248).astype(np.int32)], 1)
        whole = hand_block(name, (W, H))
        x0, y0 = (xy.min(0) * W / 1248).astype(int); x1, y1 = (xy.max(0) * W / 1248).astype(int)
        whole, rgb, mask = whole[y0:y1, x0:x1], rgb[y0:y1, x0:x1], mask[y0:y1, x0:x1].astype(np.float32)
    if kind == 'figure':
        flat = hand_block(os.path.basename(out), (rgb.shape[1], rgb.shape[0]))
        mask = silhouette(rgb)
        ys, xs = np.where(mask > .5)
        y0, y1, x0, x1 = max(0, ys.min() - 6), ys.max() + 6, max(0, xs.min() - 6), xs.max() + 6
        if flat is not None: whole = flat[y0:y1, x0:x1]
        rgb, mask = rgb[y0:y1, x0:x1], mask[y0:y1, x0:x1]
        fill = np.median(rgb[mask > .9], 0)
        rgb = (rgb * mask[..., None] + fill * (1 - mask[..., None])).astype(np.uint8)
    k = width / rgb.shape[1]
    size = (width, round(rgb.shape[0] * k))
    how = cv2.INTER_CUBIC if k > 1 else cv2.INTER_AREA
    rgb = cv2.resize(rgb, size, interpolation=how)
    if mask is not None: mask = np.clip(cv2.GaussianBlur(cv2.resize(mask, size, interpolation=how), (0, 0), 1.6), 0, 1)
    t = tone(rgb); vx, vy = flow(t, 7 if mask is None else 5)
    g = lic(vx, vy, 22 if mask is None else 16, 2.1 if mask is None else 1.7)
    colour, pal = (None if mask is not None else hand_block(os.path.basename(out), size)), []
    if whole is not None: colour = cv2.resize(whole, size, interpolation=cv2.INTER_NEAREST)
    if colour is None: colour, pal = inks(rgb, mask, 7 if mask is None else 5, chroma)
    planes = [t, g] + ([mask] if mask is not None else [])
    stack = (np.concatenate(planes) * 255).astype(np.uint8)
    cv2.imwrite(f'{out}.t.webp', stack, [cv2.IMWRITE_WEBP_QUALITY, 60])
    small = cv2.resize(colour, (size[0] // 2, size[1] // 2), interpolation=cv2.INTER_NEAREST)
    cv2.imwrite(f'{out}.c.webp', cv2.cvtColor(small, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_WEBP_QUALITY, 82])
    print(out, size, ['#%02x%02x%02x' % tuple(int(v) for v in p) for p in pal])

if __name__ == '__main__': main()
