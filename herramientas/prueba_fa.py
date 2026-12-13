"""Prueba SIN RED del emparejamiento con FilmAffinity (13-dic-2026).

Uso:  python herramientas/prueba_fa.py [ruta_de_filmaffinity.py] [ruta_de_filmaffinity.json] > salida.json
      python herramientas/prueba_fa.py --comparar antes.json despues.json

Con los datos guardados (fichas con nota y candidatos de las dudosas) mira, para cada película:
  (a) fichas con nota: si oficial() la acepta, tanto con la película como la monta filmaffinity.py
      como con la ficha del catálogo tal cual (así la ven preparar.py y fusionar.py);
  (b)/(c) dudosas: qué ficha elegiría hoy entre sus candidatos guardados (o ninguna).
--comparar dice qué ha cambiado entre dos pasadas: nada de (a) puede pasar de aceptada a rechazada
ni cambiar de URL, y cada dudosa que pase a tener ficha sale listada para revisarla a mano.
"""
import importlib.util, json, os, sys

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def cargar(ruta):
    spec = importlib.util.spec_from_file_location("fa_prueba", ruta)
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    m.D = lambda n: os.path.join(RAIZ, "datos", n)  # una copia antigua fuera del repo lee los datos de aquí
    return m


def como_r(c):
    """Los candidatos viejos se guardaban con titulo_fa/anio_fa."""
    return {"url": c.get("url"), "titulo": c.get("titulo") or c.get("titulo_fa"), "anio": c.get("anio") or c.get("anio_fa"),
            "titulo_original": c.get("titulo_original") or c.get("titulo_original_fa"), "nota": c.get("nota"),
            "votos": c.get("votos"), "directores": c.get("directores") or c.get("directores_fa") or [], "serie": c.get("serie")}


def pasada(m, ruta_fa):
    fa = json.load(open(ruta_fa, encoding="utf-8"))["peliculas"]
    seg = json.load(open(m.D("seguimiento.json"), encoding="utf-8"))["peliculas"]
    todas = m.peliculas()
    out = {}
    for k, h in fa.items():
        p = todas.get(k)
        if h.get("nota") and not h.get("dudosa"):
            out[k] = {"tipo": "a", "url": h.get("url"), "titulo_fa": h.get("titulo_fa"),
                      "main": bool(p) and m.oficial(p, h), "catalogo": m.oficial(seg.get(k) or {}, h) if k in seg else None}
        elif h.get("dudosa"):
            cands = [como_r(c) for c in h.get("candidatos", [])]
            r = None
            if p:
                try: r = m.elegir(cands, p, True)
                except TypeError: r = m.elegir(cands, p)  # versión de antes: sin último recurso
            out[k] = {"tipo": "dudosa", "titulo": (p or {}).get("titulo"), "elegida": r and r["url"],
                      "titulo_fa": r and r["titulo"], "nota": r and r["nota"], "por": r and r.get("por")}
    return out


def comparar(a, b):
    roto = 0
    for k, x in a.items():
        y = b.get(k)
        if x["tipo"] == "a":
            for vista in ("main", "catalogo"):
                if x[vista] and not y[vista]:
                    roto += 1; print(f"ROTO (a) {k}: antes aceptada ({vista}), ahora rechazada")
                elif x[vista] is False and y[vista]:
                    print(f"nueva aceptada (a, {vista}) {k}: {x['titulo_fa']} {x['url']}")
            if x["url"] != y["url"]:
                roto += 1; print(f"ROTO (a) {k}: cambia la URL")
        else:
            if x["elegida"] and x["elegida"] != y["elegida"]:
                roto += 1; print(f"ROTO dudosa {k}: antes {x['elegida']}, ahora {y['elegida']}")
            elif not x["elegida"] and y["elegida"]:
                print(f"arreglada {k} ({y['titulo']}) -> {y['titulo_fa']} {y['nota']} [{y['por'] or 'título'}] {y['elegida']}")
    quedan = [f"{k} ({y['titulo']})" for k, y in b.items() if y["tipo"] == "dudosa" and not y["elegida"]]
    acept = lambda d, v: sum(1 for z in d.values() if z["tipo"] == "a" and z[v])
    print(f"\n(a) aceptadas: filmaffinity.py {acept(a, 'main')} -> {acept(b, 'main')}; "
          f"preparar/fusionar {acept(a, 'catalogo')} -> {acept(b, 'catalogo')} (de {sum(1 for z in a.values() if z['tipo'] == 'a')})")
    print(f"dudosas sin ficha: {sum(1 for z in a.values() if z['tipo'] == 'dudosa' and not z['elegida'])} -> {len(quedan)}")
    print("siguen sin ficha: " + "; ".join(quedan))
    print(f"\n{'NADA ROTO' if not roto else f'{roto} COSAS ROTAS'}")
    return roto


