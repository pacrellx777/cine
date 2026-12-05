#!/usr/bin/env python3
"""Notas de FilmAffinity de todas las películas de la app, SIN inteligencia artificial (5-dic-2026).

Busca cada película en el buscador de FilmAffinity (título original y, si no sale, el español),
elige el resultado del mismo año (±1) y, si hay director, el que coincide, y guarda nota y votos en
datos/filmaffinity.json. La app enseña esa nota en todas las películas (también sin veredicto) y
preparar.py se la pasa a la rutina de veredictos, que así no tiene que buscarla.

Ojo: FilmAffinity bloquea los servidores (Cloudflare 403 desde Hetzner y desde la nube de Claude);
desde el PC de casa funciona. Por eso corre en el PC.

Uso: python herramientas/filmaffinity.py [--todas] [--max N] [--subir]
     python herramientas/filmaffinity.py --top [--subir]   (las mejores de los últimos años -> datos/fa_top.json)
  sin --todas: solo las que no tienen nota o la tienen con < 500 votos o de hace más de 7 días.
  --subir: al terminar, commit y push de datos/filmaffinity.json.
Solo biblioteca estándar. Una búsqueda cada ~9 s (a ~3 s FilmAffinity corta tras ~100): 400 películas, ~1 h.
Si corta (429), guarda, espera 15 min y sigue (hasta 4 veces).
"""
import argparse, datetime as dt, html, json, os, random, re, subprocess, sys, time, unicodedata
import urllib.parse, urllib.request

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
D = lambda n: os.path.join(RAIZ, "datos", n)
HOY = dt.date.today().isoformat()
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"


def leer(n, defecto):
    try: return json.load(open(D(n), encoding="utf-8"))
    except (OSError, ValueError): return defecto


def norm(s):
    s = unicodedata.normalize("NFKD", (s or "").lower())
    return re.sub(r"[^a-z0-9]+", " ", "".join(c for c in s if not unicodedata.combining(c))).strip()


def buscar(texto, anio=None):
    """Con año, la búsqueda avanzada (por título y años ±1): la simple pierde títulos cortos («Yi Yi»)."""
    if anio:
        url = ("https://www.filmaffinity.com/es/advsearch.php?stype%5B%5D=title&stext=" + urllib.parse.quote(texto)
               + f"&fromyear={anio - 1}&toyear={anio + 1}")
    else:
        url = "https://www.filmaffinity.com/es/search.php?stext=" + urllib.parse.quote(texto)
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "es-ES,es;q=0.9"})
    with urllib.request.urlopen(req, timeout=30) as r:
        final, s = r.geturl(), r.read().decode("utf-8", "replace")
    if "/film" in final and "search.php" not in final:  # un solo resultado: va directo a la ficha
        return [ficha(final, s)]
    out = []
    for b in s.split('class="row movie-card')[1:]:
        m = re.search(r'href="(https://www\.filmaffinity\.com/es/film\d+\.html)">([^<]+)</a>', b)
        if not m: continue
        nota = re.search(r'class="avg mx-0">([\d,]+)<', b)
        votos = re.search(r'class="count[^"]*">([\d.]+)', b)
        anio = re.search(r'mc-year[^>]*>(\d{4})<', b)
        dirs = re.findall(r'mc-director.*?</div>', b, re.S)
        out.append({"url": m.group(1), "titulo": html.unescape(m.group(2)).strip(),
                    "anio": int(anio.group(1)) if anio else None,
                    "nota": float(nota.group(1).replace(",", ".")) if nota else None,
                    "votos": int(votos.group(1).replace(".", "")) if votos else 0,
                    "directores": re.findall(r'title="([^"]+)"', dirs[0]) if dirs else [],
                    "serie": "(Serie de TV)" in b or "(Miniserie de TV)" in b})
    return out


def ficha(url, s):
    nota = re.search(r'id="movie-rat-avg"[^>]*>\s*([\d,]+)', s)
    votos = re.search(r'id="movie-count-rat"[^>]*>.*?<span[^>]*>([\d.]+)', s, re.S)
    anio = re.search(r'itemprop="datePublished">(\d{4})', s)
    tit = re.search(r'<span itemprop="name">([^<]+)', s)
    return {"url": url, "titulo": html.unescape(tit.group(1)).strip() if tit else "",
            "anio": int(anio.group(1)) if anio else None,
            "nota": float(nota.group(1).replace(",", ".")) if nota else None,
            "votos": int(votos.group(1).replace(".", "")) if votos else 0, "directores": [], "serie": False}


