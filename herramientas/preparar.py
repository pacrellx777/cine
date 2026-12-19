#!/usr/bin/env python3
"""Veredictos de cine, paso 1 (5-dic-2026): elige qué películas necesitan veredicto hoy y junta,
de cada una, todo lo que ya se sabe sin buscar en la web:
  - SensaCine: lo que dijo Alejandro G. Calvo (u otro colaborador) en cada vídeo.
  - Dónde está: cines, plataformas de Pablo, digital y fechas en España (seguimiento.json).
  - Encaje con Pablo, en DATOS (letterboxd.json): sus notas a ese director, a esos actores, al género
    y al país, comparadas con la media de Letterboxd. Nunca se afirma un gusto por una sola película:
    cada dato lleva cuántas películas lo sostienen y «una_sola» si es una.
La rutina diaria de Claude lee la salida, busca FilmAffinity y la crítica en la web, escribe los
veredictos y los junta con fusionar.py.

Uso: python3 herramientas/preparar.py [--max 30] [--salida /tmp/candidatos.json] [--clave CLAVE ...]
Solo usa la biblioteca estándar.
"""
import argparse, datetime as dt, json, os, re, statistics, unicodedata, zlib

from filmaffinity import distinta, oficial, problema_ficha

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
D = lambda n: os.path.join(RAIZ, "datos", n)
HOY = dt.date.today()


def leer(n, defecto):
    try:
        return json.load(open(D(n), encoding="utf-8"))
    except (OSError, ValueError):
        return defecto


def norm(s):
    s = unicodedata.normalize("NFKD", (s or "").lower())
    return re.sub(r"[^a-z0-9]+", " ", "".join(c for c in s if not unicodedata.combining(c))).strip()


def fecha(s):
    try:
        return dt.date.fromisoformat((s or "")[:10])
    except ValueError:
        return None


def perfil(lb):
    """Notas de Pablo con la ficha de cada película."""
    fich = {f["slug"]: f for f in lb.get("fichas", [])}
    notas = []
    for v in lb.get("vistas", []):
        if v.get("nota") is None: continue
        f = fich.get(v["slug"], {})
        notas.append({"slug": v["slug"], "titulo": f.get("titulo") or v["nombre"], "anio": f.get("anio"),
                      "nota": v["nota"], "media_lb": f.get("media_lb"), "directores": f.get("directores", []),
                      "reparto": f.get("reparto", []), "generos": f.get("generos", []), "paises": f.get("paises", [])})
    media = round(statistics.mean(n["nota"] for n in notas), 2) if notas else None
    return notas, media, fich


def grupo(nombre, pelis, tipo):
    """Resumen de sus notas a un director, actor, género o país."""
    ns = [p["nota"] for p in pelis]
    dif = [p["nota"] - p["media_lb"] for p in pelis if p.get("media_lb")]
    return {"tipo": tipo, "nombre": nombre, "n": len(pelis), "una_sola": len(pelis) == 1,
            "su_media": round(statistics.mean(ns), 2),
            "frente_a_letterboxd": round(statistics.mean(dif), 2) if dif else None,
            "peliculas": [f"{p['titulo']} ({p['anio']}) {p['nota']}★" for p in sorted(pelis, key=lambda p: -p["nota"])][:6]}


def encaje(directores, reparto, generos, paises, notas, media):
    out = []
    for d in directores or []:
        ps = [p for p in notas if norm(d) in {norm(x) for x in p["directores"]}]
        if ps: out.append(grupo(d, ps, "director"))
    for a in (reparto or [])[:8]:
        ps = [p for p in notas if norm(a) in {norm(x) for x in p["reparto"]}]
        if len(ps) >= 2: out.append(grupo(a, ps, "actor"))  # un actor en una sola película no dice nada
    for g in generos or []:
        ps = [p for p in notas if g in p["generos"]]
        if len(ps) >= 5: out.append(grupo(g, ps, "genero"))
    for c in paises or []:
        ps = [p for p in notas if c in p["paises"]]
        if len(ps) >= 3 and c not in ("USA", "UK"): out.append(grupo(c, ps, "pais"))
    return {"su_media_general": media, "datos": out}


