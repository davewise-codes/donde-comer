"""Monta el vídeo de presentación a partir de las capturas de promo/capturas/.

Uso:  python3 promo/montar.py        (necesita Pillow y ffmpeg)
Salida: promo/donde-comer.mp4 y promo/donde-comer.srt

Estilo: blanco, pausado. Zooms suaves sobre las capturas (con aceleración y frenado, como Screen Studio),
fundidos lentos a blanco entre escenas y subtítulos cortos en una píldora blanca.
"""
import math, subprocess
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

RAIZ = Path(__file__).resolve().parent
CAP = RAIZ / "capturas"
W, H, FPS = 1920, 1080, 30
CW, CH = 3840, 2160                    # lienzo de trabajo (2x) para que los zooms no pierdan nitidez
FUNDIDO = 1.4                          # segundos de fundido (a blanco) entre escenas
FONDO = (244, 244, 244)
HN = "/System/Library/Fonts/HelveticaNeue.ttc"
fuente = lambda tam, peso=0: ImageFont.truetype(HN, tam, index={"regular": 0, "bold": 1, "light": 7, "medium": 10}[peso] if isinstance(peso, str) else peso)


# ---------- Lienzos ----------
def redondear(im, r):
    m = Image.new("L", im.size, 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, im.width - 1, im.height - 1), r, fill=255)
    return m


def ventana(nombre, escala=0.84, fondo=FONDO, radio=34):
    """Captura de escritorio como ventana flotante con sombra suave."""
    im = Image.open(CAP / nombre).convert("RGB")
    w, h = int(CW * escala), int(CH * escala)
    im = im.resize((w, h), Image.LANCZOS)
    c = Image.new("RGB", (CW, CH), fondo)
    x, y = (CW - w) // 2, (CH - h) // 2
    sombra = Image.new("L", (CW, CH), 0)
    ImageDraw.Draw(sombra).rounded_rectangle((x, y + 24, x + w, y + h + 24), radio, fill=60)
    c.paste((0, 0, 0), (0, 0), sombra.filter(ImageFilter.GaussianBlur(48)))
    c.paste(im, (x, y), redondear(im, radio))
    return c


def movil(nombre, fondo=FONDO):
    """Captura de móvil dentro de un marco sencillo."""
    im = Image.open(CAP / nombre).convert("RGB")
    h = int(CH * 0.84); w = int(im.width * h / im.height)
    im = im.resize((w, h), Image.LANCZOS)
    c = Image.new("RGB", (CW, CH), fondo)
    b = 22
    x, y = (CW - w) // 2, (CH - h) // 2
    sombra = Image.new("L", (CW, CH), 0)
    ImageDraw.Draw(sombra).rounded_rectangle((x - b, y - b + 24, x + w + b, y + h + b + 24), 110, fill=70)
    c.paste((0, 0, 0), (0, 0), sombra.filter(ImageFilter.GaussianBlur(50)))
    ImageDraw.Draw(c).rounded_rectangle((x - b, y - b, x + w + b, y + h + b), 110, fill=(17, 17, 17))
    c.paste(im, (x, y), redondear(im, 90))
    return c


def plano(nombre):
    """Escena de promo/escenas.html, ya diseñada sobre blanco."""
    return Image.open(CAP / nombre).convert("RGB").resize((CW, CH), Image.LANCZOS)


