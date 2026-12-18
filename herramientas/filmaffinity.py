#!/usr/bin/env python3
"""Notas de FilmAffinity de todas las películas de la app, SIN inteligencia artificial (5-dic-2026).

Busca primero por el título español y exige coincidencia de título, año y director cuando consta.
Conserva las fichas dudosas en la cola y guarda las notas confirmadas en
datos/filmaffinity.json. La app enseña esa nota en todas las películas (también sin veredicto) y
preparar.py se la pasa a la rutina de veredictos, que así no tiene que buscarla.

Ojo: FilmAffinity bloquea los servidores (Cloudflare 403 desde Hetzner y desde la nube de Claude);
desde el PC de casa funciona. Por eso corre en el PC.

Uso: python herramientas/filmaffinity.py [--todas] [--max N] [--subir]
     python herramientas/filmaffinity.py --top [--subir]   (las mejores de los últimos años -> datos/fa_top.json)
  sin --todas: solo las que no tienen nota o la tienen con < 500 votos o de hace más de 7 días.
  --subir: al terminar, commit y push de datos/filmaffinity.json.
Solo biblioteca estándar. Una búsqueda cada ~22 s: a ~9 s FilmAffinity cortó (429) tras ~75 y, al reintentar,
dejó la IP bloqueada ~6 h (5-dic-2026). Por eso, si corta, guarda y PARA (sale con código 2): sigue al día siguiente.
Orden (6-dic-2026): primero las que tienen veredicto y no tienen nota, luego las demás sin nota, luego repasos.
Repaso: sin nota o < 500 votos, cada 3 días; de los 2 últimos años, cada 14; el resto, cada 90.
Las que FilmAffinity aún no puntúa se apuntan en ~/cine-fa-sin.json para no buscarlas cada día.
--top solo se rehace si fa_top.json tiene 6 días o más (o con --forzar).
--dudosas (11-dic-2026, sí de Pablo): solo las que tienen veredicto y no tienen nota o tienen < 500 votos, sin repetir
  una mirada en 3 días; primero las de < 500 votos (así se ve cuándo pasan de 500 y preparar.py rehace el veredicto).
  Es lo que corre cada día en el PC (cine-fa-semanal.ps1, --max 30). Si 3 seguidas que ya tenían nota salen «sin nota»,
  FilmAffinity está cortando sin decirlo: se para como con un 429. Una nota buena nunca se borra por una vuelta fallida.
"""
import argparse, datetime as dt, html, json, os, random, re, subprocess, sys, time, unicodedata
import urllib.parse, urllib.request
# 13-dic-2026 (sí de Pablo): la ficha de FilmAffinity se identifica por el número de IMDb a través de Wikidata
# (propiedad P480), sin adivinar por título. Solo si Wikidata no la tiene (estrenos muy recientes) se busca por título.

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
D = lambda n: os.path.join(RAIZ, "datos", n)
HOY = dt.date.today().isoformat()
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"


def leer(n, defecto):
    try: return json.load(open(D(n), encoding="utf-8"))
    except (OSError, ValueError): return defecto


def norm(s):
    if not isinstance(s, str):
        return ""
    s = unicodedata.normalize("NFKD", html.unescape(s).casefold())
    return " ".join(re.findall(r"[^\W_]+", "".join(c for c in s if not unicodedata.combining(c))))


def variantes(t):
    """13-dic-2026: «Cartas de Estado (Yellow Letters)» vale como «Cartas de Estado» y como «Yellow Letters»."""
    if not isinstance(t, str):
        return set()
    return {norm(t), norm(re.sub(r"\([^()]*\)", " ", t))} | {norm(x) for x in re.findall(r"\(([^()]+)\)", t)}


def ndir(d):
    return norm(d).replace(" ", "")  # «Kore-eda» = «Koreeda»


def esperados_dir(p):
    return {ndir(x) for d in p.get("directores") or [] for x in re.split(r",| y | & ", d)} - {""}


