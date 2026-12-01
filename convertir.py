"""Convierte las descargas de QuickSight (proyectos y reuniones) en data.src.json.
Uso: python convertir.py [proyectos.xlsx] [reuniones.xlsx]
Sin argumentos toma, de la carpeta Descargas, el archivo más reciente de cada tipo."""
import glob, json, os, re, sys, unicodedata, datetime
import openpyxl

here = os.path.dirname(os.path.abspath(__file__))
dl = os.path.join(os.path.expanduser('~'), 'Downloads')
MES = {'ene': 1, 'feb': 2, 'mar': 3, 'abr': 4, 'may': 5, 'jun': 6, 'jul': 7, 'ago': 8, 'sep': 9, 'oct': 10, 'nov': 11, 'dic': 12}

def latest(pattern):
    fs = glob.glob(os.path.join(dl, pattern))
    if not fs: sys.exit(f'No encontré en Descargas ningún archivo "{pattern}"')
    return max(fs, key=os.path.getmtime)

def norm(s):
    s = unicodedata.normalize('NFD', str(s or '').lower()).encode('ascii', 'ignore').decode()
    return re.sub(r'[^a-z0-9]', '', s)

def fecha(v):
    if isinstance(v, (datetime.datetime, datetime.date)): return v.strftime('%Y-%m-%d')
    m = re.match(r'\s*([a-zA-Z]{3})[a-z]*\.?\s+(\d{1,2}),\s*(\d{4})', str(v or ''))
    return f'{m.group(3)}-{MES[m.group(1).lower()]:02d}-{int(m.group(2)):02d}' if m else None

def filas(path):
    """Devuelve las filas debajo del encabezado real (la fila que contiene 'ProcessID' o 'MeetingID')."""
    rows = list(openpyxl.load_workbook(path, read_only=True).active.iter_rows(values_only=True))
    i = next(k for k, r in enumerate(rows) if r and any(str(c).strip() in ('ProcessID', 'MeetingID') for c in r if c))
    h = [str(c).strip() for c in rows[i]]
    return [dict(zip(h, r)) for r in rows[i + 1:] if r and any(c is not None for c in r)]

pp = sys.argv[1] if len(sys.argv) > 1 else latest('Creaci*Processid*.xlsx')
pr = sys.argv[2] if len(sys.argv) > 2 else latest('Reuniones_efectivas*.xlsx')
eq = json.load(open(os.path.join(here, 'equipo.json'), encoding='utf-8'))
team = set(eq['team1'])
nul = lambda v: None if v is None or str(v).strip().lower() in ('', 'null') else str(v).strip()

proy = []
for r in filas(pp):
    c = fecha(r.get('Creación'))
    if not c or not r.get('ProcessID'): continue          # descarta filas de encabezado repetido
    mrr = nul(r.get('MRR'))
    ej = nul(r.get('Ejecutivo'))
    proy.append({'id': int(r['ProcessID']), 'c': c, 'f': fecha(r.get('FIn_Imp')), 'e': nul(r.get('Etapa')),
                 'mrr': round(float(mrr), 4) if mrr else None, 'ej': ej, 'co': 'Consultoría PYME' if ej in team else ej,
                 'mo': nul(r.get('MRiesgo')), 'ca': nul(r.get('Calce_Producto')), 'vn': nul(r.get('Ej VN')),
                 'rut': nul(r.get('RUT')), 'emp': nul(r.get('Empresa'))})
proy.sort(key=lambda x: (x['c'], x['id']))

por_emp = {}
for p in proy: por_emp.setdefault(norm(p['emp']), []).append(p)
reu, sin = [], set()
for r in filas(pr):
    d = fecha(r.get('StartTime')); ps = por_emp.get(norm(r.get('Empresa')))
    if not d or not ps: sin.add(str(r.get('Empresa')).strip()); continue
    p = max((x for x in ps if x['c'] <= d), key=lambda x: x['c'], default=ps[0])   # varias OT de una empresa: la última creada antes de la reunión
    reu.append([p['id'], d, nul(r.get('Ejecutivo'))])
reu.sort(key=lambda x: (x[1], x[0]))

out = {'DATA': {'rows': proy, 'meta_op': eq['meta_op'], 'meta_nc': eq['meta_nc'], 'team1': eq['team1'], 'meetings': reu},
       'CORTE': datetime.date.today().isoformat()}
json.dump(out, open(os.path.join(here, 'data.src.json'), 'w', encoding='utf-8'), ensure_ascii=False)
print(f'{len(proy)} proyectos ({os.path.basename(pp)}), {len(reu)} reuniones ({os.path.basename(pr)})')
if sin: print(f'Reuniones sin proyecto asociado: {len(sin)} empresas, p. ej. {sorted(sin)[:3]}')
