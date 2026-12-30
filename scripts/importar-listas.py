"""Importa las listas públicas de Google Maps de data/listas.csv a data/restaurantes.csv.

Uso:  python3 scripts/importar-listas.py

- Lee cada lista con la misma llamada interna que usa la web de Google Maps al abrir
  una lista compartida. NO es una API oficial: si Google la cambia, esto dejará de
  funcionar, pero la web seguirá mostrando lo último importado.
- Lo que ya está en restaurantes.csv manda: correcciones, estado (cerrado/retirado) y ficha se conservan.
  De Google solo se completan campos vacíos y se añaden los sitios nuevos de sus listas.
- Los sitios añadidos a mano o por el asistente se conservan aunque no estén en ninguna lista.
- Marca como retirados (no los borra) los sitios que ya no están en su lista. Si una lista no se puede
  leer, sus sitios no se tocan; si no se puede leer ninguna, no se cambia nada.
- Los ids no cambian nunca: los enlaces compartidos siguen funcionando.
"""
import csv, json, re, sys, time, unicodedata, urllib.error, urllib.parse, urllib.request
from datetime import datetime, timezone
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
LISTAS, DATOS = RAIZ / "data/listas.csv", RAIZ / "data/restaurantes.csv"
COLUMNAS = ["id", "nombre", "zona", "grupo", "localidad", "lat", "lng", "cocina", "precio",
            "imprescindible", "plato", "recomienda", "nota", "resena", "direccion", "maps_url", "foto", "anadido", "estado",
            "descripcion", "web", "instagram", "telefono", "reservas", "horario", "enlaces", "etiquetas", "puntuaciones", "tuits", "informe", "criticas"]
MANUALES = ["cocina", "precio", "imprescindible", "plato", "foto", "resena", "descripcion", "web",
            "instagram", "telefono", "reservas", "horario", "enlaces", "etiquetas", "puntuaciones", "tuits", "informe", "criticas"]
UA = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"}