def portada(titulo, linea, foto=True):
    c = Image.new("RGB", (CW, CH), (255, 255, 255))
    d = ImageDraw.Draw(c)
    y = CH // 2 - (230 if foto else 90)
    if foto:
        a = Image.open(RAIZ.parent / "img/autor.jpg").convert("RGB").resize((240, 240), Image.LANCZOS)
        c.paste(a, ((CW - 240) // 2, y), redondear(a, 120))
        y += 330
    f1, f2 = fuente(150, "bold"), fuente(64, "regular")
    d.text((CW // 2, y), titulo, font=f1, fill=(17, 17, 17), anchor="mt")
    d.text((CW // 2, y + 200), linea, font=f2, fill=(138, 138, 138), anchor="mt")
    return c


def capitulo(texto):
    c = Image.new("RGB", (CW, CH), (255, 255, 255))
    ImageDraw.Draw(c).text((CW // 2, CH // 2), texto, font=fuente(120, "medium"), fill=(17, 17, 17), anchor="mm")
    return c


# Punto dentro de la ventana (u, v en 0..1 de la captura) → coordenadas normalizadas del lienzo.
V = lambda u, v, e=0.84: ((1 - e) / 2 + e * u, (1 - e) / 2 + e * v)
C = (0.5, 0.5)

# ---------- Guion ----------
# Cada escena: lienzo, duración, cámara [(t, (cx, cy), zoom)], subtítulos [(desde, hasta, texto)]
def rotulo(nombre, dur=7.5):
    """Pantalla vacía con el concepto clave, antes de cada escena. Larga, para leerla con calma."""
    return (lambda: plano(nombre), dur, [(0, C, 1.22), (dur, C, 1.26)], [])


ESCENAS = [
    (lambda: portada("Dónde comer", "Una selección de Pablo Briones"), 5.0,
     [(0, C, 1.0), (5, C, 1.04)], []),
    # 1. Qué es
    rotulo("r-que.png"),
    (lambda: ventana("v2-inicio.png"), 8.0,
     [(0, C, 1.0), (1.2, C, 1.0), (4.5, V(.6, .45), 1.3), (8.0, V(.6, .45), 1.34)],
     [(1.0, 7.4, "Todas las listas de Pablo, reunidas en un único mapa.")]),
    # 2. Qué contiene cada ficha
    rotulo("r-ficha.png", 8.0),
    (lambda: ventana("v2-delapio.png"), 9.0,
     [(0, C, 1.0), (1.0, C, 1.0), (4.5, V(.13, .42), 2.2), (9.0, V(.13, .45), 2.3)],
     [(1.0, 8.4, "Cada ficha comienza con lo que Pablo ha probado y contado.")]),
    (lambda: ventana("v2-publicos.png"), 8.0,
     [(0, V(.13, .32), 2.2), (8.0, V(.13, .38), 2.25)],
     [(0.8, 7.4, "Después, valoraciones de terceros y un informe que reúne varias fuentes.")]),
    (lambda: ventana("v2-fuentes.png"), 8.0,
     [(0, V(.13, .6), 2.2), (8.0, V(.13, .72), 2.2)],
     [(0.8, 7.4, "Cada informe cita sus fuentes, junto al horario y los enlaces del sitio.")]),
    rotulo("r-filtros.png", 7.0),
    (lambda: ventana("v2-filtros.png"), 7.0,
     [(0, C, 1.0), (1.0, C, 1.0), (4.0, V(.13, .33), 2.2), (7.0, V(.13, .34), 2.3)],
     [(1.0, 6.4, "Cada lista ofrece sus propios filtros.")]),
    (lambda: ventana("v2-contuit.png"), 6.0,
     [(0, V(.13, .2), 2.4), (6.0, V(.13, .21), 2.6)],
     [(0.8, 5.4, "También pueden verse solo los sitios comentados en X.")]),
    # 3. Mantenimiento
    rotulo("r-mantener.png", 8.0),
    rotulo("r-asistente.png", 8.0),
    rotulo("r-pasos.png", 9.0),
    (lambda: plano("p3-tuit.png"), 14.0,
     [(0, (0.5, 0.36), 1.4), (1.5, (0.5, 0.36), 1.4), (7.5, (0.5, 0.5), 1.4), (14.0, (0.5, 0.64), 1.45)],
     [(1.0, 6.8, "Pablo envía a su asistente el enlace de su tuit."),
      (7.4, 13.4, "El asistente identifica los sitios y completa sus fichas.")]),
    (lambda: ventana("v2-delapio.png"), 6.5,
     [(0, V(.13, .44), 2.3), (6.5, V(.13, .44), 2.45)],
     [(0.8, 6.0, "El tuit queda publicado en la ficha del restaurante.")]),
    # 4. Consulta
    rotulo("r-consulta.png", 7.0),
    (lambda: ventana("v2-filtros.png"), 6.5,
     [(0, V(.13, .3), 1.9), (6.5, V(.13, .34), 2.0)],
     [(0.8, 6.0, "En la web se puede buscar por zona, tipo de sitio o tuits.")]),
    rotulo("r-instalar.png", 8.5),
    (lambda: movil("v2-movil.png"), 6.0,
     [(0, C, 1.0), (6.0, (0.5, 0.42), 1.22)],
     [(0.9, 5.5, "Una vez instalada, funciona como cualquier aplicación.")]),
    rotulo("r-supuesto.png", 7.5),
    rotulo("r-conectar.png", 8.5),
    (lambda: plano("p2-publico.png"), 8.0,
     [(0, C, 1.25), (8.0, (0.5, 0.52), 1.45)],
     [(1.0, 7.4, "El asistente consulta Dónde comer y recomienda sitios de Pablo.")]),
    rotulo("r-respuestas.png", 8.0),
    # 5. Cierre
    (lambda: portada("Dónde comer", "La selección de Pablo Briones, siempre al día"), 5.5,
     [(0, C, 1.04), (5.5, C, 1.0)], []),
]


# ---------- Cámara ----------
def suave(x):  # aceleración y frenado
    return 4 * x ** 3 if x < .5 else 1 - (-2 * x + 2) ** 3 / 2


def camara(kf, t):
    if t <= kf[0][0]:
        return kf[0][1], kf[0][2]
    for (t0, c0, z0), (t1, c1, z1) in zip(kf, kf[1:]):
        if t <= t1:
            k = suave((t - t0) / (t1 - t0)) if t1 > t0 else 1
            z = math.exp(math.log(z0) + (math.log(z1) - math.log(z0)) * k)
            return (c0[0] + (c1[0] - c0[0]) * k, c0[1] + (c1[1] - c0[1]) * k), z
    return kf[-1][1], kf[-1][2]


def encuadre(lienzo, centro, zoom):
    w, h = CW / zoom, CH / zoom
    x = min(max(centro[0] * CW - w / 2, 0), CW - w)
    y = min(max(centro[1] * CH - h / 2, 0), CH - h)
    return lienzo.resize((W, H), Image.BICUBIC, box=(x, y, x + w, y + h))


# ---------- Subtítulos ----------
FS = fuente(40, "medium")


def pildora(texto):
    d = ImageDraw.Draw(Image.new("L", (1, 1)))
    x0, y0, x1, y1 = d.textbbox((0, 0), texto, font=FS)
    pw, ph = x1 - x0 + 72, 84
    im = Image.new("RGBA", (pw + 80, ph + 80), (0, 0, 0, 0))
    s = Image.new("L", im.size, 0)
    ImageDraw.Draw(s).rounded_rectangle((40, 48, 40 + pw, 48 + ph), ph // 2, fill=40)
    im.putalpha(s.filter(ImageFilter.GaussianBlur(16)))
    ImageDraw.Draw(im).rounded_rectangle((40, 40, 40 + pw, 40 + ph), ph // 2, fill=(255, 255, 255, 245))
    ImageDraw.Draw(im).text((40 + pw / 2, 40 + ph / 2), texto, font=FS, fill=(17, 17, 17, 255), anchor="mm")
    return im


def con_alfa(im, a):
    if a >= 1:
        return im
    r, g, b, al = im.split()
    return Image.merge("RGBA", (r, g, b, al.point(lambda v: int(v * a))))


# ---------- Montaje ----------
def main():
    inicio, t = [], 0.0
    for e in ESCENAS:
        inicio.append(t)
        t += e[1] - FUNDIDO
    total = t + FUNDIDO
    subs = [(inicio[i] + a, inicio[i] + b, txt) for i, e in enumerate(ESCENAS) for a, b, txt in e[3]]
    pild = {txt: pildora(txt) for _, _, txt in subs}

    with open(RAIZ / "donde-comer.srt", "w") as f:
        hms = lambda s: f"{int(s // 3600):02}:{int(s % 3600 // 60):02}:{int(s % 60):02},{int(s * 1000 % 1000):03}"
        for n, (a, b, txt) in enumerate(subs, 1):
            f.write(f"{n}\n{hms(a)} --> {hms(b)}\n{txt}\n\n")

    ff = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
                           "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "17",
                           "-preset", "slow", "-movflags", "+faststart", str(RAIZ / "donde-comer.mp4")], stdin=subprocess.PIPE)
    cache = {}
    BLANCO = Image.new("RGB", (W, H), (255, 255, 255))
    for n in range(int(total * FPS)):
        t = n / FPS
        activas = [i for i, e in enumerate(ESCENAS) if inicio[i] <= t < inicio[i] + e[1]]
        for i in list(cache):
            if i not in activas:
                del cache[i]
        capas = []
        for i in activas:
            if i not in cache:
                cache[i] = ESCENAS[i][0]()
            centro, zoom = camara(ESCENAS[i][2], t - inicio[i])
            capas.append((i, encuadre(cache[i], centro, zoom)))
        frame = capas[0][1]
        if len(capas) > 1:  # fundido a blanco: la escena sale y la siguiente entra, sin mezclar textos
            k = min(1, (t - inicio[capas[1][0]]) / FUNDIDO)
            frame = Image.blend(capas[0][1], BLANCO, suave(k * 2)) if k < .5 else Image.blend(BLANCO, capas[1][1], suave(k * 2 - 1))
        for a, b, txt in subs:
            if a <= t <= b:
                al = min(1, (t - a) / .5, (b - t) / .5)
                p = con_alfa(pild[txt], suave(max(0, al)))
                frame = frame.convert("RGBA")
                frame.alpha_composite(p, ((W - p.width) // 2, H - 150 - p.height // 2))
                frame = frame.convert("RGB")
        ff.stdin.write(frame.tobytes())
        if n % (FPS * 10) == 0:
            print(f"{t:5.1f} / {total:.1f} s", flush=True)
    ff.stdin.close()
    ff.wait()
    print(f"Listo: {total:.1f} s")


if __name__ == "__main__":
    main()
