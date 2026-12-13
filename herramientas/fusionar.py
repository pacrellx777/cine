#!/usr/bin/env python3
"""Veredictos de cine, paso 2 (5-dic-2026): comprueba los veredictos que ha escrito la rutina y los
junta con datos/veredictos.json. Si algo no cuadra, lo dice y NO guarda esa película (las demás sí).

Uso: python3 herramientas/fusionar.py /tmp/veredictos-nuevos.json
Formato de entrada: {"peliculas": {CLAVE: VEREDICTO, ...}}
CLAVE: la de candidatos.json (lb:…, sc:…, os:…) o, para un estreno que no está en el seguimiento,
«x:» + título en minúsculas y sin acentos + «:» + año (p. ej. «x:club kid:2026»).
VEREDICTO:
  estado        Imprescindible | Probable | En observación | Pasa   (nunca un «no» definitivo)
  resumen       2-3 líneas para Pablo: si le conviene y por qué
  sensacine     {"linea": "…", "contexto": "…", "tono": "…", "video": "id"} o null
  consenso      {"filmaffinity": 7.1 | null, "fa_votos": 1234 | null, "letterboxd": 3.9 | null,
                 "fa_titulo": "título exacto de la ficha", "fa_anio": 2025, "fa_url": "URL de la ficha",
                 "critica": "una línea", "fuentes": ["url", …]}
  encaje        {"texto": "una o dos líneas", "a_favor": ["…"], "en_contra": ["…"]}
  (solo x:)     titulo, titulo_es, anio, directores, fecha_cines_es (AAAA-MM-DD o null)
"""
import datetime as dt, json, os, sys

from filmaffinity import distinta, oficial, problema_ficha

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SALIDA = os.path.join(RAIZ, "datos", "veredictos.json")
ESTADOS = ("Imprescindible", "Probable", "En observación", "Pasa")


def problemas(k, v):
    p = []
    if v.get("estado") not in ESTADOS: p.append(f"estado «{v.get('estado')}» no vale")
    if not (v.get("resumen") or "").strip(): p.append("falta el resumen")
    c = v.get("consenso")
    if not isinstance(c, dict): p.append("falta el consenso")
    else:
        fa = c.get("filmaffinity")
        if fa is not None and not (isinstance(fa, (int, float)) and 1 <= fa <= 10): p.append(f"FilmAffinity {fa} fuera de 1-10")
        if c.get("fa_votos") is not None and not isinstance(c["fa_votos"], int): p.append("fa_votos no es un número entero")
        if not c.get("fuentes"): p.append("el consenso no cita fuentes")
    e = v.get("encaje")
    if not isinstance(e, dict) or not (e.get("texto") or "").strip(): p.append("falta el encaje")
    if k.startswith("x:") and not v.get("titulo"): p.append("una película x: necesita titulo")
    return p


def main():
    nuevos = json.load(open(sys.argv[1], encoding="utf-8"))["peliculas"]
    try:
        todo = json.load(open(SALIDA, encoding="utf-8"))
    except (OSError, ValueError):
        todo = {"peliculas": {}}
    hoy = dt.date.today().isoformat()
    bien, mal = 0, []
    def peliculas(nombre):
        with open(os.path.join(RAIZ, "datos", nombre + ".json"), encoding="utf-8") as fh:
            return json.load(fh)["peliculas"]
    seg, fas = peliculas("seguimiento"), peliculas("filmaffinity")
    manual = "--manual" in sys.argv[2:]
    for k, v in nuevos.items():
        p = problemas(k, v)
        catalogo = seg.get(k) or (v if k.startswith("x:") else {})
        fa = fas.get(k)
        c = v.get("consenso") or {}
        if not p:
            problema = problema_ficha(catalogo, c, fa, exigir=manual or not oficial(catalogo, fa))
            if problema:
                p.append(problema)
            if oficial(catalogo, fa):
                if c.get("filmaffinity") is None:
                    p.append(f"falta aplicar la nota oficial {fa['nota']} con {fa['votos']} votos")
                elif distinta(c.get("filmaffinity"), fa["nota"]):
                    p.append(f"nota enviada {c['filmaffinity']}, oficial {fa['nota']}; revisar el veredicto")
                elif not p:
                    c.update(filmaffinity=fa["nota"], fa_votos=fa["votos"], fa_titulo=fa["titulo_fa"],
                             fa_titulo_original=fa.get("titulo_original_fa"), fa_anio=fa["anio_fa"], fa_url=fa["url"])
            # 13-dic-2026 (sí de Pablo): la regla de los 500 votos la hace cumplir el programa, no solo el prompt
            # (Cliff Booth, Husbands y The Experiment se quedaron «En observación» con 554, 1.713 y 28.000 votos).
            if v.get("estado") == "En observación" and (c.get("fa_votos") or 0) >= 500:
                p.append(f"con {c['fa_votos']} votos en FilmAffinity (500 o más) no puede ser «En observación»: "
                         "elige Imprescindible, Probable o Pasa")
            if not p:
                c.pop("fa_revision", None)
        if p:
            mal.append(f"{k}: {'; '.join(p)}"); continue
        antes = todo["peliculas"].get(k, {})
        hist = antes.get("historial", [])
        if antes.get("estado") and antes["estado"] != v["estado"]:
            hist = (hist + [{"fecha": antes.get("fecha"), "estado": antes["estado"]}])[-10:]
        # 13-dic-2026: dónde se podía ver al escribirlo, para que preparar.py vea cuándo llega a cines o a sus plataformas
        donde = sorted((["cines"] if catalogo.get("cines") else []) + list(catalogo.get("mis_plataformas") or []))
        todo["peliculas"][k] = {**v, "fecha": hoy, "historial": hist, "donde_visto": donde,
                                "estado_antes": antes.get("estado") if antes.get("estado") != v["estado"] else antes.get("estado_antes")}
        bien += 1
    if manual and mal:
        print("Lote pendiente de corregir. No se ha publicado ninguna película.")
        print("\n".join(mal))
        sys.exit(2)
    todo["actualizado"] = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    todo["cuenta"] = {e: sum(1 for x in todo["peliculas"].values() if x["estado"] == e) for e in ESTADOS}
    with open(SALIDA + ".tmp", "w", encoding="utf-8", newline="\r\n") as fh:
        json.dump(todo, fh, ensure_ascii=False, indent=1)
    json.load(open(SALIDA + ".tmp", encoding="utf-8"))  # se comprueba que se lee antes de sustituir
    os.replace(SALIDA + ".tmp", SALIDA)
    print(f"Guardados {bien} veredictos ({len(todo['peliculas'])} en total: {todo['cuenta']})")
    if mal:
        print("NO guardados (corrígelos y vuelve a fusionar):"); print("\n".join("  " + m for m in mal))
        sys.exit(2)


if __name__ == "__main__":
    main()
