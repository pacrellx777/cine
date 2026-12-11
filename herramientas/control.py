#!/usr/bin/env python3
"""Control de calidad de la app de cine (11-dic-2026, sí de Pablo). Lo usa la rutina semanal de Claude
«Control de calidad» (instrucciones en el cerebro: .rutinas/control-calidad.md).

Dos partes:
  1) TODA LA LISTA, sin internet: busca incoherencias en los datos (sin veredicto, sin portada, nota de FilmAffinity
     vieja o de otra película, votos que no se refrescan, SensaCine que falta en el veredicto, duplicados, años y
     directores raros, estados que contradicen las reglas...).
  2) MUESTRA AL AZAR de N películas con veredicto (distinta cada semana; la mitad de lo prioritario: Oscars,
     festivales, crítica, estrenos y SensaCine), con todo lo que hay que comprobar en la web: título, año, director,
     portada, nota y votos de FilmAffinity, veredicto, SensaCine, Letterboxd y plataformas.
Uso: python3 herramientas/control.py [--n 20] [--semilla AAAA-MM-DD] [--salida /tmp/control.json]
No cambia nada: solo lee datos/ y escribe la salida.
"""
import os, re, json, random, argparse, datetime, unicodedata, collections

AQUI = os.path.dirname(os.path.abspath(__file__))
D = lambda n: os.path.join(AQUI, "..", "datos", n)
HOY = datetime.date.today()


def leer(n, defecto):
    try: return json.load(open(D(n), encoding="utf-8"))
    except Exception: return defecto


def norm(s):
    s = unicodedata.normalize("NFKD", (s or "").lower())
    return re.sub(r"[^a-z0-9]+", " ", "".join(c for c in s if not unicodedata.combining(c))).strip()


def dias(fecha):
    try: return (HOY - datetime.date.fromisoformat(str(fecha)[:10])).days
    except Exception: return None