def elegir(res, anio, dirs):
    """El del mismo año (±1); si hay varios, el que comparte director; si no, el de más votos."""
    res = [r for r in res if not r["serie"]]
    if anio: res = [r for r in res if r["anio"] and abs(r["anio"] - anio) <= 1]
    if not res: return None
    ap = {norm(d).split()[-1] for d in dirs if norm(d)}
    con_dir = [r for r in res if ap & {norm(d).split()[-1] for d in r["directores"] if norm(d)}]
    return max(con_dir or res, key=lambda r: (r["anio"] == anio, r["votos"]))


def peliculas():
    seg = leer("seguimiento.json", {"peliculas": {}}).get("peliculas", {})
    ver = leer("veredictos.json", {"peliculas": {}}).get("peliculas", {})
    out = {k: {"titulo": p.get("titulo"), "titulo_es": p.get("jw_titulo"), "anio": p.get("anio"),
               "directores": p.get("directores") or []} for k, p in seg.items()}
    for k, v in ver.items():
        if k.startswith("x:") and k not in out:
            out[k] = {"titulo": v.get("titulo"), "titulo_es": v.get("titulo_es"), "anio": v.get("anio"),
                      "directores": v.get("directores") or []}
    return out


# --top (5-dic-2026): las mejores de FilmAffinity de los últimos años, en general y en los géneros de Pablo.
# El servidor (fuentes.py) las mete en la app como una fuente más: «FilmAffinity 7,8 (25.000 votos)».
# 5-dic-2026: las páginas por género (genres=TE, TH, DR, CF) dan 404: FilmAffinity cambió el filtro. Solo el general.
TOP_GENEROS = {"": "todas"}
TOP_MIN_NOTA, TOP_MIN_VOTOS = 6.8, 1000


def top_pagina(genero, desde, hasta):
    url = ("https://www.filmaffinity.com/es/topgen.php?genres=" + genero + "&chv=0&orderby=avg&movietype=movie%7C"
           f"&country=&fromyear={desde}&toyear={hasta}&ratingcount=3&runtimemin=0&runtimemax=7")
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "es-ES,es;q=0.9"})
    with urllib.request.urlopen(req, timeout=30) as r:
        s = r.read().decode("utf-8", "replace")
    # Copia local de la página (fuera del repo) para poder arreglar el lector sin volver a pedirla.
    with open(os.path.join(os.path.expanduser("~"), f"cine-fa-top-{genero or 'todas'}.html"), "w", encoding="utf-8") as f:
        f.write(s)
    out = []
    for b in re.split(r'class="[^"]*movie-card', s)[1:]:
        m = re.search(r'href="(https://www\.filmaffinity\.com/es/film\d+\.html)"[^>]*>\s*([^<]+?)\s*</a>', b)
        nota = re.search(r'class="[^"]*avg[^"]*"[^>]*>\s*([\d],[\d])\s*<', b)
        votos = re.search(r'class="[^"]*(?:count|rat-count)[^"]*"[^>]*>\s*([\d.]+)', b)
        anio = re.search(r'(?:mc-year|ye-w)[^>]*>\s*(\d{4})', b) or re.search(r'\((\d{4})\)', b)
        dirs = re.findall(r'mc-director.*?</div>', b, re.S)
        if not (m and nota): continue
        out.append({"url": m.group(1), "titulo": html.unescape(m.group(2)).strip(),
                    "anio": int(anio.group(1)) if anio else None,
                    "nota": float(nota.group(1).replace(",", ".")), "votos": int(votos.group(1).replace(".", "")) if votos else 0,
                    "directores": re.findall(r'title="([^"]+)"', dirs[0]) if dirs else []})
    return out


