"""Builds the Poki version of Low Poly Racer from this project folder.

    python3 tools/build_poki.py OUT_FOLDER [--netlib-id YOUR-POKI-GAME-ID]

Differences to the GitHub Pages version:
  * index.html loads the Poki SDK and Poki's networking library (Netlib) instead of PeerJS
    and sets window.LPR_PLATFORM = 'poki' (open lobby browser, ads, Poki invite links)
  * no external links, no web app manifest, no PeerJS
  * kenney/kenney-data.js is left out (only needed for embedded previews)
"""
import argparse, os, re, shutil, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SDK = 'https://game-cdn.poki.com/scripts/v2/poki-sdk.js'
SKIP_DIRS = {'tools', '.git', '__pycache__', 'node_modules'}
SKIP_FILES = {
    'README.md', 'manifest.webmanifest', '.gitignore', '.nojekyll',
    os.path.join('kenney', 'kenney-data.js'),
    os.path.join('lib', 'peerjs.min.js'), os.path.join('lib', 'peerjs-LICENSE.txt'),
}


def copy_tree(out):
    if os.path.exists(out):
        shutil.rmtree(out)
    for dp, dns, fns in os.walk(ROOT):
        rel = os.path.relpath(dp, ROOT)
        dns[:] = sorted(d for d in dns if d not in SKIP_DIRS and not d.startswith('.'))
        for fn in sorted(fns):
            r = os.path.normpath(os.path.join(rel, fn))
            if r in SKIP_FILES or fn.startswith('.'):
                continue
            dst = os.path.join(out, r)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copy2(os.path.join(dp, fn), dst)


def patch_index(out, netlib_id):
    p = os.path.join(out, 'index.html')
    s = open(p, encoding='utf-8').read()

    def sub(pattern, repl, count=1):
        nonlocal s
        s2, n = re.subn(pattern, repl, s, count=count, flags=re.S)
        if n != count:
            sys.exit(f'build_poki: pattern not found: {pattern}')
        s = s2

    sub(r'\s*<meta name="claude:search"[^>]*>', '')
    sub(r'\s*<link rel="manifest"[^>]*>', '')
    sub(r'\s*<meta name="(?:mobile-web-app-capable|apple-mobile-web-app-capable|apple-mobile-web-app-status-bar-style)"[^>]*>', '', 3)
    flag = "window.LPR_PLATFORM = 'poki';"
    if netlib_id:
        flag += f" window.LPR_NETLIB_ID = '{netlib_id}';"
    head = (f'<script>{flag}</script>\n'
            f'<script src="{SDK}"></script>\n'
            '<script src="lib/netlib.min.js"></script>\n')
    sub(r'(<script type="importmap">)', head.replace('\\', '\\\\') + r'\1')
    sub(r'\s*<script src="lib/peerjs\.min\.js"></script>', '')
    # no links out of the game: keep the credit as plain text
    s, _ = re.subn(r'<a href="https?://[^"]*"[^>]*>(.*?)</a>', r'\1', s)
    if re.search(r'href="https?://', s):
        sys.exit('build_poki: external link left in index.html')
    open(p, 'w', encoding='utf-8').write(s)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out')
    ap.add_argument('--netlib-id', default='', help='game id for Poki Netlib (use your Poki game id)')
    a = ap.parse_args()
    if a.netlib_id and not re.fullmatch(r'[A-Za-z0-9-]{4,64}', a.netlib_id):
        sys.exit('build_poki: --netlib-id may only contain letters, digits and dashes')
    out = os.path.abspath(a.out)
    if out == ROOT or out.startswith(ROOT + os.sep):
        sys.exit('build_poki: choose an output folder outside the project')
    copy_tree(out)
    patch_index(out, a.netlib_id)
    size = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(out) for f in fs)
    print(f'Poki build written to {out} ({size / 1e6:.2f} MB)')


if __name__ == '__main__':
    main()