def coincide(p, r):
    # 13-dic-2026: también el título anterior del catálogo y el de la clave (fu:my wife cries:2026 = «Meine Frau weint»)
    titulos = set().union(*(variantes(p.get(k)) for k in ("titulo", "titulo_es", "jw_titulo", "titulo_antes", "titulo_clave"))) - {""}
    de_fa = set().union(*(variantes(r.get(k)) for k in ("titulo", "titulo_original")))
    if r.get("serie") or not titulos & de_fa:
        return False
    try:
        if abs(int(p["anio"]) - int(r["anio"])) > 1:
            return False
    except (ValueError, KeyError, TypeError):
        return False
    dirs = {ndir(d) for d in r.get("directores") or []} - {""}
    esperados = esperados_dir(p)
    if dirs and not esperados:
        # 11-dic-2026: el catálogo no trae director (74 con veredicto). Antes se descartaba toda ficha con director, aunque
        # fuera la buena. Ahora vale solo con título y año EXACTO; y elegir() sigue exigiendo que encaje una sola ficha.
        return int(p["anio"]) == int(r["anio"])
    return not dirs or bool(dirs & esperados)


def mismo_director_anio(p, r):
    """Último recurso (13-dic-2026): mismo director y MISMO año, sin mirar el título. Nunca una serie."""
    try:
        if r.get("serie") or int(p["anio"]) != int(r["anio"]):
            return False
    except (ValueError, KeyError, TypeError):
        return False
    return bool({ndir(d) for d in r.get("directores") or []} & esperados_dir(p))


def valida(p, r, por=None):
    if por == "wikidata":  # 13-dic-2026: ficha identificada por IMDb -> Wikidata, no por título
        return True
    if por == "director-año":
        return mismo_director_anio(p, r)
    return coincide(p, r)


def oficial(p, h):
    if not h or h.get("dudosa") or not h.get("nota"):
        return False
    return valida(p, {"titulo": h.get("titulo_fa"), "titulo_original": h.get("titulo_original_fa"),
                      "anio": h.get("anio_fa"), "directores": h.get("directores_fa")}, h.get("por"))


def id_ficha(url):
    m = re.fullmatch(r"https?://(?:www[.])?filmaffinity[.]com/[a-z]{2}/film([0-9]+)[.]html", str(url or ""))
    return m.group(1) if m else None


def problema_ficha(p, c, fa, exigir=False):
    """También sirve para revisar fichas antiguas que ya traen metadatos."""
    if c.get("filmaffinity") is None:
        return None
    if not exigir and not any(c.get(k) for k in ("fa_titulo", "fa_anio", "fa_url")):
        return None
    if not id_ficha(c.get("fa_url")):
        return "falta un enlace directo válido a la ficha de FilmAffinity"
    if not coincide(p, {"titulo": c.get("fa_titulo"), "titulo_original": c.get("fa_titulo_original"), "anio": c.get("fa_anio")}):
        # 6-dic-2026: FA da el título en español o en el idioma original («Soudain», «Mujer desconocida») y el
        # catálogo a menudo solo lo tiene en inglés. Si el año cuadra (±1) y hay enlace a la ficha, vale; solo
        # se para el lote si el año no cuadra.
        try:
            if p.get("anio") and c.get("fa_anio") and abs(int(p["anio"]) - int(c["fa_anio"])) > 1:
                return "el año de la ficha no coincide con el catálogo"
        except (TypeError, ValueError):
            return "el año de la ficha no coincide con el catálogo"
    if oficial(p, fa) and id_ficha(fa["url"]) != id_ficha(c["fa_url"]):
        return "la URL identifica una película distinta de la ficha oficial"
    return None


def distinta(nota, otra):
    return isinstance(nota, (int, float)) and isinstance(otra, (int, float)) and abs(round(nota * 100) - round(otra * 100)) >= 30