def top(a):
    hasta = dt.date.today().year; desde = hasta - 2
    pelis = {}
    for g, nombre in TOP_GENEROS.items():
        try:
            res = top_pagina(g, desde, hasta)
        except Exception as e:
            print(f"  {nombre}: error ({e}); se sigue con lo demás", flush=True); time.sleep(10); continue
        buenas = [r for r in res if r["nota"] >= TOP_MIN_NOTA and r["votos"] >= TOP_MIN_VOTOS]
        print(f"  {nombre}: {len(res)} en la página, {len(buenas)} con {TOP_MIN_NOTA}+ y {TOP_MIN_VOTOS}+ votos", flush=True)
        for r in buenas:
            x = pelis.setdefault(r["url"], {**r, "generos": []})
            x["generos"].append(nombre)
        time.sleep(9 + 4 * random.random())
    if len(pelis) < 10:
        print("Muy pocas películas: FilmAffinity ha cambiado o corta. No se toca fa_top.json."); sys.exit(1)
    d = {"fecha": HOY, "desde": desde, "hasta": hasta, "min_nota": TOP_MIN_NOTA, "min_votos": TOP_MIN_VOTOS,
         "peliculas": sorted(pelis.values(), key=lambda r: -r["nota"])}
    json.dump(d, open(D("fa_top.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"Hecho: {len(pelis)} en fa_top.json")
    if a.subir:
        g = lambda *x: subprocess.run(["git", "-C", RAIZ, *x], check=True)
        g("add", "datos/fa_top.json")
        if subprocess.run(["git", "-C", RAIZ, "diff", "--cached", "--quiet"]).returncode != 0:
            g("commit", "-q", "-m", f"FilmAffinity top: {len(pelis)} películas ({HOY}, desde el PC)")
            g("pull", "-q", "--rebase"); g("push", "-q")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--top", action="store_true")
    ap.add_argument("--todas", action="store_true")
    ap.add_argument("--max", type=int, default=1000)
    ap.add_argument("--subir", action="store_true")
    a = ap.parse_args()
    if a.top: return top(a)
    fa = leer("filmaffinity.json", {"peliculas": {}})
    hechas = fa["peliculas"]
    lista = []
    for k, p in peliculas().items():
        h = hechas.get(k)
        viejo = not h or not h.get("nota") or (h.get("votos") or 0) < 500 or \
            (dt.date.fromisoformat(h.get("fecha", "2000-01-01")) < dt.date.today() - dt.timedelta(days=7))
        if a.todas or viejo: lista.append((k, p))
    print(f"{len(lista)} películas que mirar (de {len(peliculas())}).", flush=True)
    bien = sin = fallos = 0
    for i, (k, p) in enumerate(lista[:a.max], 1):
        r, cortes = None, 0
        while True:
            try:
                for t in dict.fromkeys(x for x in (p["titulo"], p["titulo_es"]) if x):
                    r = elegir(buscar(t, p["anio"]), p["anio"], p["directores"])
                    time.sleep(7 + 4 * random.random())  # despacio: a ~3 s FilmAffinity corta (429) tras ~100
                    if r: break
                break
            except Exception as e:
                if ("429" in str(e) or "403" in str(e)) and cortes < 4:
                    cortes += 1; guardar(fa)
                    print(f"  FilmAffinity corta ({e}): espera 15 min y sigue ({cortes}/4)", flush=True)
                    time.sleep(900); continue
                r = "error"; break
        if r == "error":  # una que falla no para las demás
            fallos += 1; print(f"  {i:>3} ERROR {k}", flush=True)
            if cortes >= 4: print("  FilmAffinity sigue cortando: se para y se guarda lo hecho."); break
            continue
        if r and r["nota"] is not None:
            hechas[k] = {"nota": r["nota"], "votos": r["votos"], "url": r["url"], "titulo_fa": r["titulo"],
                         "anio_fa": r["anio"], "fecha": HOY}
            bien += 1; print(f"  {i:>3} {p['titulo']} ({p['anio']}) -> FA {r['nota']} ({r['votos']} votos) {r['titulo']}", flush=True)
        else:
            if k in hechas: hechas[k]["fecha"] = HOY
            sin += 1; print(f"  {i:>3} {p['titulo']} ({p['anio']}) -> sin nota todavía", flush=True)
        if i % 20 == 0: guardar(fa)
    guardar(fa)
    print(f"Hecho: {bien} con nota, {sin} sin nota, {fallos} errores. Total en el archivo: {len(hechas)}.")
    if a.subir: subir(bien)


def guardar(fa):
    fa["actualizado"] = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    tmp = D("filmaffinity.json.tmp")
    json.dump(fa, open(tmp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    os.replace(tmp, D("filmaffinity.json"))


def subir(n):
    g = lambda *x: subprocess.run(["git", "-C", RAIZ, *x], check=True)
    g("add", "datos/filmaffinity.json")
    if subprocess.run(["git", "-C", RAIZ, "diff", "--cached", "--quiet"]).returncode == 0: return
    g("commit", "-q", "-m", f"FilmAffinity: {n} notas ({HOY}, desde el PC)")
    g("pull", "-q", "--rebase"); g("push", "-q")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
