"""Propone etiquetas para los sitios que aún no tienen, a partir del nombre, el plato y la nota.

Uso:  python3 scripts/etiquetar.py
- Vocabulario en data/etiquetas.csv (Pablo lo puede ampliar o cambiar).
- Solo rellena la columna `etiquetas` de los sitios que la tienen vacía: nunca pisa lo puesto a mano
  o por un agente. Las etiquetas automáticas son un punto de partida, no una verdad.
"""
import csv, re
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
DATOS, VOCAB = RAIZ / "data/restaurantes.csv", RAIZ / "data/etiquetas.csv"

vocab = list(csv.DictReader(VOCAB.open(newline="", encoding="utf-8-sig")))
with DATOS.open(newline="", encoding="utf-8-sig") as f:
    lector = csv.DictReader(f)
    columnas, filas = lector.fieldnames, list(lector)

n = 0
for r in filas:
    if r.get("etiquetas"):
        continue
    texto = f" {r['nombre']} {r['plato']} {r['nota']} ".lower()
    tags = [v["id"] for v in vocab if any(p and p in texto for p in v["palabras"].split(";"))]
    if tags:
        r["etiquetas"] = ";".join(tags)
        n += 1

with DATOS.open("w", newline="") as f:
    w = csv.DictWriter(f, columnas, lineterminator="\n")
    w.writeheader()
    w.writerows(filas)
print(f"{n} sitios etiquetados")