def opiniones_sc(sc):
    """Por título normalizado: todo lo que se dijo de la película en los vídeos de SensaCine."""
    out = {}
    for vid, v in sc.get("videos", {}).items():
        for p in v.get("peliculas", []):
            op = {"video": vid, "habla": v.get("habla"), "analizado": v.get("analizado"), "papel": p.get("papel"),
                  "publicado": str(v.get("fecha") or "")[:10],
                  "titulo_es": p.get("titulo_es"), "opinion": p.get("opinion"), "tono": p.get("tono"),
                  "contexto": p.get("contexto"), "estreno_espana": p.get("estreno_espana"), "cita": p.get("cita"),
                  "director": p.get("director"), "anio": p.get("anio")}
            for t in {norm(p.get("titulo_original")), norm(p.get("titulo_es"))} - {""}:
                out.setdefault(t, []).append(op)
    return out


def mismo_anio(o, p):
    """¿La opinión es de esta película? Mismo título y año a ±1. 19-dic-2026 (sí de Pablo): Gemini puso 2028 a la
    crítica de «Dune: Parte Tres» (vídeo del 10-dic) y se perdió. Si el año que da Gemini es POSTERIOR al de la
    película pero el vídeo es de su época (±1 año), también vale: nadie critica en 2026 una película de 2028.
    Un año ANTERIOR sigue sin valer (la «Dune» de 1984 que se menciona en la crítica de la de 2021)."""
    a, b = o.get("anio"), p.get("anio")
    if not a or not b or abs(a - b) <= 1: return True
    try: pub = int((o.get("publicado") or "")[:4])
    except ValueError: return False
    return a > b and abs(pub - b) <= 1


def estreno(v, p):
    """19-dic-2026 (sí de Pablo): se ha estrenado en cines en España desde el último veredicto (Dune 3: veredicto del
    6-dic con la preventa, estreno el 18-dic y nadie la volvió a mirar)."""
    if not v: return None
    c, hecho = fecha(((p or {}).get("fechas_es") or {}).get("cines")), fecha(v.get("fecha"))
    return f"se ha estrenado en cines ({c})" if c and hecho and hecho < c <= HOY else None


def prioridad(p, ops, fechas):
    """Cuanto más alta, antes se le da veredicto. Los estrenos mandan; lo antiguo, de relleno."""
    s, motivos = 0, []
    anio = p.get("anio") or 0
    reciente = anio >= HOY.year - 1
    cines = fecha(fechas.get("cines") or fechas.get("cines_limitado") or fechas.get("preestreno"))
    if p.get("cines") and reciente: s += 50; motivos.append("en cines")
    if cines and HOY < cines <= HOY + dt.timedelta(days=120): s += 45; motivos.append(f"se estrena el {cines}")
    principal = [o for o in ops if o["papel"] == "principal"]
    if principal: s += 40 + (10 if any(o["tono"] == "entusiasta" for o in principal) else 0); motivos.append("SensaCine")
    elif ops: s += 8
    if p.get("oscars"): s += max(5, 35 - p["oscars"]); motivos.append(f"Oscars #{p['oscars']}")
    if reciente: s += 20; motivos.append("reciente")
    if p.get("mis_plataformas"): s += 10
    if p.get("digital"): s += 5
    if "watchlist" in p.get("origen", []): s += 5
    # festivales, crítica y FilmAffinity (fuentes.py del servidor): premio gordo > listas de críticos > competición
    if p.get("peso_fuentes"): s += p["peso_fuentes"]; motivos.append(p["fuentes"][0]["texto"])
    # Pablo (5-dic-2026): las importantes (carrera de los Oscar, festivales y listas de la crítica) van antes que nada
    if p.get("oscars") or p.get("fuentes"): s += 100
    return s, motivos


