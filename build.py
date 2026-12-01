"""Cifra data.src.json -> data.enc.js usando los usuarios de users.json.
Uso: python build.py   (users.json: {"usuario": "clave", ...})"""
import json, os, sys, base64
from hashlib import pbkdf2_hmac
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ITER = 600_000
here = os.path.dirname(os.path.abspath(__file__))
users = json.load(open(os.environ.get('USERS_FILE', os.path.join(here, 'users.json')), encoding='utf-8'))
src = open(os.path.join(here, 'data.src.json'), 'rb').read()
b64 = lambda b: base64.b64encode(b).decode()

for u, p in users.items():
    if len(p) < 12 or 'CAMBIAR' in p.upper():
        sys.exit(f'Clave de "{u}" insegura: usa al menos 12 caracteres y cámbiala en users.json')

K, iv = os.urandom(32), os.urandom(12)
enc = {'iter': ITER, 'iv': b64(iv), 'ct': b64(AESGCM(K).encrypt(iv, src, None)), 'users': []}
for u, p in users.items():
    salt, uiv = os.urandom(16), os.urandom(12)
    key = pbkdf2_hmac('sha256', f'{u.strip().lower()}:{p}'.encode(), salt, ITER, 32)
    enc['users'].append({'salt': b64(salt), 'iv': b64(uiv), 'wk': b64(AESGCM(key).encrypt(uiv, K, None))})
open(os.path.join(here, 'data.enc.js'), 'w').write('const ENC = ' + json.dumps(enc) + ';\n')
print(f'data.enc.js generado para {len(users)} usuario(s)')