def cola_antes(m, todas, hechas, ver, sin_nota, hoy):
    """La cola de --dudosas tal como era antes del 13-dic-2026 (copiada de main), para comparar."""
    out = {}
    for k, p in todas.items():
        h = hechas.get(k) or {}
        if h.get("revisar_primero"): out[k] = -2; continue
        c = ver.get(k, {}).get("consenso") or {} if k in ver else {}
        nota_ya = h.get("nota") or c.get("filmaffinity")
        votos_ya = max(h.get("votos") or 0, c.get("fa_votos") or 0)
        if k not in ver or (nota_ya and votos_ya >= 500): continue
        visto = h.get("fecha") or h.get("ultimo_intento") or sin_nota.get(k) or "2000-01-01"
        if not h.get("nota"): visto = max(visto, sin_nota.get(k) or "2000-01-01")
        if (hoy - m.dt.date.fromisoformat(visto)).days < 3: continue
        out[k] = 0 if nota_ya else 1
    return out


def prueba_cola(m, ruta_fa):
    """--cola: la cola de --dudosas (13-dic-2026). Lo de antes, igual y delante; detrás, las de nota solo web."""
    hechas = json.load(open(ruta_fa, encoding="utf-8-sig"))["peliculas"]
    ver = json.load(open(m.D("veredictos.json"), encoding="utf-8-sig"))["peliculas"]
    ids = json.load(open(m.D("fa_ids.json"), encoding="utf-8-sig"))["ids"]
    try: sin_nota = json.load(open(os.path.expanduser("~/cine-fa-sin.json"), encoding="utf-8-sig"))
    except (OSError, ValueError): sin_nota = {}
    todas, hoy, roto = m.peliculas(), m.dt.date.today(), 0
    lista = sorted(m.cola_dudosas(todas, hechas, ver, sin_nota, ids, hoy), key=lambda x: x[:2])
    nueva = {k: prio for prio, _, k, _ in lista}
    vieja = cola_antes(m, todas, hechas, ver, sin_nota, hoy)
    for k in set(vieja) | set(nueva):
        if k in vieja and nueva.get(k) != vieja[k]:
            roto += 1; print(f"ROTO cola {k}: antes prioridad {vieja[k]}, ahora {nueva.get(k)}")
        elif k not in vieja and nueva[k] not in (2, 3):
            roto += 1; print(f"ROTO cola {k}: entra nueva con prioridad {nueva[k]}")
    prios = [x[0] for x in lista]
    if any(a > b for a, b in zip(prios, prios[1:])):
        roto += 1; print("ROTO cola: lo importante no va siempre delante")
    web = [x for x in lista if x[0] in (2, 3)]
    wd = [x for x in web if x[0] == 2]
    # cuántas acabarían en la cola de veredictos: las de Wikidata cuya ficha no es la del veredicto
    otra = sum(1 for _, _, k, p in wd if id_url((ver[k].get("consenso") or {}).get("fa_url"))
               and id_url(ver[k]["consenso"]["fa_url"]) != m.ficha_wikidata(p, ids).split("film")[-1][:-5])
    sin_url = sum(1 for _, _, k, _ in web if not (ver[k].get("consenso") or {}).get("fa_url"))
    print(f"cola --dudosas: {len(lista) - len(web)} de siempre (igual que antes: {len(vieja)}), "
          f"después {len(web)} con nota solo web ({len(wd)} con Wikidata, una petición cada una).")
    print(f"primeras de la web: " + "; ".join(f"{p['titulo']} ({p['anio']})" for _, _, _, p in web[:5]))
    print(f"de las de Wikidata, {otra} tienen en el veredicto otra ficha (irían a revisar); {sin_url} sin enlace en el veredicto.")
    print(f"\n{'NADA ROTO' if not roto else f'{roto} COSAS ROTAS'}")
    return roto


def id_url(u):
    import re
    x = re.search(r"film(\d+)\.html", str(u or ""))
    return x and x.group(1)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    if sys.argv[1:2] == ["--cola"]:
        mod = cargar(sys.argv[2] if len(sys.argv) > 2 else os.path.join(RAIZ, "herramientas", "filmaffinity.py"))
        sys.exit(1 if prueba_cola(mod, sys.argv[3] if len(sys.argv) > 3 else mod.D("filmaffinity.json")) else 0)
    if sys.argv[1:2] == ["--comparar"]:
        ld = lambda f: json.load(open(f, encoding="utf-8-sig"))
        sys.exit(1 if comparar(ld(sys.argv[2]), ld(sys.argv[3])) else 0)
    mod = cargar(sys.argv[1] if len(sys.argv) > 1 else os.path.join(RAIZ, "herramientas", "filmaffinity.py"))
    print(json.dumps(pasada(mod, sys.argv[2] if len(sys.argv) > 2 else mod.D("filmaffinity.json")), ensure_ascii=False, indent=0))