def revision_fa(v, p, fa):
    if not v:
        return None
    c = v.get("consenso") or {}
    if c.get("fa_revision"):
        return "revisar ficha de FilmAffinity"
    # 13-dic-2026 (sí de Pablo): las que ya se quedaron «En observación» con 500+ votos vuelven a la cola
    votos = max(c.get("fa_votos") or 0, (fa or {}).get("votos") or 0 if oficial(p, fa) else 0)
    if v.get("estado") == "En observación" and votos >= 500:
        return f"con {votos} votos en FilmAffinity ya no puede ser «En observación» (regla de los 500)"
    problema = problema_ficha(p, c, fa)
    if problema:
        return problema
    if not oficial(p, fa):
        if fa and (fa.get("nota") or fa.get("dudosa")) and c.get("filmaffinity") and not c.get("fa_url"):
            return "comprobar la identidad de la ficha"
        return None
    if not c.get("filmaffinity"):
        return "ha llegado la nota oficial"
    if (c.get("fa_votos") or 0) < 500 <= (fa.get("votos") or 0):
        return "FilmAffinity ha alcanzado los 500 votos"
    if distinta(fa["nota"], c["filmaffinity"]):
        return "la nota oficial difiere al menos 0,3"
    return None


def donde_ahora(p):
    """Dónde se puede ver ahora: «cines» y cada una de sus plataformas (se guarda en el veredicto como donde_visto)."""
    return sorted((["cines"] if (p or {}).get("cines") else []) + list((p or {}).get("mis_plataformas") or []))


def llegada(v, p):
    """13-dic-2026 (sí de Pablo): ha llegado a cines o a una de sus plataformas desde el último veredicto."""
    if not v or "donde_visto" not in v: return None
    nuevo = [x for x in donde_ahora(p) if x not in v["donde_visto"]]
    return f"ha llegado a {', '.join(nuevo)}" if nuevo else None


