"""Títulos para la app: en español para países hispanohablantes, en inglés para el resto.

El inglés es el del artículo de la Wikipedia en inglés: es el nombre de consenso (si todo el mundo dice
«La Haine», Wikipedia dice «La Haine»; si es «No Other Choice», dice eso). Se busca por el código de IMDb
en Wikidata (gratis, sin clave), de 150 en 150 y como mucho una consulta por minuto (su límite). Resultado: datos/titulos.json {imdb: {"en", "es_pais"}}.
Uso: python3 titulos.py  (lee datos/seguimiento.json y solo pregunta por los que faltan; --todo, todos)
"""
import json, os, re, sys, time, urllib.parse, urllib.request

AQUI = os.path.dirname(os.path.abspath(__file__))  # en el repo, herramientas/; en el servidor, ~/cine junto a datos/
RAIZ = AQUI if os.path.isdir(os.path.join(AQUI, "datos")) else os.path.dirname(AQUI)
D = lambda n: os.path.join(RAIZ, "datos", n)
UA = "cine-app/1.0 (uso personal; titulos.py)"
PAISES_HISPANOHABLANTES = {
    "Q414", "Q750", "Q298", "Q739", "Q800",  # Argentina, Bolivia, Chile, Colombia, Costa Rica
    "Q241", "Q736", "Q792", "Q29", "Q774",  # Cuba, Ecuador, El Salvador, España, Guatemala
    "Q983", "Q783", "Q96", "Q811", "Q804",  # Guinea Ecuatorial, Honduras, México, Nicaragua, Panamá
    "Q733", "Q419", "Q1183", "Q786", "Q77", "Q717",  # Paraguay, Perú, Puerto Rico, R. Dominicana, Uruguay, Venezuela
}
Q = """SELECT ?imdb ?en ?label ?pais WHERE {
  VALUES ?imdb { %s }
  ?f wdt:P345 ?imdb .
  OPTIONAL { ?w schema:about ?f ; schema:isPartOf <https://en.wikipedia.org/> ; schema:name ?en . }
  OPTIONAL { ?f rdfs:label ?label FILTER(lang(?label) = "en") }
  OPTIONAL { ?f wdt:P495 ?pais . }
}"""


def consulta(ids):
    url = "https://query.wikidata.org/sparql?format=json&query=" + urllib.parse.quote(Q % " ".join(f'"{i}"' for i in ids))
    for intento in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/sparql-results+json"})
            with urllib.request.urlopen(req, timeout=90) as r:
                return json.load(r)["results"]["bindings"]
        except Exception as e:
            print("  Wikidata:", e, flush=True); time.sleep(70)
    return None


def limpio(t):
    # «Sirāt (film)», «No Other Choice (2025 film)» -> sin el paréntesis de desambiguación
    return re.sub(r"\s*\((?:\d{4} )?(?:[A-Za-z-]+ )?film\)$", "", t).strip()


def main():
    seg = json.load(open(D("seguimiento.json"), encoding="utf-8"))["peliculas"]
    try: hechos = json.load(open(D("titulos.json"), encoding="utf-8"))
    except Exception: hechos = {}
    ids = sorted({p["imdb"] for p in seg.values() if p.get("imdb")})
    falta = ids if "--todo" in sys.argv else [i for i in ids if i not in hechos]
    print(f"{len(falta)} por mirar de {len(ids)}", flush=True)
    for n in range(0, len(falta), 150):
        trozo = falta[n:n + 150]
        r = consulta(trozo)
        if r is None:
            raise SystemExit("Consulta incompleta; se conserva el archivo de títulos anterior.")
        for i in trozo: hechos.setdefault(i, {})
        # Una coproducción basta con que tenga un país hispanohablante.
        for i in {b["imdb"]["value"] for b in r}:
            hechos[i].pop("es_pais", None)
        for b in r:
            i = b["imdb"]["value"]; x = hechos[i]
            en = limpio(b["en"]["value"]) if "en" in b else b.get("label", {}).get("value")
            if en: x["en"] = en
            pais = b.get("pais", {}).get("value", "").rsplit("/", 1)[-1]
            if pais in PAISES_HISPANOHABLANTES: x["es_pais"] = True
        print(f"  {min(n + 150, len(falta))}/{len(falta)}", flush=True)
        if n + 150 < len(falta): time.sleep(65)
    with open(D("titulos.json.tmp"), "w", encoding="utf-8") as fh:
        json.dump(hechos, fh, ensure_ascii=False, indent=0, sort_keys=True)
    os.replace(D("titulos.json.tmp"), D("titulos.json"))
    print(f"Hecho: {sum(1 for x in hechos.values() if x.get('en'))} con título en inglés, "
          f"{sum(1 for x in hechos.values() if x.get('es_pais'))} de países hispanohablantes.")


if __name__ == "__main__":
    main()