def descargar(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "es-ES,es;q=0.9"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.geturl(), resp.read().decode("utf-8", "replace")


def buscar(texto, anio=None):
    """Con año, la búsqueda avanzada (por título y años ±1): la simple pierde títulos cortos («Yi Yi»)."""
    if anio:
        url = ("https://www.filmaffinity.com/es/advsearch.php?stype%5B%5D=title&stext=" + urllib.parse.quote(texto)
               + f"&fromyear={anio - 1}&toyear={anio + 1}")
    else:
        url = "https://www.filmaffinity.com/es/search.php?stext=" + urllib.parse.quote(texto)
    final, s = descargar(url)
    if re.fullmatch(r"/es/film\d+\.html", urllib.parse.urlsplit(final).path):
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


def wikidata_fa(imdbs):
    """{imdb: [ids de FilmAffinity]} desde Wikidata (P345 = IMDb, P480 = FilmAffinity). Gratis y sin clave."""
    out, imdbs = {}, sorted(set(i for i in imdbs if i))
    for n in range(0, len(imdbs), 400):
        q = ("SELECT ?imdb ?fa WHERE { VALUES ?imdb { %s } ?f wdt:P345 ?imdb . ?f wdt:P480 ?fa . }"
             % " ".join(f'"{x}"' for x in imdbs[n:n + 400]))
        req = urllib.request.Request("https://query.wikidata.org/sparql",
                                     data=urllib.parse.urlencode({"query": q, "format": "json"}).encode(),
                                     headers={"User-Agent": "cine-app/1.0 (app personal de cine)"})
        r = json.loads(urllib.request.urlopen(req, timeout=120).read())
        for b in r["results"]["bindings"]:
            out.setdefault(b["imdb"]["value"], set()).add(b["fa"]["value"])
        time.sleep(20)
    return {k: sorted(v) for k, v in out.items()}


def actualizar_ids(todas):
    """Rehace datos/fa_ids.json. Si Wikidata falla, se sigue con el de la última vez."""
    viejo = leer("fa_ids.json", {"ids": {}})
    try:
        ids = wikidata_fa(p.get("imdb") for p in todas.values())
    except Exception as e:
        print(f"  Wikidata no responde ({e}); se usa fa_ids.json del {viejo.get('fecha', '?')}.", flush=True)
        return viejo.get("ids", {})
    json.dump({"fecha": HOY, "ids": ids}, open(D("fa_ids.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=0)
    return ids


def ficha_wikidata(p, ids):
    """La URL de la ficha de FilmAffinity según Wikidata, si hay exactamente una."""
    x = ids.get(p.get("imdb") or "") or []
    return f"https://www.filmaffinity.com/es/film{x[0]}.html" if len(x) == 1 else None


def ficha(url, s):
    nota = re.search(r'id="movie-rat-avg"[^>]*>\s*([\d,]+)', s)
    votos = re.search(r'id="movie-count-rat"[^>]*>.*?<span[^>]*>([\d.]+)', s, re.S)
    anio = re.search(r'itemprop="datePublished">(\d{4})', s)
    tit = re.search(r'<span itemprop="name">([^<]+)', s)
    directores = []
    for raw in re.findall(r"""<script[^>]+type=["']application/ld\+json["'][^>]*>(.*?)</script>""", s, re.S | re.I):
        try:
            obj = json.loads(raw)
        except ValueError:
            continue
        nodes = obj if isinstance(obj, list) else obj.get("@graph", [obj]) if isinstance(obj, dict) else []
        for node in nodes:
            if not isinstance(node, dict) or node.get("@type") not in ("Movie", "TVMovie", "TVSeries"):
                continue
            people = node.get("director") or []
            for person in people if isinstance(people, list) else [people]:
                name = person.get("name") if isinstance(person, dict) else person
                if isinstance(name, str) and name:
                    directores.append(name)
    for block in re.findall(r"<dd\b[^>]*>.*?</dd>", s, re.S | re.I):
        if re.search(r"""itemprop=["']director["']|class=["'][^"']*\bdirectors?\b""", block):
            names = re.findall(r"""<span[^>]*itemprop=["']name["'][^>]*>([^<]+)""", block)
            names = names or re.findall(r'<a\b[^>]*title="([^"]+)"', block)
            directores.extend(html.unescape(d.strip()) for d in names)
    orig = re.search(r"<dt[^>]*>\s*Título original\s*</dt>\s*<dd[^>]*>\s*([^<]+)", s, re.I)
    return {"url": url, "titulo": html.unescape(tit.group(1)).strip() if tit else "",
            "anio": int(anio.group(1)) if anio else None,
            "nota": float(nota.group(1).replace(",", ".")) if nota else None,
            "votos": int(votos.group(1).replace(".", "")) if votos else 0, "directores": list(dict.fromkeys(directores)),
            "titulo_original": html.unescape(orig.group(1)).strip() if orig else None,
            "ficha": True, "serie": bool(tit and re.search(r"\((?:mini)?serie de TV\)", tit.group(1), re.I))}


def elegir(res, p, ultimo_recurso=False):
    res = list(res)
    validas = {r["url"]: r for r in res if coincide(p, r)}
    if len(validas) == 1:
        return next(iter(validas.values()))
    if validas or not ultimo_recurso:
        return None  # dos fichas que encajan por título: no se adivina
    # 13-dic-2026 (sí de Pablo): ninguna casa por título (FA lo da en español: «Soudain» = «De repente»).
    # Vale UNA sola con el mismo director y el mismo año exacto; se marca para poder revisarla.
    por_dir = {r["url"]: r for r in res if mismo_director_anio(p, r)}
    if len(por_dir) == 1:
        return {**next(iter(por_dir.values())), "por": "director-año"}
    return None


def consultar(p):
    candidatos = {}
    for titulo in dict.fromkeys(t for t in (p["titulo_es"], p["titulo"]) if t):
        resultados = buscar(titulo, p["anio"])
        time.sleep(18 + 8 * random.random())
        for r in resultados:
            if r["url"] in candidatos:
                continue
            if coincide(p, r) and not r.get("ficha") and not r.get("directores"):
                r = ficha(*descargar(r["url"]))
                time.sleep(18 + 8 * random.random())
            candidatos[r["url"]] = r
        elegido = elegir(candidatos.values(), p)
        if elegido:
            return elegido, list(candidatos.values())
    # el último recurso, solo cuando ya se han buscado todos los títulos
    return elegir(candidatos.values(), p, ultimo_recurso=True), list(candidatos.values())


def prioridad_fa(h, en_veredictos, ultimo_sin, anio, hoy, forzar):
    def dias(fecha):
        return (hoy - dt.date.fromisoformat(fecha or "2000-01-01")).days
    if h and h.get("revisar_primero"):
        return -2
    if h and h.get("dudosa"):
        if not forzar and dias(h.get("ultimo_intento")) < 3:
            return None
        return -1
    if forzar:
        return 3
    if not h or not h.get("nota"):
        if dias(ultimo_sin) < 3:
            return None
        return 0 if en_veredictos else 1
    cada = 3 if (h.get("votos") or 0) < 500 else 14 if (anio or 0) >= hoy.year - 1 else 90
    return 2 if dias(h.get("fecha")) >= cada else None


def peliculas():
    seg = leer("seguimiento.json", {"peliculas": {}}).get("peliculas", {})
    ver = leer("veredictos.json", {"peliculas": {}}).get("peliculas", {})
    clave = lambda k: k.split(":")[1] if k[:3] in ("fu:", "sc:") and k.count(":") == 2 else None  # fu:my wife cries:2026
    out = {k: {"titulo": p.get("titulo"), "titulo_es": p.get("jw_titulo"), "anio": p.get("anio"),
               "directores": p.get("directores") or [], "imdb": p.get("imdb"),
               "titulo_antes": p.get("titulo_antes"), "titulo_clave": clave(k)} for k, p in seg.items()}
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
    viejo = leer("fa_top.json", {}).get("fecha", "2000-01-01")
    if not a.forzar and dt.date.fromisoformat(viejo) > dt.date.today() - dt.timedelta(days=6):
        print(f"Hecho: 0 en fa_top.json (ya es del {viejo}; se rehace cada semana)"); return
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


def cola_dudosas(todas, hechas, ver, sin_nota, ids, hoy):
    """La cola de --dudosas: [(prioridad, -año, clave, película)].
    Primero lo de siempre (fichas a releer, dudosas, sin nota, < 500 votos): en el día a día, unas pocas.
    13-dic-2026 (sí de Pablo): detrás, hasta que FilmAffinity corte, las que tienen veredicto con nota de FA solo de la
    búsqueda web (500+ votos, ~900), primero las que tienen ficha en Wikidata (una petición) y las más recientes.
    Una vez leídas por el PC dejan este grupo. Si el PC no la encuentra, no se marca dudosa: se reintenta a los 30 días."""
    lista = []
    for k, p in todas.items():
        h = hechas.get(k) or {}
        if h.get("revisar_primero"):
            lista.append((-2, -(p["anio"] or 0), k, p)); continue
        if k not in ver: continue
        c = ver[k].get("consenso") or {}
        nota_ya = h.get("nota") or c.get("filmaffinity")  # la nota puede venir del veredicto (búsqueda web)
        votos_ya = max(h.get("votos") or 0, c.get("fa_votos") or 0)
        web = not h and bool(c.get("filmaffinity")) and votos_ya >= 500
        if nota_ya and votos_ya >= 500 and not web: continue
        visto = h.get("fecha") or h.get("ultimo_intento") or sin_nota.get(k) or "2000-01-01"
        if not h.get("nota"): visto = max(visto, sin_nota.get(k) or "2000-01-01")  # con nota, manda su fecha
        if (hoy - dt.date.fromisoformat(visto)).days < (30 if web else 3): continue
        prio = (2 if ficha_wikidata(p, ids) else 3) if web else 0 if nota_ya else 1
        lista.append((prio, -(p["anio"] or 0), k, p))
    return lista


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--top", action="store_true")
    ap.add_argument("--todas", action="store_true")
    ap.add_argument("--max", type=int, default=150)
    ap.add_argument("--subir", action="store_true")
    ap.add_argument("--forzar", action="store_true")
    ap.add_argument("--dudosas", action="store_true")
    a = ap.parse_args()
    if a.top: return top(a)
    fa = leer("filmaffinity.json", {"peliculas": {}})
    hechas = fa["peliculas"]
    ver = leer("veredictos.json", {"peliculas": {}}).get("peliculas", {})
    sin_f = os.path.join(os.path.expanduser("~"), "cine-fa-sin.json")
    try: sin_nota = json.load(open(sin_f, encoding="utf-8"))
    except (OSError, ValueError): sin_nota = {}
    hoy = dt.date.today()
    todas = peliculas(); lista = []
    ids = actualizar_ids(todas)
    marcadas = mal = 0
    for k, p in todas.items():
        w, h = ficha_wikidata(p, ids), hechas.get(k)
        if not w or not h or not h.get("url") or h.get("dudosa"): continue
        if id_ficha(h["url"]) == id_ficha(w):
            if h.get("por") != "wikidata": h["por"] = "wikidata"; marcadas += 1  # confirmada sin pedir nada a FilmAffinity
        elif not h.get("revisar_primero"):
            h["revisar_primero"] = True; mal += 1  # la guardada es de otra película: se relee la buena la primera
    print(f"Wikidata: {sum(1 for p in todas.values() if ficha_wikidata(p, ids))} con ficha conocida; "
          f"{marcadas} confirmadas ahora; {mal} con una ficha guardada distinta (se releen primero).", flush=True)
    if a.dudosas:
        lista = cola_dudosas(todas, hechas, ver, sin_nota, ids, hoy)
    else:
        for k, p in todas.items():
            prio = prioridad_fa(hechas.get(k), k in ver, sin_nota.get(k), p["anio"], hoy, a.todas)
            if prio is not None:
                lista.append((prio, -(p["anio"] or 0), k, p))
    lista.sort(key=lambda x: x[:2])
    solo_web = {k for prio, _, k, _ in lista if prio in (2, 3)}
    print(f"{len(lista)} películas que mirar (de {len(todas)}; {len(lista) - len(solo_web)} primero, "
          f"luego {len(solo_web)} con nota solo de la web); hoy, hasta {a.max}.", flush=True)
    bien = sin = fallos = 0; cortado = False; seguidas = seguidas_web = 0
    for i, (_, _, k, p) in enumerate(lista[:a.max], 1):
        r = None
        try:
            anterior = hechas.get(k, {})
            w = ficha_wikidata(p, ids)
            if w:
                # 13-dic-2026: ficha por IMDb -> Wikidata. Solo se comprueba que el año no esté a más de 1 (error de Wikidata).
                r = ficha(*descargar(w))
                time.sleep(18 + 8 * random.random())
                try: lejos = abs(int(p["anio"]) - int(r["anio"])) > 1
                except (TypeError, ValueError, KeyError): lejos = False
                if lejos:
                    print(f"  {i:>3} {p['titulo']}: Wikidata da {r['titulo']} ({r['anio']}), año lejos; se busca por título", flush=True)
                    r, candidatos = consultar(p)
                else:
                    r["por"] = "wikidata"; candidatos = [r]
            # 11-dic-2026: en --dudosas, si ya se conoce la ficha buena, se relee directamente (una petición, sin buscar)
            if w: pass
            elif (anterior.get("revisar_primero") or a.dudosas) and oficial(p, anterior) and id_ficha(anterior.get("url")):
                r = ficha(*descargar(anterior["url"])) if not w else r
                time.sleep(18 + 8 * random.random())
                # 13-dic-2026: la ficha confirmada se relee por su URL y se valida como se confirmó (título o director-año)
                if not valida(p, r, anterior.get("por")) or not r.get("nota") or not r.get("votos"):
                    raise ValueError("la actualización de la ficha confirmada no se pudo validar")
                if anterior.get("por"): r["por"] = anterior["por"]
                candidatos = [r]
            else:
                r, candidatos = consultar(p)
                if r and r.get("por") == "director-año" and anterior.get("nota") and id_ficha(anterior.get("url")) != id_ficha(r["url"]):
                    r = None  # una nota guardada no se cambia por otra ficha por esta regla: «no sale ahora», se queda la de antes
        except Exception as e:
            if "429" in str(e) or "403" in str(e):
                print(f"  FilmAffinity corta ({e}): se para y se guarda lo hecho; sigue otro día.", flush=True)
                cortado = True; break
            fallos += 1; print(f"  {i:>3} ERROR {k} ({e})", flush=True); continue
        if r and r["nota"] is not None:
            hechas[k] = {"nota": r["nota"], "votos": r["votos"], "url": r["url"], "titulo_fa": r["titulo"],
                         "anio_fa": r["anio"], "titulo_original_fa": r.get("titulo_original"),
                         "directores_fa": r["directores"], "fecha": HOY, **({"por": r["por"]} if r.get("por") else {})}
            sin_nota.pop(k, None); seguidas = seguidas_web = 0
            bien += 1; print(f"  {i:>3} {p['titulo']} ({p['anio']}) -> FA {r['nota']} ({r['votos']} votos) {r['titulo']}", flush=True)
        else:
            previo = hechas.get(k, {})
            if previo.get("nota"):
                # 11-dic-2026: antes tenía nota y ahora no sale: no se borra (suele ser FilmAffinity cortando sin 429)
                sin_nota[k] = HOY; sin += 1; seguidas += 1
                print(f"  {i:>3} {p['titulo']} ({p['anio']}) -> no sale ahora; se queda la nota de antes", flush=True)
                if seguidas >= 3:
                    print("  FilmAffinity corta (3 seguidas sin nota que ya la tenían): se para y se guarda lo hecho.", flush=True)
                    cortado = True; break
                continue
            if k in solo_web:
                # 13-dic-2026: la del veredicto se queda; no se marca dudosa (preparar la pondría en la cola cada día)
                sin_nota[k] = HOY; sin += 1; seguidas_web += 1
                print(f"  {i:>3} {p['titulo']} ({p['anio']}) -> no la encuentra; se queda la nota de la web (otra vez en 30 días)", flush=True)
                if seguidas_web >= 5:
                    print("  FilmAffinity corta (5 seguidas de nota web sin encontrar): se para y se guarda lo hecho.", flush=True)
                    cortado = True; break
                continue
            if not r:
                anteriores = previo.get("candidatos", [])
                if previo.get("nota"):
                    anteriores = [previo]
                por_url = {c.get("url"): c for c in anteriores + candidatos}
                hechas[k] = {"dudosa": True, "ultimo_intento": HOY, "candidatos": list(por_url.values())}
            else:
                hechas.pop(k, None)
            sin_nota[k] = HOY
            sin += 1; print(f"  {i:>3} {p['titulo']} ({p['anio']}) -> sin nota todavía", flush=True)
        if i % 20 == 0: guardar(fa)
    guardar(fa)
    json.dump(sin_nota, open(sin_f, "w", encoding="utf-8"), ensure_ascii=False)
    print(f"Hecho: {bien} con nota, {sin} sin nota, {fallos} errores. Total en el archivo: {len(hechas)}. "
          f"Quedan {max(len(lista) - a.max, 0) if not cortado else 'más'} para otro día.")
    if a.subir: subir(bien)
    if cortado: sys.exit(2)


def guardar(fa):
    fa["actualizado"] = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    tmp = D("filmaffinity.json.tmp")
    json.dump(fa, open(tmp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    os.replace(tmp, D("filmaffinity.json"))


def subir(n):
    g = lambda *x: subprocess.run(["git", "-C", RAIZ, *x], check=True)
    g("add", "datos/filmaffinity.json", "datos/fa_ids.json")
    if subprocess.run(["git", "-C", RAIZ, "diff", "--cached", "--quiet"]).returncode == 0: return
    g("commit", "-q", "-m", f"FilmAffinity: {n} notas ({HOY}, desde el PC)")
    # 19-dic-2026 (sí de Pablo): el 15-dic un corte de red en el pull tumbó la subida y el commit se quedó en el PC.
    # Ahora se reintenta 3 veces (1, 2 y 4 min) y, si no sube, no rompe: la próxima tanda lo sube (cine-fa-semanal.ps1).
    for espera in (60, 120, 240, None):
        ok = subprocess.run(["git", "-C", RAIZ, "pull", "-q", "--rebase", "--autostash"]).returncode == 0 and \
             subprocess.run(["git", "-C", RAIZ, "push", "-q"]).returncode == 0
        if ok: print("Subido a GitHub.", flush=True); return
        if espera is None: break
        print(f"  la subida a GitHub falló; reintento en {espera // 60} min", flush=True); time.sleep(espera)
    print("SIN SUBIR: GitHub no respondió; se sube en la próxima tanda.", flush=True)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