def pendiente(v, s, ops, fa=None, p=None, k=""):
    """¿Toca (re)hacer el veredicto? 13-dic-2026 (sí de Pablo): solo cuando hay novedades, no por calendario.
    Sin veredicto, siempre; con un vídeo de SensaCine nuevo desde el último; cuando llega, cambia o pasa de
    500 votos la nota de FilmAffinity (revision_fa); cuando llega a cines o a una de sus plataformas (llegada).
    Y una revisión de seguridad a los 45-104 días, repartida por película para que no venzan todas el mismo día
    (antes: las activas cada semana, y el 13-dic vencieron 582 a la vez sin nada nuevo)."""
    if not v: return True
    hecho = fecha(v.get("fecha")) or dt.date(2000, 1, 1)
    if any((fecha(o["analizado"]) or hecho) > hecho for o in ops): return True
    if revision_fa(v, p or {}, fa) or llegada(v, p) or estreno(v, p):
        return True
    return (HOY - hecho).days >= 45 + zlib.crc32(k.encode("utf-8")) % 60


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--max", type=int, default=30)
    ap.add_argument("--salida", default="/tmp/candidatos.json")
    ap.add_argument("--clave", nargs="*", help="solo estas claves (para pruebas)")
    a = ap.parse_args()
    lb, sc = leer("letterboxd.json", {}), leer("sensacine.json", {"videos": {}})
    seg, ver = leer("seguimiento.json", {"peliculas": {}}), leer("veredictos.json", {"peliculas": {}})
    fas = leer("filmaffinity.json", {"peliculas": {}}).get("peliculas", {})
    notas, media, fich = perfil(lb)
    vistas = {v["slug"] for v in lb.get("vistas", [])}
    # lo ya visto también por título (las de SensaCine y los Oscars no tienen slug de Letterboxd)
    vistas_t = [(norm(fich.get(v["slug"], {}).get("titulo") or re.sub(r"\s*\(\d{4}\)$", "", v["nombre"])),
                 fich.get(v["slug"], {}).get("anio")) for v in lb.get("vistas", [])]
    vista = lambda t, an: any(t and t == vt and (not an or not va or abs(an - va) <= 1) for vt, va in vistas_t)
    # y por director + mismo año: la app usa el título español y Letterboxd el inglés
    # («Amarga Navidad» = «Bitter Christmas»; 6-dic-2026)
    vistas_d = {(norm(d), fich[v["slug"]].get("anio")) for v in lb.get("vistas", []) if v["slug"] in fich
                for d in fich[v["slug"]].get("directores") or [] if fich[v["slug"]].get("anio")}
    titulos_en = leer("titulos.json", {})  # {imdb: {"en": título en inglés}}, el que usa Letterboxd
    por_titulo = opiniones_sc(sc)
    cands = []
    for k, p in seg.get("peliculas", {}).items():
        # 7-dic-2026: las series no van a los lotes (SensaCine trae muchas; ChatGPT les ponía veredicto)
        if str(p.get("tmdb_poster_id", "")).startswith("tv/") or re.search(
                r"\b(season|temporada)\b|\(creador", f'{k} {p.get("titulo", "")} {p.get("directores", "")}', re.I): continue
        if k.startswith("lb:") and k[3:] in vistas: continue
        if any(vista(norm(t), p.get("anio")) for t in (p.get("titulo"), p.get("jw_titulo"),
                                                       titulos_en.get(p.get("imdb"), {}).get("en"))): continue
        if p.get("anio") and any((norm(d), p["anio"]) in vistas_d for d in p.get("directores") or []): continue
        f = fich.get(k[3:], {}) if k.startswith("lb:") else {}
        dirs = [x.strip() for d in (p.get("directores") or f.get("directores") or []) for x in re.split(r",| y | & ", d) if x.strip()]
        ops = []
        for t in {norm(p.get("titulo")), norm(p.get("jw_titulo")), norm(f.get("titulo"))} - {""}:
            ops += [o for o in por_titulo.get(t, []) if o not in ops and
                    mismo_anio(o, p)]
        fechas = p.get("fechas_es") or {}
        s, motivos = prioridad(p, ops, fechas)
        v = ver.get("peliculas", {}).get(k)
        if a.clave and k not in a.clave: continue
        fa = fas.get(k)
        if not a.clave and not pendiente(v, s, ops, fa, p, k): continue
        revision = revision_fa(v, p, fa)
        lleg = llegada(v, p) or estreno(v, p)
        for m in (lleg, revision):
            if m: motivos.insert(0, m)
        cands.append({
            "clave": k, "prioridad": s, "revision_fa": revision, "llegada": lleg, "motivos": motivos,
            "titulo": p.get("titulo"), "titulo_es": p.get("jw_titulo"), "anio": p.get("anio"),
            "directores": dirs,
            "reparto": (p.get("reparto") or f.get("reparto") or [])[:6],
            "origen": p.get("origen", []), "oscars": p.get("oscars"),
            "fuentes": [f["texto"] for f in p.get("fuentes", [])],
            "donde": {"cines": p.get("cines", []), "mis_plataformas": p.get("mis_plataformas", []),
                      "digital": bool(p.get("digital")), "fechas_es": fechas},
            "letterboxd": {"media": f.get("media_lb"), "votos": f.get("votos_lb")} if f.get("media_lb") else None,
            # nota leída directamente de FilmAffinity (desde el PC): si viene, no hace falta buscarla
            "filmaffinity": {x: fa.get(x) for x in ("nota", "votos", "url", "fecha", "titulo_fa", "titulo_original_fa", "anio_fa")} if oficial(p, fa) else None,
            "imdb": {"nota": p.get("imdb_nota"), "votos": p.get("imdb_votos")} if p.get("imdb_nota") else None,
            # 19-dic-2026: primero las que hablan de ella como película principal y las más recientes (la crítica de
            # Dune 3 del 10-dic era la 5.ª y se quedaba fuera de las 4)
            "sensacine": sorted(sorted(ops, key=lambda o: o.get("publicado") or "", reverse=True),
                                key=lambda o: o.get("papel") != "principal")[:4],
            "encaje": encaje(dirs, p.get("reparto") or f.get("reparto"),
                             f.get("generos"), f.get("paises"), notas, media),
            "veredicto_anterior": {x: v.get(x) for x in ("estado", "fecha", "consenso")} if v else None,
        })
    cands.sort(key=lambda c: (not (c["revision_fa"] or c["llegada"]), -c["prioridad"]))
    elegidas = cands[:a.max]
    with open(a.salida, "w", encoding="utf-8") as fh:
        json.dump({"fecha": HOY.isoformat(), "pendientes_total": len(cands), "peliculas": elegidas},
                  fh, ensure_ascii=False, indent=1)
    print(f"{len(elegidas)} películas para hoy (de {len(cands)} pendientes) -> {a.salida}")
    for c in elegidas:
        print(f"  {c['prioridad']:>3}  {c['clave']}  {c['titulo']} ({c['anio']})  {', '.join(c['motivos'])}")


if __name__ == "__main__":
    main()