PAISES = {"usa", "estados unidos", "francia", "france", "espana", "spain", "italia", "italy", "japon", "japan", "reino unido",
          "uk", "united kingdom", "alemania", "germany", "corea del sur", "south korea", "china", "mexico", "argentina",
          "desconocido", "unknown", "varios", "documental", "animacion"}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=20); ap.add_argument("--semilla", default=HOY.isoformat())
    ap.add_argument("--salida", default="/tmp/control.json"); a = ap.parse_args()
    seg = leer("seguimiento.json", {"peliculas": {}})["peliculas"]
    ver = leer("veredictos.json", {"peliculas": {}})["peliculas"]
    fa = leer("filmaffinity.json", {"peliculas": {}}).get("peliculas", {})
    sc = leer("sensacine.json", {"videos": {}})["videos"]
    lb = leer("letterboxd.json", {"fichas": []})
    fichas = {f["slug"]: f for f in lb.get("fichas", [])}
    vistas = {v["slug"] for v in lb.get("vistas", [])}
    resc = leer("rescate.json", {"correcciones": {}, "descartadas": {}})

    P = collections.defaultdict(list)   # problema -> [ejemplos]
    def mal(tipo, k, detalle=""):
        P[tipo].append({"clave": k, "titulo": (seg.get(k) or ver.get(k) or {}).get("titulo"), "detalle": detalle})

    # --- 1) toda la lista ---
    prioritaria = lambda p: bool({"oscars", "fuentes", "sensacine"} & set(p.get("origen", []))) or (p.get("anio") or 0) >= HOY.year - 1
    por_tmdb, por_titulo = collections.defaultdict(list), collections.defaultdict(list)
    for k, p in seg.items():
        v = ver.get(k)
        if p.get("no_encontrada"): mal("sin encontrar (ni JustWatch ni TMDB)", k)
        if not p.get("poster"): mal("sin portada", k)
        if not v:
            mal("sin veredicto (prioritaria)" if prioritaria(p) else "sin veredicto (resto)", k)
        if p.get("tmdb"): por_tmdb[str(p["tmdb"])].append(k)
        por_titulo[(norm(p["titulo"]), p.get("anio"))].append(k)
        for d in p.get("directores") or []:
            if norm(d) in PAISES or len(norm(d)) < 3: mal("director raro", k, d)
        if not p.get("directores"): mal("sin director", k)
        if k.startswith("lb:"):
            f = fichas.get(k[3:], {})
            if f.get("votos_lb") and f.get("anio") and f["anio"] >= HOY.year and f["votos_lb"] > 500000:
                mal("Letterboxd con votos imposibles para una película de este año (¿ficha de otra?)", k,
                    f"{f.get('media_lb')} con {f['votos_lb']} votos")
        if "sensacine" in p.get("origen", []) and v and not (v.get("sensacine") or {}).get("linea"):
            mal("viene de SensaCine pero el veredicto no dice lo que opinó", k)
    for t, ks in por_tmdb.items():
        if len(ks) > 1: mal("duplicada (mismo TMDB en dos fichas)", ks[0], ", ".join(ks))
    for t, ks in por_titulo.items():
        if len(ks) > 1: mal("posible duplicada (mismo título y año)", ks[0], ", ".join(ks))

    for k, v in ver.items():
        p = seg.get(k)
        c = v.get("consenso") or {}
        if not p:
            if k[3:] not in vistas: mal("veredicto huérfano (ya no está en la lista)", k)
            continue
        nota, votos = c.get("filmaffinity"), c.get("fa_votos") or 0
        f = fa.get(k) or {}
        edad = dias(f.get("fecha")) if f.get("fecha") else dias(v.get("fecha"))
        if nota is None and (dias(v.get("fecha")) or 0) > 14:
            mal("sin nota de FilmAffinity desde hace más de 14 días", k, f"veredicto del {v.get('fecha')}")
        if nota is not None and votos < 500 and (edad or 0) > 7:
            mal("menos de 500 votos y la nota no se ha mirado en más de 7 días (¿ya pasa de 500?)", k,
                f"{nota} con {votos} votos, mirada hace {edad} días")
        if f.get("votos") and f.get("votos") >= 500 > votos:
            mal("FilmAffinity ya tiene 500+ votos pero el veredicto se escribió con menos", k, f"{votos} → {f['votos']}")
        if isinstance(nota, (int, float)) and f.get("nota") and abs(nota - f["nota"]) >= 0.3:
            mal("la nota de FilmAffinity del veredicto no cuadra con la leída", k, f"{nota} frente a {f['nota']}")
        if c.get("fa_anio") and p.get("anio"):
            try:
                if abs(int(c["fa_anio"]) - int(p["anio"])) > 1: mal("ficha de FilmAffinity de otro año (¿otra película?)", k, f"FA {c['fa_anio']}, lista {p['anio']}")
            except (TypeError, ValueError): pass
        if nota is not None and not c.get("fa_url"): mal("nota de FilmAffinity sin enlace a la ficha", k)
        # reglas de los estados (prompt de veredictos, 6-dic-2026)
        if votos >= 500 and v.get("estado") == "En observación":
            mal("«En observación» con 500+ votos en FilmAffinity (la regla dice que ya no)", k, f"{nota} con {votos}")
        if votos >= 500 and isinstance(nota, (int, float)) and nota < 6 and v.get("estado") in ("Imprescindible", "Probable"):
            mal("FilmAffinity < 6 con 500+ votos y aun así «%s» (vale solo si la crítica es excepcional: revisar)" % v.get("estado"), k, f"{nota}")
        vid = (v.get("sensacine") or {}).get("video")
        if vid and vid not in sc: mal("el vídeo de SensaCine del veredicto no está en sensacine.json", k, vid)
        if not (v.get("resumen") or "").strip(): mal("veredicto vacío", k)

    # --- 2) muestra al azar ---
    rnd = random.Random(a.semilla)
    con = [k for k in seg if k in ver]
    # mezcla: 40 % lo importante (Oscars, festivales, crítica, estrenos), 30 % SensaCine, 30 % el resto (watchlist...)
    pri = [k for k in con if {"oscars", "fuentes"} & set(seg[k].get("origen", [])) or (seg[k].get("anio") or 0) >= HOY.year - 1]
    sc_k = [k for k in con if "sensacine" in seg[k].get("origen", []) and k not in pri]
    resto = [k for k in con if k not in pri and k not in sc_k]
    elegidas = []
    for grupo, n in ((pri, round(a.n * .4)), (sc_k, round(a.n * .3)), (resto, a.n), (con, a.n)):
        pool = [k for k in grupo if k not in elegidas]
        elegidas += rnd.sample(pool, min(len(pool), max(0, min(n, a.n - len(elegidas)))))
    muestra = []
    for k in elegidas:
        p, v = seg[k], ver[k]
        vid = (v.get("sensacine") or {}).get("video")
        f = fichas.get(k[3:], {}) if k.startswith("lb:") else {}
        muestra.append({
            "clave": k, "titulo": p["titulo"], "titulo_es": p.get("jw_titulo"), "anio": p.get("anio"),
            "directores": p.get("directores"), "origen": p.get("origen"), "tmdb": p.get("tmdb"), "imdb": p.get("imdb"),
            "justwatch": p.get("jw"), "poster": p.get("poster"), "poster_de": p.get("poster_de", "justwatch"),
            "fondo": p.get("fondo"), "plataformas": {"tuyas": p.get("mis_plataformas"), "otras": p.get("otras_plataformas"),
                                                     "digital": p.get("digital"), "cines": p.get("cines")},
            "solo_tmdb": p.get("solo_tmdb", False), "corregida_por_rescate": p.get("titulo_antes"),
            "veredicto": {"estado": v.get("estado"), "fecha": v.get("fecha"), "resumen": v.get("resumen"),
                          "encaje": (v.get("encaje") or {}).get("texto")},
            "filmaffinity_guardado": {x: (v.get("consenso") or {}).get(y) for x, y in
                                      (("nota", "filmaffinity"), ("votos", "fa_votos"), ("url", "fa_url"),
                                       ("titulo", "fa_titulo"), ("anio", "fa_anio"))},
            "filmaffinity_leido_pc": fa.get(k),
            "letterboxd": {"media": f.get("media_lb"), "votos": f.get("votos_lb"), "slug": k[3:] if k.startswith("lb:") else None},
            "imdb_nota": p.get("imdb_nota"),
            "sensacine": {"linea": (v.get("sensacine") or {}).get("linea"), "video": vid,
                          "video_titulo": (sc.get(vid) or {}).get("titulo"), "video_resumen": (sc.get(vid) or {}).get("resumen")} if vid or "sensacine" in p.get("origen", []) else None,
        })

    edades = [dias((fa.get(k) or {}).get("fecha") or ver[k].get("fecha")) for k in ver if k in seg]
    edades = [e for e in edades if e is not None]
    salida = {
        "fecha": HOY.isoformat(), "semilla": a.semilla,
        "totales": {"en_la_lista": len(seg), "con_veredicto": sum(1 for k in seg if k in ver),
                    "con_nota_fa": sum(1 for k in seg if (ver.get(k) or {}).get("consenso", {}).get("filmaffinity") is not None),
                    "descartadas_rescate": len(resc.get("descartadas", {})),
                    "filmaffinity_json_actualizado": leer("filmaffinity.json", {}).get("actualizado"),
                    "edad_mediana_nota_fa_dias": sorted(edades)[len(edades) // 2] if edades else None},
        "problemas": {t: {"cuantas": len(x), "ejemplos": x[:12]} for t, x in sorted(P.items(), key=lambda kv: -len(kv[1]))},
        "muestra": muestra,
    }
    json.dump(salida, open(a.salida, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"{len(seg)} en la lista · {len(P)} tipos de problema · muestra de {len(muestra)} → {a.salida}")
    for t, x in salida["problemas"].items(): print(f"  {x['cuantas']:4d}  {t}")


if __name__ == "__main__":
    main()
