"""Erzeugt kenney/kenney-data.js: Kenneys Modelle (ohne Texturverweis) und Sounds als Base64.
Nur nötig für Umgebungen, die keine Dateien per fetch laden dürfen (z. B. eingebettete Vorschauen).
Aufruf im Projektordner: python3 tools/make_embedded.py"""
import base64, json, os, struct

ROOT = os.path.join(os.path.dirname(__file__), '..')
MODELS = ['track-straight', 'track-corner', 'track-finish', 'track-bump', 'decoration-tents',
          'vehicle-truck-yellow', 'vehicle-truck-red', 'vehicle-truck-green', 'vehicle-truck-purple', 'vehicle-motorcycle']
SOUNDS = {'engine': 'engine.mp3', 'engineMoto': 'engine-motorcycle.mp3', 'skid': 'skid.mp3', 'impact': 'impact.mp3'}

def strip_glb(data):
    clen, _ = struct.unpack('<II', data[12:20])
    js = json.loads(data[20:20 + clen])
    off = 20 + clen
    blen, _ = struct.unpack('<II', data[off:off + 8])
    binc = data[off + 8: off + 8 + blen]
    # Texturverweise entfernen (das Spiel nutzt eine eigene, gemeinsame Textur)
    for k in ('images', 'textures', 'samplers'):
        js.pop(k, None)
    for m in js.get('materials', []):
        pbr = m.get('pbrMetallicRoughness', {})
        pbr.pop('baseColorTexture', None)
        for k in ('normalTexture', 'occlusionTexture', 'emissiveTexture'):
            m.pop(k, None)
    j = json.dumps(js, separators=(',', ':')).encode()
    j += b' ' * ((4 - len(j) % 4) % 4)
    b = binc + b'\0' * ((4 - len(binc) % 4) % 4)
    total = 12 + 8 + len(j) + 8 + len(b)
    return struct.pack('<III', 0x46546C67, 2, total) + struct.pack('<II', len(j), 0x4E4F534A) + j + struct.pack('<II', len(b), 0x004E4942) + b

out = ['// Automatisch erzeugt von tools/make_embedded.py – Kenney "Starter Kit Racing" (CC0)']
out.append('export const MODELS = {')
for name in MODELS:
    data = open(os.path.join(ROOT, 'kenney', 'models', name + '.glb'), 'rb').read()
    out.append(f"  '{name}': '{base64.b64encode(strip_glb(data)).decode()}',")
out.append('};')
out.append('export const AUDIO = {')
for k, f in SOUNDS.items():
    data = open(os.path.join(ROOT, 'kenney', 'audio', f), 'rb').read()
    out.append(f"  {k}: '{base64.b64encode(data).decode()}',")
out.append('};')
path = os.path.join(ROOT, 'kenney', 'kenney-data.js')
open(path, 'w').write('\n'.join(out) + '\n')
print(path, os.path.getsize(path))