def pedir(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
        return r.geturl(), r.read().decode("utf-8")


def id_lista(url):
    m = re.search(r"placelists/list/([\w-]+)", url) or re.search(r"!2s([\w-]+)!3e3", url)
    if not m:
        # Enlace corto: seguir la redirección. Con "?g_st=i" (compartido desde el iPhone) y
        # un navegador, Google responde con una página intermedia para abrir la app en vez
        # de redirigir; sin ese parámetro redirige directamente a la lista.
        # Solo se lee la primera redirección (la siguiente puede ir a la página de cookies).
        corto = url.split("?")[0]
        class SinSeguir(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, *a, **k):
                return None
        try:
            urllib.request.build_opener(SinSeguir).open(
                urllib.request.Request(corto, headers={"User-Agent": "curl/8"}), timeout=30)
        except urllib.error.HTTPError as e:
            url = e.headers.get("Location", "")
        m = re.search(r"placelists/list/([\w-]+)", url) or re.search(r"!2s([\w-]+)!3e3", url)
    return m and m.group(1)


def leer_lista(lid):
    pb = f"!1m4!1s{lid}!2e1!3m1!1e1!2e2!3e2!4i500!16b1"
    _, txt = pedir("https://www.google.com/maps/preview/entitylist/getlist?authuser=0&hl=es&gl=es&pb=" + urllib.parse.quote(pb))
    datos = json.loads(txt.split("\n", 1)[1])[0]
    sitios = []
    for it in datos[8] or []:
        try:
            lugar = it[1]
            lat, lng = lugar[5][2], lugar[5][3]
            cid = int(lugar[6][1]) % (1 << 64)          # el id de Google viene con signo
            direccion = lugar[4] or lugar[2] or ""
            ts = it[9][0] if it[9] else None
        except (TypeError, IndexError):
            continue
        sitios.append({
            "nombre": it[2], "nota": it[3] or "", "lat": f"{lat:.6f}", "lng": f"{lng:.6f}",
            "direccion": direccion, "localidad": localidad(direccion),
            "maps_url": f"https://maps.google.com/?cid={cid}",
            "anadido": datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%d") if ts else "",
        })
    return datos[4], sitios


def localidad(direccion):
    # "C. Fuente-C, 4, 18680 Salobreña, Granada, España" -> "Salobreña"
    m = re.search(r"\b\d{4,5}(?:-\d{3})?\s+([^,]+)", direccion)
    if m:
        return m.group(1).strip()
    partes = [p.strip() for p in direccion.split(",")]
    return partes[-3] if len(partes) >= 3 else ""


def slug(s):
    s = unicodedata.normalize("NFD", s).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def cid(url):
    m = re.search(r"[?&]cid=(\d+)", url or "")
    return m and m.group(1)


def cerca(a, b, metros=150):
    try:
        dlat = (float(a["lat"]) - float(b["lat"])) * 111000
        dlng = (float(a["lng"]) - float(b["lng"])) * 111000 * 0.75
        return (dlat * dlat + dlng * dlng) ** 0.5 < metros
    except (KeyError, ValueError):
        return False


def main():
    previas, cols_extra = [], []
    if DATOS.exists():
        with DATOS.open(newline="", encoding="utf-8-sig") as f:   # utf-8-sig: tolera el BOM que añade Excel
            lector = csv.DictReader(f)
            previas = list(lector)
            cols_extra = [c for c in (lector.fieldnames or []) if c not in COLUMNAS]
    por_cid = {cid(r.get("maps_url")): r for r in previas if cid(r.get("maps_url"))}
    sin_cid = [r for r in previas if not cid(r.get("maps_url"))]   # añadidos a mano o por el asistente
    usados = {r["id"] for r in previas if r.get("id")}              # los ids existentes no cambian nunca
    filas, vistos, emparejadas, zonas_rotas, leidas = [], set(), set(), set(), 0
    for fuente in csv.DictReader(LISTAS.open(newline="", encoding="utf-8-sig")):
        for intento in range(3):  # Google a veces falla puntualmente: se reintenta
            try:
                titulo, sitios = leer_lista(id_lista(fuente["url"]))
                break
            except Exception as e:
                error = e
                time.sleep(3)
        else:  # una lista rota no para las demás, y sus sitios se quedan como estaban
            print(f"  ✗ {fuente['lista']}: {error}", file=sys.stderr)
            zonas_rotas.add(fuente["lista"])
            continue
        leidas += 1
        print(f"  ✓ {fuente['lista']}: {len(sitios)}", file=sys.stderr)
        for s in sitios:
            c = cid(s["maps_url"])
            if c in vistos:
                continue
            vistos.add(c)
            previo = por_cid.get(c)
            if not previo:   # ¿lo añadió el asistente antes de que Pablo lo guardara en Google?
                previo = next((r for r in sin_cid if id(r) not in emparejadas and slug(r.get("nombre", "")) == slug(s["nombre"]) and cerca(r, s)), None)
            if previo:
                # Ya existía: se conserva todo lo que haya en el CSV (correcciones, estado, ficha).
                # De Google solo se completa lo que esté vacío y se actualiza su nota en la lista.
                emparejadas.add(id(previo))
                fila = dict(previo)
                for k in ("nombre", "lat", "lng", "direccion", "localidad", "anadido"):
                    fila[k] = fila.get(k) or s[k]
                fila["maps_url"] = s["maps_url"]
                fila["zona"] = fila.get("zona") or fuente["lista"]
                fila["grupo"] = fila.get("grupo") or fuente["grupo"]
            else:
                base = f"{slug(fuente['lista'])[:4]}-{slug(s['nombre'])[:24]}".strip("-")
                id_, n = base, 2
                while id_ in usados:
                    id_, n = f"{base}-{n}", n + 1
                usados.add(id_)
                fila = {**s, "id": id_, "zona": fuente["lista"], "grupo": fuente["grupo"], "estado": "", "nota": ""}
            # En Google, la nota suele ser "Recomendación <chef>" o el plato a pedir.
            nota = re.sub(r"\s+", " ", s["nota"]).strip()
            m = re.match(r"recomendaci[oó]n( de)?\s+(.+)", nota, re.I)
            if m:
                fila["recomienda"] = fila.get("recomienda") or m.group(2)
            elif nota and len(nota) <= 60:
                if nota != fila.get("nota"):   # si ya se guardó como comentario, no se duplica
                    fila["plato"] = fila.get("plato") or nota
            elif nota and not fila.get("nota"):
                fila["nota"] = nota
            filas.append(fila)
        time.sleep(1)
    if not leidas:
        sys.exit("No se ha podido leer ninguna lista: no se cambia nada.")
    for r in previas:
        if id(r) in emparejadas or cid(r.get("maps_url")) in vistos:
            continue
        if not cid(r.get("maps_url")) or r.get("zona") in zonas_rotas or r.get("estado"):
            filas.append(r)   # añadido a mano, de una lista que hoy no se pudo leer, o ya cerrado/retirado
        else:
            filas.append({**r, "estado": "retirado"})   # desapareció de su lista: se conserva marcado
    with DATOS.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, COLUMNAS + cols_extra, extrasaction="ignore", lineterminator="\n")
        w.writeheader()
        w.writerows(filas)
    print(f"{len(filas)} sitios en {DATOS.relative_to(RAIZ)}" + (f" · listas sin leer: {', '.join(sorted(zonas_rotas))}" if zonas_rotas else ""), file=sys.stderr)
    if zonas_rotas:
        sys.exit(1)   # que la Action no publique un resultado incompleto sin que nadie lo vea


if __name__ == "__main__":
    main()
