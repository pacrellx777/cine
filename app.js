/* Cine — la app de Pablo (5-dic-2026). Solo lee los JSON de datos/ (los sube el servidor y la
   rutina «Veredictos de cine»). Lo único que guarda es local: las que marcas como vistas y tu última visita. */
"use strict";

const HOY = new Date(); HOY.setHours(0, 0, 0, 0);
const AÑO = HOY.getFullYear();
const ISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const ESTADOS = { "Imprescindible": "imprescindible", "Probable": "probable", "En observación": "observacion", "Pasa": "pasa" };
const PESO = { "Imprescindible": 30, "Probable": 20, "En observación": 8, "Pasa": 0 };
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = s => String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const fecha = s => { if (!s) return null; const d = new Date(String(s).slice(0, 10) + "T00:00:00"); return isNaN(d) ? null : d; };
const dias = d => Math.round((d - HOY) / 864e5);
const fmt = (d, o) => d.toLocaleDateString("es-ES", o || { day: "numeric", month: "short" });
const num = (x, dec = 1) => x == null ? "—" : Number(x).toLocaleString("es-ES", { minimumFractionDigits: dec, maximumFractionDigits: dec });

const clavesUnidas = new Map();
const local = {
  get vistas() { try { return JSON.parse(localStorage.getItem("cine:vistas") || "{}"); } catch { return {}; } },
  marcar(k, si) { const v = this.vistas; si ? v[k] = ISO(new Date()) : delete v[k]; localStorage.setItem("cine:vistas", JSON.stringify(v)); },
};

let PELIS = [], DATOS = {}, ULTIMA = null;
let YA_VISTAS = [];  // las que ya vio en Letterboxd: fuera de las listas, pero el buscador las encuentra

async function cargar(n) {
  try {
    const r = await fetch(`datos/${n}.json?v=${Date.now() / 6e5 | 0}`, { cache: "no-cache" });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

/* Une seguimiento + veredictos + Letterboxd en una lista de películas */
function construir(seg, ver, lb, sc, fa, tit) {
  const vistasLB = new Map(), porSlug = new Map(), incluidas = new Set();
  const fich = {};
  (lb?.fichas || []).forEach(f => fich[f.slug] = f);
  (lb?.vistas || []).forEach(v => {
    const f = fich[v.slug] || {};
    const c = norm(f.titulo || v.nombre.replace(/\s*\(\d{4}\)$/, "")) + "|" + (f.anio || v.nombre?.match(/\((\d{4})\)$/)?.[1] || "");
    porSlug.set(v.slug, v);
    vistasLB.set(c, vistasLB.has(c) ? null : v);
  });
  const claveVista = (t, a) => [0, -1, 1].map(d => norm(t) + "|" + (a ? a + d : "")).concat(norm(t) + "|").map(c => vistasLB.get(c)).find(Boolean);
  const yaVista = (t, a) => !!claveVista(t, a);
  YA_VISTAS = [];
  const scPor = {};
  Object.entries(sc?.videos || {}).forEach(([id, v]) => (v.peliculas || []).forEach(p => {
    [p.titulo_original, p.titulo_es].forEach(t => t && (scPor[norm(t)] ??= []).push({ ...p, video: id, habla: v.habla }));
  }));
  const V = ver?.peliculas || {};
  const out = [];
  const grupos = new Map();
  clavesUnidas.clear();
  for (const [clave, peli] of Object.entries(seg?.peliculas || {})) {
    const fuente = peli.fuente_estreno_es || "";
    const director = (peli.directores || []).map(norm).sort().join("|");
    const id = /^https:\/\/www\.caramelfilms\.es\/peliculas\/[^/?#]+\/?$/.test(fuente) && director && peli.anio
      ? [fuente.replace(/\/$/, ""), director, peli.anio].join("|") : clave;
    if (!grupos.has(id)) grupos.set(id, []);
    grupos.get(id).push([clave, peli]);
  }
  const vistasGuardadas = local.vistas;
  let migradas = false;
  for (const grupo of grupos.values()) {
    grupo.sort(([a], [b]) => Number(b.startsWith("lb:")) - Number(a.startsWith("lb:")));
    const [k] = grupo[0];
    const p = Object.assign({}, ...grupo.slice().reverse().map(([, peli]) => peli));
    const alias = grupo.map(([, peli]) => peli.titulo);
    const claves = grupo.map(([clave]) => clave);
    p.origen = [...new Set(grupo.flatMap(([, peli]) => peli.origen || []))];
    for (const otra of claves.slice(1)) {
      clavesUnidas.set(otra, k);
      if (vistasGuardadas[otra]) {
        vistasGuardadas[k] ||= vistasGuardadas[otra];
        delete vistasGuardadas[otra];
        migradas = true;
      }
    }
    const propio = k.startsWith("lb:") ? k.slice(3) : null;
    const nombres = [...alias, p.jw_titulo, p.titulo_es_verificado, tit?.[p.imdb]?.en].filter(Boolean);
    const cv = porSlug.get(propio) || nombres.map(t => claveVista(t, p.anio)).find(Boolean);
    if (cv) incluidas.add(cv.slug);
    const slug = cv?.slug || propio;
    const f = fich[slug] || {};
    if (f.titulo && !alias.includes(f.titulo)) alias.push(f.titulo);
    const ops = [...alias, p.jw_titulo].flatMap(t => t ? scPor[norm(t)] || [] : []);
    (cv ? YA_VISTAS : out).push({ vistaLB: cv ? { nota: cv.nota } : null, k, ...p, poster: p.poster || f.poster, alias, claves, titulo_es: p.titulo_es_verificado || p.jw_titulo || p.titulo, slug, lb: f, v: claves.map(clave => V[clave]).find(Boolean) || null,
      sc: ops.find(o => o.papel === "principal") || ops[0] || null });
  }
  if (migradas) localStorage.setItem("cine:vistas", JSON.stringify(vistasGuardadas));
  for (const [k, v] of Object.entries(V)) if (k.startsWith("x:")) {
    if (yaVista(v.titulo, v.anio)) continue;
    out.push({ k, titulo: v.titulo, titulo_es: v.titulo_es || v.titulo, anio: v.anio, directores: v.directores || [],
      cines: [], mis_plataformas: [], digital: [], fechas_es: v.fecha_cines_es ? { cines: v.fecha_cines_es } : {}, v, lb: {}, sc: null });
  }
  for (const [slug, vista] of porSlug) {
    if (vista.nota == null || incluidas.has(slug)) continue;
    const f = fich[slug] || {};
    const titulo = f.titulo || vista.nombre.replace(/\s*\(\d{4}\)$/, "");
    const anio = f.anio || Number(vista.nombre.match(/\((\d{4})\)$/)?.[1]) || null;
    YA_VISTAS.push({ k: "lb:" + slug, slug, titulo, titulo_es: titulo, anio, directores: f.directores || [],
      reparto: f.reparto || [], poster: f.poster, lb: f, vistaLB: { nota: vista.nota }, origen: ["historial"] });
  }
  // Nota de FilmAffinity: la leída directamente de FilmAffinity (datos/filmaffinity.json, desde el PC) manda;
  // si no hay, la que encontró la rutina de veredictos.
  const FA = fa?.peliculas || {};
  for (const p of out.concat(YA_VISTAS)) {
    const d = (p.claves || [p.k]).map(k => FA[k]).find(x => x?.nota && !x.dudosa) || FA[p.k], c = p.v?.consenso || {};
    // Seguimiento usa el estreno español de Silencio (2017); su ficha de FA es de 2016.
    if (p.imdb === "tt0490215" && !d?.dudosa && d?.anio_fa === 2016) p.anio = d.anio_fa;
    p.fa = d?.dudosa ? null : d?.nota ? { nota: d.nota, votos: d.votos, url: d.url }
      : !c.fa_revision && c.filmaffinity ? { nota: c.filmaffinity, votos: c.fa_votos, url: c.fa_url } : null;
  }
  // Excepciones verificadas por IMDb. Los títulos de España proceden del ICAA
  // y de la cartelera española. Se conservan aunque se renueven los JSON.
  const titulosVerificados = {
    tt32888226: ["Yellow Letters", "Cartas de Estado"],
    tt32612507: ["Lee Cronin's The Mummy", "La momia de Lee Cronin"],
    tt2735996: ["Nobody Wants the Night", "Nadie quiere la noche"],
    tt11891850: ["Hard Truths", "Mi única familia (Hard Truths)"],
  };
  const T = tit || {};
  for (const p of out.concat(YA_VISTAS)) {
    const t = T[p.imdb || p.k];
    const verificado = titulosVerificados[p.imdb];
    if (!t && !verificado) continue;
    p.titulo_es = verificado?.[1] || p.titulo_es_verificado || t?.es || p.titulo_es;
    if (p.imdb === "tt11891850" && !p.directores?.length) p.directores = ["Mike Leigh"];
    const nuevo = t?.pais_principal && t.es_pais ? p.titulo_es : (verificado?.[0] || t?.en);
    if (nuevo && nuevo !== p.titulo) { p.titulo_orig = p.titulo; p.titulo = nuevo; }
  }
  for (const p of out.concat(YA_VISTAS)) {
    p.busca = norm([p.titulo, p.titulo_orig, p.titulo_es, ...(p.alias || []), ...(titulosVerificados[p.imdb] ? [p.jw_titulo, T[p.imdb]?.en] : []), ...(p.directores || [])].filter(Boolean).join(" "));
  }
  return out;
}
// Plataformas de Pablo (5-dic-2026: solo Prime Video y Movistar Plus+; lo demás, por Stremio). Logos de Simple Icons (CC0).
const PLAT = {
  "Prime Video": { color: "#00a8e1", vb: "0 8.3 24 7.4", marca: true, logo: "M0 9.508c0-.043.01-.073.028-.09.018-.017.047-.025.086-.025h.329c.07 0 .112.034.127.101l.032.119c.091-.088.202-.159.33-.21a1.04 1.04 0 0 1 .396-.079c.294 0 .528.109.7.326.171.217.257.51.257.88 0 .254-.042.475-.127.665-.086.19-.201.335-.347.437a.85.85 0 0 1-.502.154c-.125 0-.243-.02-.355-.06a.857.857 0 0 1-.288-.164v1.003c0 .043-.008.073-.025.09-.017.016-.046.025-.09.025H.115c-.04 0-.068-.009-.086-.025-.019-.017-.028-.047-.028-.09zm1.113.32a.868.868 0 0 0-.447.124v1.206a.834.834 0 0 0 .447.124c.17 0 .296-.058.376-.174.081-.117.121-.3.121-.55 0-.254-.04-.439-.118-.555-.08-.116-.206-.174-.379-.174zm2.248-.087c.121-.134.236-.23.344-.286a.733.733 0 0 1 .345-.085h.063c.043 0 .073.009.092.025.018.017.027.047.027.09v.385c0 .04-.008.068-.025.087-.017.018-.046.027-.089.027a.923.923 0 0 1-.082-.004 1.369 1.369 0 0 0-.383.025c-.1.02-.186.045-.256.076v1.54c0 .04-.008.069-.025.087-.016.018-.046.028-.089.028h-.437c-.04 0-.069-.01-.087-.028-.018-.018-.028-.047-.028-.087V9.508c0-.043.01-.073.028-.09.018-.017.047-.025.087-.025h.328c.07 0 .112.034.128.1zm1.526-.71a.396.396 0 0 1-.278-.096.338.338 0 0 1-.105-.262c0-.11.035-.197.105-.26a.395.395 0 0 1 .278-.097c.116 0 .208.032.278.096.07.064.105.151.105.261a.34.34 0 0 1-.105.262.396.396 0 0 1-.278.096zm-.333.477c0-.043.01-.073.027-.09.019-.017.048-.025.087-.025h.438c.043 0 .072.008.089.025s.025.047.025.09v2.113c0 .04-.008.069-.025.087-.017.018-.046.028-.09.028h-.437c-.04 0-.068-.01-.087-.028-.018-.018-.027-.047-.027-.087zm1.837.11c.161-.107.306-.183.435-.227.13-.045.263-.067.4-.067.273 0 .466.098.579.294.155-.104.3-.18.438-.225.137-.046.278-.069.424-.069.213 0 .377.06.495.179.117.12.175.286.175.5v1.618c0 .04-.008.069-.025.087-.017.019-.046.027-.089.027h-.438c-.04 0-.068-.008-.086-.027-.018-.018-.028-.047-.028-.087V10.15c0-.208-.092-.312-.278-.312-.164 0-.33.04-.497.119v1.664c0 .04-.008.069-.025.087-.017.019-.046.027-.09.027h-.437c-.04 0-.068-.008-.086-.027-.019-.018-.028-.047-.028-.087V10.15c0-.208-.093-.312-.278-.312-.17 0-.337.04-.502.123v1.66c0 .04-.008.069-.025.087-.017.019-.046.027-.089.027h-.438c-.039 0-.068-.008-.086-.027-.018-.018-.027-.047-.027-.087V9.508c0-.043.009-.073.027-.09.018-.017.047-.025.086-.025h.329c.07 0 .112.034.128.101zm4.387 1.16a1.81 1.81 0 0 1-.451-.05c.018.204.08.35.185.44.105.088.263.132.476.132.085 0 .168-.005.249-.016a3.08 3.08 0 0 0 .362-.078.143.143 0 0 1 .023-.002c.052 0 .078.035.078.105v.211c0 .049-.007.083-.02.103a.169.169 0 0 1-.08.053 1.953 1.953 0 0 1-.708.128c-.377 0-.666-.103-.868-.312-.203-.207-.304-.505-.304-.893 0-.398.104-.71.31-.935.207-.227.494-.34.862-.34.283 0 .504.069.664.206a.69.69 0 0 1 .24.55c0 .23-.087.403-.258.52-.172.119-.425.177-.76.177zm.064-.99c-.292 0-.46.18-.506.54.122.025.257.037.406.037.155 0 .267-.024.337-.071.07-.047.105-.12.105-.218 0-.193-.114-.289-.342-.289zm2.948 1.946a.21.21 0 0 1-.075-.011.119.119 0 0 1-.05-.037.274.274 0 0 1-.038-.071l-.777-2.04a1.863 1.863 0 0 1-.023-.063.162.162 0 0 1-.009-.05c0-.047.03-.07.091-.07h.454c.049 0 .084.01.107.028.023.018.04.049.052.092l.468 1.622.477-1.622a.175.175 0 0 1 .052-.092c.023-.018.058-.027.107-.027h.44c.061 0 .091.022.091.068a.16.16 0 0 1-.009.05l-.022.065-.777 2.039a.274.274 0 0 1-.039.07.122.122 0 0 1-.047.038.207.207 0 0 1-.078.01zm2.02-2.703a.393.393 0 0 1-.277-.097.338.338 0 0 1-.105-.26c0-.11.035-.198.105-.262a.393.393 0 0 1 .277-.096c.115 0 .207.032.277.096.07.064.104.151.104.261 0 .11-.034.197-.104.261a.393.393 0 0 1-.277.097zm-.218 2.703c-.04 0-.068-.01-.086-.028-.019-.018-.028-.047-.028-.087V9.507c0-.043.01-.072.028-.09.018-.016.047-.024.086-.024h.436c.042 0 .072.008.089.025.016.017.024.046.024.09v2.111c0 .04-.008.07-.024.087-.017.019-.047.028-.09.028zm1.948.05a.869.869 0 0 1-.513-.153.97.97 0 0 1-.334-.426 1.6 1.6 0 0 1-.116-.63c0-.38.09-.682.268-.91a.856.856 0 0 1 .709-.341.98.98 0 0 1 .622.206V8.458c0-.043.01-.073.027-.09.018-.016.047-.025.087-.025h.436c.042 0 .071.009.088.025.017.017.025.047.025.09v3.161c0 .04-.008.07-.025.087-.017.019-.046.028-.088.028h-.364a.135.135 0 0 1-.084-.023.137.137 0 0 1-.043-.078l-.027-.105a.958.958 0 0 1-.668.256zm.218-.504a.762.762 0 0 0 .418-.128v-1.21a.872.872 0 0 0-.45-.114c-.16 0-.28.06-.358.18-.08.121-.118.304-.118.548 0 .245.041.426.124.546.084.119.212.178.384.178zm2.588-.51c-.169 0-.315-.016-.44-.05.018.201.078.345.18.432.103.087.257.13.465.13.083 0 .164-.005.242-.016a2.997 2.997 0 0 0 .354-.076.135.135 0 0 1 .022-.002c.05 0 .075.035.075.103v.207c0 .048-.007.082-.02.101a.165.165 0 0 1-.077.052 1.895 1.895 0 0 1-.69.126c-.367 0-.65-.102-.846-.306-.197-.204-.296-.496-.296-.876 0-.39.1-.695.302-.917.202-.222.482-.333.84-.333.276 0 .492.068.647.203a.678.678 0 0 1 .234.539c0 .225-.084.395-.251.51-.168.115-.415.173-.74.173zm.063-.97c-.285 0-.45.176-.494.53.119.024.25.036.396.036.15 0 .26-.024.329-.07.068-.046.102-.117.102-.213 0-.19-.111-.284-.333-.284zm2.442 2.003c-.36 0-.642-.11-.845-.328-.203-.218-.304-.523-.304-.914 0-.388.101-.691.304-.91.203-.218.485-.327.845-.327s.642.109.845.327c.203.219.304.522.304.91 0 .39-.101.696-.304.914-.203.218-.485.328-.845.328zm0-.514c.318 0 .477-.242.477-.728 0-.483-.16-.724-.477-.724-.318 0-.477.241-.477.724 0 .486.16.728.477.728zm-6.844 1.886c.405-.306.944-.408 1.39-.408.418 0 .756.09.828.185.15.2-.039 1.584-.775 2.244-.112.102-.22.047-.17-.087.166-.442.536-1.436.36-1.677-.175-.242-1.158-.115-1.6-.058-.068.008-.107-.02-.112-.061v-.023c.004-.036.03-.078.079-.115zm-10.184-.172a.105.105 0 0 1 .106-.091c.027 0 .057.009.089.028a11.778 11.778 0 0 0 6.194 1.772c1.52 0 3.19-.34 4.726-1.043.232-.105.426.164.2.346-1.371 1.09-3.359 1.67-5.07 1.67-2.397 0-4.557-.956-6.191-2.547a.173.173 0 0 1-.054-.097Z" },
  "Movistar Plus+": { color: "#019df4", logo: "M4.512 5.187c-1.113.018-3.165.567-4.102 4.401-.409 1.67-.567 3.413-.217 5.485.322 1.912.893 3.562 1.278 4.471.132.314.339.64.498.842.456.579 1.217.542 1.536.384.348-.172.748-.586.605-1.534-.07-.458-.272-1.127-.386-1.499-.349-1.141-.814-2.518-.854-3.5-.054-1.311.463-1.483.806-1.56.576-.126 1.06.508 1.52 1.303.548.949 1.488 2.63 2.255 3.915.692 1.16 1.97 2.401 4.02 2.316 2.091-.087 3.633-.886 4.427-3.402.594-1.882.999-3.289 1.651-4.729.75-1.657 1.75-2.543 2.592-2.272.782.25.977 1.016.986 2.14.009.996-.107 2.093-.196 2.898-.032.293-.09.881-.066 1.207.047.643.325 1.284 1.046 1.386.77.109 1.387-.506 1.633-1.25.098-.293.18-.742.225-1.06.226-1.608.284-2.689.183-4.333-.12-1.924-.495-3.678-1.152-5.196-.627-1.452-1.635-2.382-2.927-2.464-1.43-.091-3.072.86-3.934 2.704-.793 1.7-1.428 3.444-1.814 4.336-.39.903-.965 1.459-1.847 1.552-1.08.114-2.01-.67-2.692-1.79-.593-.975-1.77-2.832-2.4-3.456-.592-.584-1.267-1.317-2.674-1.295z" },
  "Stremio": { color: "#7b5bf5", logo: "M12 0a1.2 1.2 0 0 0-.85.354L.353 11.15c-.47.47-.47 1.227 0 1.697L11.15 23.647a1.2 1.2 0 0 0 1.7 0l10.797-10.8c.47-.47.47-1.226 0-1.696L12.85.354A1.2 1.2 0 0 0 12 0zm-1.674 7.586a.2.2 0 0 1 .002 0 .2.2 0 0 1 .129.04l5.729 4.214a.2.2 0 0 1 0 .323l-5.73 4.213a.2.2 0 0 1-.317-.16v-8.43a.2.2 0 0 1 .187-.2z" }
};
const logo = n => PLAT[n] ? `<svg class="logo${PLAT[n].marca ? " marca" : ""}" viewBox="${PLAT[n].vb || "0 0 24 24"}"><path d="${PLAT[n].logo}"/></svg>` : "";
const enStremio = p => p.digital?.length || p.otras_plataformas?.length;  // ya hay copia digital: en Stremio se encuentra
const stremioUrl = p => `https://web.stremio.com/#/detail/movie/${esc(p.imdb)}`;
// https siempre: el iPhone solo abre la película dentro de la app (enlace universal) si el enlace es https (Movistar llega en http)
const platUrl = (p, n) => (p.enlaces?.[n] || p.jw || "").replace(/^http:\/\//, "https://") || null;

const estadoDe = p => p.v?.estado || null;
const claseEstado = e => e ? "e-" + ESTADOS[e] : "e-sin";
const reciente = p => (p.anio || 0) >= AÑO - 1;
function fechaCines(p) { const f = p.fechas_es || {}; return fecha(f.cines || f.cines_limitado); }

/* Dónde se puede ver HOY: cines (si es estreno), sus plataformas o Stremio (ya hay copia digital) */
function donde(p, dia = HOY) {
  const fc = fechaCines(p);
  // Solo estrenos de verdad (5-dic-2026, Pablo): estrenada en España hace 5 meses o menos (incluye las que tardan en irse
  // de algún cine). Más antiguas = reestrenos o sesiones sueltas: fuera. Sin fecha española, solo si es del año en curso.
  const enCines = p.cines?.length && (fc ? fc <= dia && (dia - fc) / 864e5 < 150 : (p.anio || 0) >= dia.getFullYear());
  if (enCines) return { tipo: "cine", txt: "En cines", clase: "donde-cine" };
  if (p.mis_plataformas?.length) return { tipo: "casa", txt: "En " + p.mis_plataformas[0], clase: "donde-casa" };
  if (enStremio(p)) return { tipo: "stremio", txt: "Buscar en Stremio", clase: "donde-stremio" };
  return null;
}

/* Generador pseudoaleatorio con la fecha como semilla: la selección cambia cada día y no al recargar */
function semilla(str) { let h = 2166136261; for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return () => ((h = Math.imul(h ^ h >>> 15, 2246822507), h = Math.imul(h ^ h >>> 13, 3266489909), (h ^= h >>> 16) >>> 0) / 4294967296); }

/* 19-dic-2026 (sí de Pablo): turnos en vez de reconstruir los días anteriores. Del 8 al 18-dic salían casi siempre
   las mismas (Train Dreams, Nouvelle Vague, Sirat): las primeras empataban, el «no repetir» se rehacía con solo 6 días
   y dependía de los datos de cada día, y las de 2025-26 ganaban siempre (+25). Ahora cada película tiene UN día de
   turno en cada tanda de TURNO días (cambia de tanda en tanda, así los compañeros también cambian), y solo puede salir
   ese día: no se repite en ~10 días, sin historial. Además, nunca la misma que ayer (cambio de tanda). */
const TURNO = 10;
const diaN = d => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);
function turnoDe(k, n) { const t = Math.floor(n / TURNO); return Math.floor(semilla(k + "|" + t)() * TURNO) === n - t * TURNO; }

function eleccionDe(dia, candidatas, excluir) {
  const n = diaN(dia), rnd = semilla(ISO(dia)), pool = [];
  for (const p of candidatas) {
    if (!turnoDe(p.k, n) || excluir.has(p.k)) continue;
    const tipo = donde(p, dia)?.tipo;
    if (!tipo) continue;
    const puntos = PESO[estadoDe(p)] + (p.anio >= dia.getFullYear() - 1 ? 10 : 0) + (p.fa?.nota || 6) * 1.5 + rnd() * 18;
    pool.push({ p, tipo, puntos });
  }
  pool.sort((a, b) => b.puntos - a.puntos);
  const elegidas = [], tipos = new Map();
  function tomar(filtro) {
    const item = pool.find(({ p, tipo }) => !elegidas.includes(p) && (tipos.get(tipo) || 0) < 2 && filtro(p));
    if (!item) return;
    elegidas.push(item.p);
    tipos.set(item.tipo, (tipos.get(item.tipo) || 0) + 1);
  }
  tomar(p => p.origen?.includes("watchlist"));
  tomar(p => !p.origen?.includes("watchlist"));
  for (let i = elegidas.length; i < 4; i++) tomar(() => true);
  return elegidas;
}

function sesionDeHoy() {
  const vistas = local.vistas;
  const candidatas = PELIS.filter(p => !vistas[p.k] && PESO[estadoDe(p)] >= 8);
  const ayer = new Date(HOY.getFullYear(), HOY.getMonth(), HOY.getDate() - 1);
  const deAyer = new Set(eleccionDe(ayer, candidatas, new Set()).map(p => p.k));
  return eleccionDe(HOY, candidatas, deAyer);
}

/* ---------- Piezas ---------- */
function imagenPoster(p, cls = "") {
  return p.poster ? `<img class="${cls}" src="${esc(p.poster)}" alt="" loading="lazy" decoding="async">`
    : `<div class="sin-poster">${esc(p.titulo)}</div>`;
}
const chipEstado = p => `<span class="estado ${claseEstado(estadoDe(p))}">${esc(estadoDe(p) || "Sin veredicto aún")}</span>`;
const chipFA = p => p.fa?.nota ? `<span class="nota-fa"><small>FA</small> ${num(p.fa.nota)}</span>` : "";
const dirs = p => (p.directores || []).slice(0, 2).join(" y ");
function primeraFrase(t) { const m = String(t || "").match(/^.+?[.!?](\s|$)/); return m ? m[0].trim() : t || ""; }

function pase(p, i, n) {
  const d = donde(p);
  const canal = d.tipo === "casa" ? p.mis_plataformas[0] : d.tipo;
  const icono = canal === "cine" ? "🎟" : logo(canal === "stremio" ? "Stremio" : canal);
  const fondo = p.fondo || p.poster;
  const porque = p.v?.resumen || p.sc?.opinion || p.sinopsis || "";
  return `<button class="pase" data-k="${esc(p.k)}" aria-label="${esc(p.titulo)}">
    ${fondo ? `<img class="luz" src="${esc(fondo)}" alt="" decoding="async">` : `<div class="luz sin-poster"></div>`}
    <span class="orden">${i + 1} de ${n}</span><span class="canal" data-canal="${esc(canal)}"><span aria-hidden="true">${icono}</span>${esc(d.txt)}</span>
    <div class="cuerpo">
      <h2>${esc(p.titulo)}</h2>
      <p class="meta">${[dirs(p), p.anio, p.duracion ? p.duracion + " min" : ""].filter(Boolean).map(esc).join(", ")}</p>
      <p class="porque">${esc(porque)}</p>
      <div class="pie">${chipEstado(p)}${chipFA(p)}</div>
    </div></button>`;
}
// La etiqueta del veredicto va sobre el póster (solo las que importan); debajo, título y año con la nota de FilmAffinity
const cartel = (p, detalle) => `<button class="cartel" data-k="${esc(p.k)}"><div class="poster">${imagenPoster(p)}${PESO[estadoDe(p)] >= 8 ? chipEstado(p) : ""}</div>
  <div class="t">${esc(p.titulo)}</div><div class="m">${detalle ? esc(detalle) : [p.anio, p.fa?.nota ? "FA " + num(p.fa.nota) : ""].filter(Boolean).map(esc).join(", ")}</div></button>`;
function fila(titulo, sub, lista, detalle) {
  if (!lista.length) return "";
  return `<section class="bloque"><h3>${esc(titulo)}</h3>${sub ? `<p class="sub">${esc(sub)}</p>` : ""}
    <div class="fila">${lista.map(p => cartel(p, detalle?.(p))).join("")}</div></section>`;
}
function falta(d) { const n = dias(d); return n === 0 ? "hoy" : n === 1 ? "mañana" : n < 0 ? `hace ${-n} días` : `en ${n} días`; }
function filaEstreno(p, d, extra = "") {
  return `<button class="estreno" data-k="${esc(p.k)}"><div class="mini">${imagenPoster(p)}</div>
    <div><div class="t">${esc(p.titulo)}</div><div class="m">${chipEstado(p)}${extra ? `<span>${esc(extra)}</span>` : ""}</div></div>
    <span class="falta">${d ? esc(falta(d)) : chipFA(p)}</span></button>`;
}

/* ---------- Vistas ---------- */
const orden = (a, b) => (PESO[estadoDe(b)] ?? -1) - (PESO[estadoDe(a)] ?? -1) || (b.fa?.nota || 0) - (a.fa?.nota || 0);

function vistaHoy() {
  const ses = sesionDeHoy();
  const vistas = local.vistas;
  // Cada día cambia el orden, pero dentro de cada veredicto: las Imprescindibles siempre delante (11-dic-2026, Pablo).
  const fechaFilas = ISO(HOY);
  const libres = PELIS.filter(p => !vistas[p.k] && !ses.includes(p))
    .map(p => ({ p, peso: PESO[estadoDe(p)] ?? -1, posicion: semilla(fechaFilas + "|" + p.k)() }))
    .sort((a, b) => b.peso - a.peso || a.posicion - b.posicion || a.p.k.localeCompare(b.p.k))
    .map(item => item.p);
  const buena = p => PESO[estadoDe(p)] >= 20;
  const alCine = libres.filter(p => donde(p)?.tipo === "cine" && buena(p));
  const enCasa = libres.filter(p => ["casa", "stremio"].includes(donde(p)?.tipo) && buena(p) && reciente(p));
  const clasicos = libres.filter(p => ["casa", "stremio"].includes(donde(p)?.tipo) && buena(p) && !reciente(p));
  const obs = libres.filter(p => estadoDe(p) === "En observación");
  let h = "";
  if (ses.length) {
    h += `<div class="sesion encendido" id="sesion">${ses.map((p, i) => pase(p, i, ses.length)).join("")}</div>
      <div class="puntos" id="puntos">${ses.map((_, i) => `<i class="${i ? "" : "on"}"></i>`).join("")}</div>`;
  } else {
    h += `<p class="vacio">Todavía no hay veredictos. La rutina los escribe cada mañana a las 8:00; mañana tendrás aquí tus películas del día.</p>`;
  }
  h += radar();
  h += novedades();
  h += fila("Al cine", "Estrenos en cartelera que te encajan", alCine);
  h += fila("En casa", "Estrenos ya en tus plataformas o en digital", enCasa);
  h += fila("Clásicos pendientes", "De tu watchlist, listos para ver", clasicos.slice(0, 20));
  h += fila("En observación", "Aún hay poca información: se siguen de cerca", obs.slice(0, 20));
  h += pie();
  $("#vista").innerHTML = h;
  const s = $("#sesion");
  if (s) s.addEventListener("scroll", () => {
    const i = Math.round(s.scrollLeft / (s.firstElementChild.offsetWidth + 12));
    [...$("#puntos").children].forEach((e, j) => e.classList.toggle("on", i === j));
  }, { passive: true });
}

function novedades() {
  if (!ULTIMA) return "";
  const items = [];
  (DATOS.seg?.cambios || []).filter(c => ["cines","digital","mis_plataformas"].includes(c.campo) && fecha(c.fecha) > ULTIMA).slice(-6).forEach(c => {
    const p = PELIS.find(x => x.k === (clavesUnidas.get(c.pelicula) || c.pelicula)); if (!p) return;
    const que = { cines: "ya está en cines", mis_plataformas: "ya está en " + c.nuevo[0], digital: "ya salió en digital" }[c.campo];
    items.push(`<li><button data-k="${esc(p.k)}"><b>${esc(p.titulo)}</b> ${esc(que)}</button></li>`);
  });
  PELIS.filter(p => p.v && fecha(p.v.fecha) > ULTIMA && p.v.estado_antes && p.v.estado_antes !== p.v.estado).slice(0, 6).forEach(p =>
    items.push(`<li><button data-k="${esc(p.k)}"><b>${esc(p.titulo)}</b> pasa de ${esc(p.v.estado_antes)} a ${esc(p.v.estado)}</button></li>`));
  return items.length ? `<div class="novedades"><h3>Desde tu última visita</h3><ul>${items.join("")}</ul></div>` : "";
}

function radar() {
  const avisos = new Map();
  const vistas = local.vistas;
  const catalogo = new Map(PELIS.filter(p => !vistas[p.k]).map(p => [p.k, p]));
  function incluir(p, dia, texto, peso) {
    const f = fecha(dia);
    if (!p || !f || dias(f) > 0 || dias(f) < -1) return;
    if (dias(f) === -1 && !p.origen?.includes("watchlist") && !(estadoDe(p) === "Imprescindible" && peso === 20)) return;
    const orden = 100 * dias(f) + peso + (p.origen?.includes("watchlist") ? 8 : 0)
      + (p.sc?.tono === "entusiasta" ? 6 : 0) + dias(f);
    if (!avisos.has(p.k) || avisos.get(p.k).orden < orden)
      avisos.set(p.k, { p, f, texto, orden });
  }
  for (const c of DATOS.seg?.cambios || []) {
    const p = catalogo.get(clavesUnidas.get(c.pelicula) || c.pelicula);
    if (!p || !c.nuevo?.length) continue;
    const estrenoSeguido = c.campo === "fecha_cines_es" && p.origen?.includes("watchlist");
    if (!estrenoSeguido && !(PESO[estadoDe(p)] >= 20)) continue;
    const d = donde(p);
    if (c.campo === "fecha_cines_es" && c.nuevo[0] === p.fechas_es?.cines && fecha(c.nuevo[0]) >= HOY) incluir(p, c.fecha, "Estreno en España el " + fmt(fecha(c.nuevo[0])), 24);
    else if (c.campo === "mis_plataformas") {
      const plat = c.nuevo.find(x => p.mis_plataformas?.includes(x));
      if (plat) incluir(p, c.fecha, "Detectada en " + plat, 20);
    } else if (c.campo === "cines" && d?.tipo === "cine")
      incluir(p, c.fecha, "Detectada en cartelera", 20);
    else if (c.campo === "digital" && p.digital?.length)
      incluir(p, c.fecha, "Detectada en digital", 12);
  }
  const lista = [...avisos.values()].sort((a,b) => b.orden - a.orden || b.f - a.f).slice(0,4);
  return lista.length ? `<section class="novedades"><h3>Radar de novedades</h3><ul>${lista.map(({p,f,texto}) =>
    `<li><button data-k="${esc(p.k)}"><b>${esc(p.titulo)}</b> · ${esc(texto)}${p.origen?.includes("watchlist") ? " · En tu watchlist" : p.sc?.tono === "entusiasta" ? " · Calvo la recomienda" : ""} · ${esc(fmt(f))}</button></li>`).join("")}</ul></section>` : "";

}

/* Agenda (rediseño 5-dic-2026, Pablo: «sosa, una lista sin más»): calendario del mes con el cartel de la mejor
   película de cada día, en cines o en casa; al tocar un día salen sus estrenos debajo. */
let agModo = "cine", agMes = null, agDia = null;
function estrenosAgenda(modo) {
  const vistas = local.vistas, out = [];
  for (const p of PELIS) {
    if (vistas[p.k] || estadoDe(p) === "Pasa") continue;
    if (modo === "cine") { const d = fechaCines(p); if (d && dias(d) >= -40) out.push({ p, d, que: "en cines" }); }
    else { const d = fecha(p.fechas_es?.digital || p.fechas_es?.fisico); if (d && dias(d) >= -40) out.push({ p, d, que: p.fechas_es?.digital ? "en digital" : "en Blu-ray" }); }
  }
  return out.sort((a, b) => a.d - b.d || orden(a.p, b.p));
}
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
function vistaAgenda() {
  const todos = estrenosAgenda(agModo);
  const porDia = {};
  todos.forEach(x => (porDia[ISO(x.d)] ??= []).push(x));
  if (!agDia || !porDia[agDia]) {            // por defecto, el próximo día con estrenos
    const prox = todos.find(x => dias(x.d) >= 0) || todos[todos.length - 1];
    agDia = prox ? ISO(prox.d) : ISO(HOY);
    agMes = null;
  }
  if (!agMes) { const d = fecha(agDia); agMes = new Date(d.getFullYear(), d.getMonth(), 1); }
  const meses = [...new Set(todos.map(x => x.d.getFullYear() * 12 + x.d.getMonth()))];
  const mi = agMes.getFullYear() * 12 + agMes.getMonth();
  const hayAntes = meses.some(m => m < mi), hayDespues = meses.some(m => m > mi);
  // Rejilla: semanas de lunes a domingo
  const ini = new Date(agMes); ini.setDate(1 - ((agMes.getDay() + 6) % 7));
  let celdas = "";
  for (let i = 0; i < 42; i++) {
    const d = new Date(ini); d.setDate(ini.getDate() + i);
    if (i >= 35 && d.getMonth() !== agMes.getMonth()) break;
    const iso = ISO(d), lista = porDia[iso] || [], fuera = d.getMonth() !== agMes.getMonth();
    const cls = ["dia", fuera ? "fuera" : "", dias(d) < 0 ? "pasado" : "", dias(d) === 0 ? "hoy" : "", iso === agDia ? "elegido" : "", lista.length ? "con" : ""].filter(Boolean).join(" ");
    const top = lista[0]?.p;
    celdas += lista.length && !fuera
      ? `<button class="${cls}" data-agdia="${iso}" aria-label="${d.getDate()}: ${lista.length} estreno${lista.length > 1 ? "s" : ""}">${top.poster ? `<img src="${esc(top.poster)}" alt="" loading="lazy" decoding="async">` : ""}<b>${d.getDate()}</b>${lista.length > 1 ? `<i>+${lista.length - 1}</i>` : ""}</button>`
      : `<span class="${cls}"><b>${fuera ? "" : d.getDate()}</b></span>`;
  }
  const sel = porDia[agDia] || [], dSel = fecha(agDia);
  const tarjetas = sel.map(({ p, que }) => `<button class="tarjeta" data-k="${esc(p.k)}"><div class="mini">${imagenPoster(p)}</div>
    <div class="info"><div class="t">${esc(p.titulo)}</div><p class="dir">${esc([dirs(p), p.anio].filter(Boolean).join(", "))}</p>
    <div class="m">${chipEstado(p)}${p.fa?.nota ? `<span class="nota-fa"><small>FA</small> ${num(p.fa.nota)}</span>` : ""}</div></div></button>`).join("");
  const fd = dSel.toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });
  const n = todos.filter(x => dias(x.d) >= 0).length;
  $("#vista").innerHTML = `
    <div class="segmento" role="tablist">
      <button role="tab" data-agmodo="cine" aria-selected="${agModo === "cine"}">En cines</button>
      <button role="tab" data-agmodo="casa" aria-selected="${agModo === "casa"}">En casa</button></div>
    ${todos.length ? `<div class="calendario">
      <div class="cal-cab"><button data-agmes="-1" ${hayAntes ? "" : "disabled"} aria-label="Mes anterior"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>
        <h3>${MESES[agMes.getMonth()][0].toUpperCase() + MESES[agMes.getMonth()].slice(1)} <span>${agMes.getFullYear()}</span></h3>
        <button data-agmes="1" ${hayDespues ? "" : "disabled"} aria-label="Mes siguiente"><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button></div>
      <div class="semana"><span>L</span><span>M</span><span>X</span><span>J</span><span>V</span><span>S</span><span>D</span></div>
      <div class="rejilla">${celdas}</div>
      <p class="cal-pie">${n} estreno${n === 1 ? "" : "s"} por delante ${agModo === "cine" ? "en cines" : "para ver en casa"}</p></div>
    <section class="bloque dia-elegido"><h3>${esc(fd[0].toUpperCase() + fd.slice(1))}</h3>
      <p class="sub">${sel.length ? `${sel.length === 1 ? "Sale" : "Salen"} ${sel[0].que} ${esc(falta(dSel))}` : "Ese día no sale nada"}</p>
      <div class="tarjetas">${tarjetas}</div></section>`
    : `<p class="vacio">No hay fechas a la vista ${agModo === "cine" ? "en cines" : "para ver en casa"} todavía.</p>`}` + pie();
}

/* Todas (5-dic-2026): rejilla de carteles por páginas, filtro por veredicto y por género, y un buscador que no
   repinta la página al escribir (iba lento con el teclado) y tiene X para borrar. */
const GENEROS = { drm: "Drama", trl: "Thriller", cmy: "Comedia", act: "Acción", hrr: "Terror", scf: "Ciencia ficción", crm: "Crimen",
  rma: "Romance", fnt: "Fantasía", ani: "Animación", doc: "Documental", hst: "Historia", war: "Bélica", msc: "Música", wsn: "Western", fml: "Familia" };
let busca = "", cuantas = 60;
const opciones = {
  sitios: ["Cine","Movistar Plus+","Prime Video","Stremio"],
  estados: ["Imprescindible","Probable","En observación","Pasa","Sin veredicto"]
};
function sinFiltros() { return { sitios: [], estados: [], generos: [], vistas: false, min: null, max: null, faMin: null, faMax: null, anioMin: null, anioMax: null }; }
let seleccion = sinFiltros();
function enIntervalo(valor, desde, hasta) {
  if (desde == null && hasta == null) return true;
  const n = Number(String(valor).replace(",", "."));
  return n > 0 && (desde == null || n >= desde) && (hasta == null || n <= hasta);
}
function resultados(f) {
  const q = norm(busca), locales = local.vistas;
  const catalogo = f.vistas || q ? PELIS.concat(YA_VISTAS) : PELIS;
  return catalogo.filter(p => {
    const vista = !!(locales[p.k] || p.vistaLB);
    if (f.vistas ? !vista : locales[p.k] && !p.vistaLB) return false;
    if (q && !p.busca.includes(q)) return false;
    if (!enIntervalo(p.fa?.nota, f.faMin, f.faMax) || !enIntervalo(p.anio, f.anioMin, f.anioMax)) return false;
    if (f.min != null || f.max != null) {
      if (!(p.duracion > 0) || (f.min != null && p.duracion < f.min) || (f.max != null && p.duracion > f.max)) return false;
    }
    return (!f.estados.length || f.estados.includes(p.v ? estadoDe(p) : "Sin veredicto")) &&
      (!f.generos.length || f.generos.some(g => (p.generos_jw || []).includes(g))) &&
      (!f.sitios.length || f.sitios.some(c => c === "Cine" ? donde(p)?.tipo === "cine" : c === "Stremio" ? enStremio(p) : p.mis_plataformas?.includes(c)));
  });
}
function filtrosActivos(f) {
  const filas = ["sitios","estados","generos"].flatMap(k => f[k].map(v => [k,v,k === "generos" ? GENEROS[v] : v]));
  if (f.vistas) filas.push(["vistas","","Ya vistas"]);
  if (f.min != null) filas.push(["min","","Desde " + f.min + " min"]);
  if (f.max != null) filas.push(["max","","Hasta " + f.max + " min"]);
  for (const [k, titulo] of [["faMin","FA desde"],["faMax","FA hasta"],["anioMin","Año desde"],["anioMax","Año hasta"]]) {
    if (f[k] != null) filas.push([k,"",titulo+" "+String(f[k]).replace(".",",")]);
  }
  return filas;
}
function vistaTodas() {
  const activos = filtrosActivos(seleccion);
  $("#vista").innerHTML = `<div class="barra-todas"><div class="buscador"><input id="busca" type="search" aria-label="Buscar película o director" placeholder="Película o director" value="${esc(busca)}" enterkeyhint="search"><button id="borrar" class="borrar" aria-label="Borrar búsqueda" ${busca ? "" : "hidden"}>×</button></div><button id="abrir-filtros" class="chip" aria-haspopup="dialog">Filtros${activos.length ? " · "+activos.length : ""}</button></div>
    <div class="aplicados">${activos.map(([k,v,t]) => `<button class="chip" data-quitar="${esc(k)}" data-valor="${esc(v)}" aria-label="Quitar ${esc(t)}">${esc(t)} ×</button>`).join("")}</div><div id="lista"></div><dialog id="panel" aria-labelledby="nombre-panel"></dialog>` + pie();
  const i=$("#busca"), x=$("#borrar");
  // Espera 180 ms a que deje de teclear antes de repintar (5-dic-2026, Pablo: se comía letras al escribir rápido).
  let espera=null;
  i.oninput=()=>{x.hidden=!i.value; clearTimeout(espera); espera=setTimeout(()=>{busca=i.value; cuantas=60; pintarLista();},180);};
  i.onkeydown=e=>{if(e.key==="Enter") i.blur();};
  x.onclick=()=>{i.value="";busca="";x.hidden=true;clearTimeout(espera);cuantas=60;pintarLista();i.focus();};
  $("#abrir-filtros").onclick=abrirFiltros;
  $(".aplicados").onclick=e=>{
    const b=e.target.closest("[data-quitar]"); if (!b) return;
    const k=b.dataset.quitar;
    if (Array.isArray(seleccion[k])) seleccion[k]=seleccion[k].filter(v=>v!==b.dataset.valor);
    else seleccion[k]=k==="vistas" ? false : null;
    cuantas=60;vistaTodas();
  };
  pintarLista();
}
function abrirFiltros() {
  let f=structuredClone(seleccion);
  const panel=$("#panel"), limite=Math.max(180,...PELIS.concat(YA_VISTAS).map(p=>Number(p.duracion)||0))+1;
  function opcionesGrupo(k,pares) {
    return pares.map(([v,t])=>`<button type="button" class="chip" data-grupo="${k}" data-opcion="${esc(v)}" aria-pressed="${f[k].includes(v)}">${esc(t)}</button>`).join("");
  }
  const anios = PELIS.concat(YA_VISTAS).map(p=>Number(p.anio)).filter(a=>Number.isInteger(a) && a>0);
  const intervalos = [
    {titulo:"Duración", unidad:"minutos", claves:["min","max"], inicio:0, fin:limite, paso:1},
    {titulo:"FilmAffinity", unidad:"nota", claves:["faMin","faMax"], inicio:1, fin:10, paso:0.1},
    {titulo:"Año de la película", unidad:"", claves:["anioMin","anioMax"], inicio:Math.min(AÑO,...anios), fin:Math.max(AÑO,...anios), paso:1}
  ];
  function controles(r) {
    const limites = 'min="'+r.inicio+'" max="'+r.fin+'" step="'+r.paso+'"';
    const campos = r.claves.map((k,i)=>`<label>${i?"Hasta":"Desde"}<input type="number" inputmode="${r.paso<1?"decimal":"numeric"}" ${limites} data-num="${k}" placeholder="Sin límite"></label>`);
    const barras = r.claves.map((k,i)=>`<input type="range" ${limites} data-rango="${k}" aria-label="${r.titulo}, ${i?"hasta":"desde"}">`);
    return `<fieldset><legend>${r.titulo} <small>${r.unidad}</small></legend><div class="minutos">${campos.join("")}</div><div class="rango">${barras.join("")}</div></fieldset>`;
  }
  panel.innerHTML=`<header><h2 id="nombre-panel">Filtros</h2><button aria-label="Cerrar filtros" id="cerrar-panel">×</button></header>
    <div class="interior-panel">${[["estados","Veredicto"],["sitios","Dónde verla"]].map(([k,t])=>`<fieldset><legend>${t}</legend><div class="opciones">${opcionesGrupo(k,opciones[k].map(v=>[v,v]))}</div></fieldset>`).join("")}
    ${intervalos.map(controles).join("")}
    <details><summary>Géneros</summary><div class="opciones">${opcionesGrupo("generos",Object.entries(GENEROS))}</div></details>
    <label class="solo-vistas"><input type="checkbox" id="solo-vistas"> Solo películas ya vistas</label></div>
    <footer><button id="limpiar">Limpiar filtros</button><button id="aplicar" class="boton principal"></button></footer>`;
  function actualizar() {
    for(const r of intervalos) for(const k of r.claves) {
      const n=panel.querySelector('[data-num="'+k+'"]');
      if(document.activeElement!==n) n.value=f[k]??"";
      panel.querySelector('[data-rango="'+k+'"]').value=f[k]??(k===r.claves[0]?r.inicio:r.fin);
    }
    const mal=intervalos.find(({claves:[a,b]})=>f[a]!=null && f[b]!=null && f[a]>f[b]) || panel.querySelector("input[type=number]:invalid");
    const total=mal?0:resultados(f).length;
    $("#aplicar").disabled=mal;
    $("#aplicar").textContent=mal?"Revisa el intervalo":"Ver "+total.toLocaleString("es-ES")+(total===1?" película":" películas");
  }
  $("#solo-vistas").checked=f.vistas;
  panel.oninput=e=>{
    const el=e.target,k=el.dataset.num||el.dataset.rango;
    if(k){
      const r=intervalos.find(r=>r.claves.includes(k));
      const [a,b]=r.claves;
      let v=el.value===""?null:el.valueAsNumber;
      if(el.type==="range") v=k===a?(v===r.inicio?null:Math.min(v,f[b]??r.fin)):(v===r.fin?null:Math.max(v,f[a]??r.inicio));
      f[k]=v;
    }else if(el.id==="solo-vistas") f.vistas=el.checked;
    actualizar();
  };
  panel.onclick=e=>{
    const b=e.target.closest("button");
    if(!b){if(e.target===panel)panel.close();return;}
    if(b.id==="cerrar-panel")return panel.close();
    if(b.id==="aplicar"){seleccion=f;cuantas=60;panel.close();vistaTodas();return;}
    if(b.id==="limpiar"){f=sinFiltros();panel.querySelectorAll("[data-grupo]").forEach(x=>x.setAttribute("aria-pressed","false"));$("#solo-vistas").checked=false;}
    if(b.dataset.grupo){const k=b.dataset.grupo,v=b.dataset.opcion;f[k]=f[k].includes(v)?f[k].filter(x=>x!==v):[...f[k],v];b.setAttribute("aria-pressed",String(f[k].includes(v)));}
    actualizar();
  };
  actualizar();panel.showModal();
}

function pintarLista() {
  const q=norm(busca), lista=resultados(seleccion).sort(orden);
  const meta = p => p.vistaLB ? "Ya vista" + (p.vistaLB.nota ? ` (${String(p.vistaLB.nota).replace(".", ",")}★)` : "")
    : [p.anio, p.fa?.nota ? "FA " + num(p.fa.nota) : ""].filter(Boolean).join(", ");
  const celda = p => `<button class="cartel" data-k="${esc(p.k)}"><div class="poster">${imagenPoster(p)}${PESO[estadoDe(p)] >= 8 ? chipEstado(p) : ""}</div>
    <div class="t">${esc(p.titulo)}</div><div class="m">${esc(meta(p))}</div></button>`;
  $("#lista").innerHTML = lista.length
    ? `<p class="cuenta">${lista.length === 1 ? "1 película" : lista.length.toLocaleString("es-ES") + " películas"}</p>
       <div class="rejilla-carteles">${lista.slice(0, cuantas).map(celda).join("")}</div>
       ${lista.length > cuantas ? `<button class="boton mas" data-mas="1">Ver ${Math.min(60, lista.length - cuantas)} más</button>` : ""}`
    : `<p class="vacio">${q ? `Nada con «${esc(busca)}».` : "Nada con ese filtro."}</p>`;
}

function pie() {
  const a = DATOS.ver?.actualizado, s = DATOS.seg?.actualizado;
  // SensaCine: cuántos vídeos lleva y la fecha del más reciente (así se ve si está al día)
  const vs = Object.values(DATOS.sc?.videos || {});
  const ult = vs.map(v => v.fecha).filter(Boolean).sort().pop();
  const ultTxt = ult ? `, el último del ${fecha(ult).toLocaleDateString("es-ES", { day: "numeric", month: "short" }).replace(".", "")}` : "";
  const scTxt = vs.length ? `<br>SensaCine: ${vs.length} vídeos analizados${esc(ultTxt)}` : "";
  return `<p class="pie-datos">Veredictos: ${esc(a || "aún ninguno")} · Cines y plataformas: ${esc(s || "—")}${scTxt}</p>`;
}

/* Fuentes: por qué está la película en la lista. SensaCine es una más (5-dic-2026, petición de Pablo). */
function fuentesDe(p) {
  const o = p.origen || [], out = [];
  if (o.includes("sensacine") || p.sc) out.push({ tipo: "sensacine", texto: "SensaCine" + (p.sc?.papel === "principal" ? "" : " (de pasada)") });
  if (o.includes("watchlist")) out.push({ tipo: "tuya", texto: "Tu watchlist de Letterboxd" });
  if (p.oscars) out.push({ tipo: "premios", texto: `Oscars 2027: n.º ${p.oscars} de tu ranking` });
  (p.fuentes || []).forEach(f => out.push(f));
  return out;
}

/* ---------- Ficha ---------- */
function abrirFicha(k) {
  const p = PELIS.find(x => x.k === k) || YA_VISTAS.find(x => x.k === k); if (!p) return;
  const v = p.v || {}, c = v.consenso || {}, e = v.encaje || {}, f = p.fechas_es || {};
  const d = donde(p);
  const lbMedia = c.letterboxd ?? p.lb?.media_lb;
  const sc = v.sensacine || (p.sc ? { linea: p.sc.opinion, contexto: p.sc.contexto, video: p.sc.video } : null);
  const enl = [];
  if (p.jw) enl.push(`<a class="chip" href="${esc(p.jw)}" target="_blank" rel="noopener">JustWatch</a>`);
  enl.push(`<a class="chip" href="${p.fa?.url ? esc(p.fa.url) : "https://www.filmaffinity.com/es/search.php?stext=" + encodeURIComponent(p.titulo_es)}" target="_blank" rel="noopener">FilmAffinity</a>`);
  enl.push(`<a class="chip" href="${p.slug ? "https://letterboxd.com/film/" + esc(p.slug) + "/" : "https://letterboxd.com/search/" + encodeURIComponent(p.titulo) + "/"}" target="_blank" rel="noopener">Letterboxd</a>`);
  if (sc?.video) enl.push(`<a class="chip" href="https://www.youtube.com/watch?v=${esc(sc.video)}" target="_blank" rel="noopener">Vídeo de SensaCine</a>`);
  const casas = [];
  if (d?.tipo === "cine") casas.push(`<span class="chip donde-cine">En cines${p.cines?.length ? ": " + esc(p.cines.filter(x => x !== "Entradas").slice(0, 3).join(", ")) : ""}</span>`);
  (p.mis_plataformas || []).forEach(x => casas.push(platUrl(p, x) ? `<a class="chip donde-casa" href="${esc(platUrl(p, x))}" target="_blank" rel="noopener">En ${esc(x)}</a>` : `<span class="chip donde-casa">En ${esc(x)}</span>`));
  if (enStremio(p)) casas.push(p.imdb ? `<a class="chip donde-stremio" href="${stremioUrl(p)}" target="_blank" rel="noopener">Buscar en Stremio</a>` : `<span class="chip donde-stremio">Ya en digital</span>`);
  if (!casas.length) casas.push(`<span class="chip">Sin disponibilidad confirmada</span>`);
  const filasF = [["Preestreno", f.preestreno], ["En salas seleccionadas", f.cines_limitado], ["En cines", f.cines], ["Digital", f.digital], ["Blu-ray", f.fisico]]
    .filter(x => x[1]).map(([t, x]) => `<div><span>${t}</span><span>${esc(fmt(fecha(x), { day: "numeric", month: "long", year: "numeric" }))}</span></div>`).join("");
  const ya = !!local.vistas[p.k];
  // Botón principal (el único con color): ir a verla donde se pueda hoy
  const flecha = `<svg viewBox="0 0 24 24"><path d="M7 4.5v15l12-7.5z"/></svg>`;
  let principal = "";
  // En casa, el botón lleva el color y el logo de la plataforma y abre la película allí mismo (enlace de JustWatch)
  const botonPlat = (n, url) => `<a class="boton principal plat" style="--plat:${PLAT[n].color}" href="${esc(url)}" target="_blank" rel="noopener">${PLAT[n].marca ? "Ver en " + logo(n) : logo(n) + (n === "Stremio" ? "Buscar en " : "Ver en ") + esc(n)}</a>`;
  if ((!d || d.tipo === "stremio") && p.imdb) principal = botonPlat("Stremio", stremioUrl(p));
  else if (d?.tipo === "casa" && platUrl(p, p.mis_plataformas[0])) principal = botonPlat(p.mis_plataformas[0], platUrl(p, p.mis_plataformas[0]));
  else if (d?.tipo === "cine") principal = `<a class="boton principal" href="https://www.google.com/search?q=${encodeURIComponent((p.titulo_es || p.titulo) + " cartelera horarios")}" target="_blank" rel="noopener">${flecha}Buscar sesiones</a>`;
  $("#ficha").innerHTML = `
    <div class="tirador"><i></i></div>
    <div class="portada">${p.fondo || p.poster ? `<img src="${esc(p.fondo || p.poster)}" alt="">` : ""}
      <button class="cerrar" aria-label="Cerrar"><svg viewBox="0 0 16 16"><path d="M3 3l10 10M13 3L3 13"/></svg></button></div>
    <div class="cab"><h2>${esc(p.titulo)}</h2>${dirs(p) ? `<p class="orig">${esc(dirs(p))}</p>` : ""}
      ${p.titulo_es && norm(p.titulo_es) !== norm(p.titulo) ? `<p class="es">En España: ${esc(p.titulo_es)}</p>` : ""}
      <div class="datos">${chipEstado(p)}${[p.anio, p.duracion ? p.duracion + " min" : ""].filter(Boolean).map(x => `<span class="dato">${esc(x)}</span>`).join("")}${p.fa?.nota ? `<span class="dato"><small>FA</small> ${num(p.fa.nota)}</span>` : ""}</div></div>
    <div class="acciones">${principal}
      ${p.vistaLB ? `<span class="chip">Ya la has visto · Tu nota en Letterboxd: ${num(p.vistaLB.nota)} ★</span>` : `<button class="boton vista-btn ${ya ? "hecha" : ""}" data-vista-k="${esc(p.k)}">${ya ? "Vista ✓ (tócala para deshacer)" : "Ya la he visto"}</button>`}</div>
    ${!p.vistaLB || p.v ? `<div class="veredicto"><h3 class="bloque-v">Veredicto</h3>
      <p>${esc(v.resumen || "Todavía sin veredicto: la rutina de cada mañana lo escribirá pronto.")}</p>
      ${v.estado_antes && v.estado_antes !== v.estado ? `<p class="antes">Antes: ${esc(v.estado_antes)}</p>` : ""}
      ${v.fecha ? `<p class="antes">Revisado el ${esc(fmt(fecha(v.fecha), { day: "numeric", month: "long" }))}</p>` : ""}</div>` : ""}
    <section><h3>Dónde verla</h3><div class="donde">${casas.join("")}</div></section>
    ${fuentesDe(p).length ? `<section><h3>Por qué está en la lista</h3><div class="etiquetas">${fuentesDe(p).map(f => f.url ? `<a class="chip" href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.texto)}</a>` : `<span class="chip">${esc(f.texto)}</span>`).join("")}</div></section>` : ""}
    <section><h3>Qué dicen</h3><div class="etiquetas notas">
      ${[["FilmAffinity", p.fa?.nota, 1, p.fa?.votos], ["IMDb", p.imdb_nota, 1, p.imdb_votos], ["Letterboxd", lbMedia, 2, null]].filter(x => x[1] != null)
        .map(([n, x, dec, vot]) => `<span class="chip"><b>${num(x, dec)}</b> ${n}${vot ? ` <small>${Number(vot).toLocaleString("es-ES")} votos</small>` : ""}</span>`).join("") || `<span class="chip">Aún sin notas</span>`}</div>
      ${c.critica ? `<p class="critica">${esc(c.critica)}</p>` : ""}
      ${sc ? `<p class="critica"><b>SensaCine:</b> ${esc(String(sc.linea || "").replace(/[.\s]+$/, ""))}.${sc.contexto ? ` <span class="tenue">${esc(String(sc.contexto).replace(/[.s]+$/, ""))}.</span>` : ""}</p>` : ""}</section>
    ${e.texto ? `<section class="encaje"><h3>Por qué a ti</h3><p>${esc(e.texto)}</p><ul>
      ${(e.a_favor || []).map(x => `<li class="si">${esc(x)}</li>`).join("")}${(e.en_contra || []).map(x => `<li class="no">${esc(x)}</li>`).join("")}</ul></section>` : ""}
    ${filasF || p.revision_salas_es || reciente(p) ? `<section><h3>Fechas en España</h3><div class="fechas">${filasF || (p.revision_salas_es ? "" : p.serie_verificada_es ? "Serie de televisión." : p.cines?.length ? "En cartelera. Fecha de estreno en salas pendiente de confirmar." : "Sin fecha de salas confirmada en las fuentes consultadas.")}</div>${p.revision_salas_es && (!f.cines || f.cines === p.revision_salas_es.fecha_salas) ? `<p>${esc(p.revision_salas_es.detalle)} <a href="${esc(p.revision_salas_es.fuente)}" target="_blank" rel="noopener">Ver fuente</a></p>` : ""}</section>` : ""}
    ${p.sinopsis ? `<section><h3>De qué va</h3><p class="sinopsis">${esc(p.sinopsis)}</p></section>` : ""}
    <section><h3>Enlaces</h3><div class="enlaces">${enl.join("")}</div></section>
`;
  const fi = $("#ficha"), ve = $("#velo");
  fi.hidden = ve.hidden = false; fi.scrollTop = 0;
  requestAnimationFrame(() => requestAnimationFrame(() => { fi.classList.add("abierta"); ve.classList.add("abierto"); }));
  history.pushState({ ficha: k }, "");
  $(".cerrar", fi).focus({ preventScroll: true });
}
function cerrarFicha(desdeHistoria) {
  const fi = $("#ficha"), ve = $("#velo");
  if (fi.hidden) return;
  fi.classList.remove("abierta"); ve.classList.remove("abierto"); fi.style.transform = "";
  setTimeout(() => { fi.hidden = ve.hidden = true; }, 380);
  if (!desdeHistoria && history.state?.ficha) history.back();
}

/* Arrastrar la ficha hacia abajo para cerrarla (desde la portada, o desde arriba del todo) */
(function arrastre() {
  const fi = $("#ficha"); let y0 = null, dy = 0;
  fi.addEventListener("touchstart", ev => { if (fi.scrollTop <= 0) { y0 = ev.touches[0].clientY; dy = 0; } }, { passive: true });
  fi.addEventListener("touchmove", ev => {
    if (y0 == null) return; dy = ev.touches[0].clientY - y0;
    if (dy > 0 && fi.scrollTop <= 0) { fi.classList.add("arrastrando"); fi.style.transform = `translateY(${dy}px)`; }
  }, { passive: true });
  fi.addEventListener("touchend", () => {
    fi.classList.remove("arrastrando");
    if (dy > 110) cerrarFicha(); else fi.style.transform = "";
    y0 = null; dy = 0;
  });
})();

/* ---------- Navegación ---------- */
let VISTA = "hoy";
const TITULOS = { hoy: "Hoy", agenda: "Lo que viene", todo: "Todas" };
function pintar() {
  $("#titulo-vista").textContent = TITULOS[VISTA];
  ({ hoy: vistaHoy, agenda: vistaAgenda, todo: vistaTodas })[VISTA]();
}
document.addEventListener("click", ev => {
  const t = ev.target.closest("[data-k], [data-vista], [data-mas], [data-agdia], [data-agmes], [data-agmodo], [data-vista-k], .cerrar, #velo");
  if (!t) return;
  if (t.matches(".cerrar, #velo")) return cerrarFicha();
  if (t.dataset.vistaK) {
    const k = t.dataset.vistaK, si = !local.vistas[k]; local.marcar(k, si);
    t.classList.toggle("hecha", si); t.textContent = si ? "Vista ✓ (tócala para deshacer)" : "Ya la he visto";
    return pintar();
  }
  if (t.dataset.k) return abrirFicha(t.dataset.k);
  if (t.dataset.mas) { cuantas += 60; const y = scrollY; pintarLista(); return scrollTo(0, y); }
  if (t.dataset.agdia) { agDia = t.dataset.agdia; const y = scrollY; vistaAgenda(); scrollTo(0, y); return $(".dia-elegido")?.scrollIntoView({ behavior: "smooth", block: "start" }); }
  if (t.dataset.agmes) { agMes = new Date(agMes.getFullYear(), agMes.getMonth() + Number(t.dataset.agmes), 1);
    const m = estrenosAgenda(agModo).find(x => x.d.getFullYear() === agMes.getFullYear() && x.d.getMonth() === agMes.getMonth() && dias(x.d) >= 0)
      || estrenosAgenda(agModo).find(x => x.d.getFullYear() === agMes.getFullYear() && x.d.getMonth() === agMes.getMonth());
    if (m) agDia = ISO(m.d); const y = scrollY; vistaAgenda(); return scrollTo(0, y); }
  if (t.dataset.agmodo) { agModo = t.dataset.agmodo; agDia = null; return vistaAgenda(); }
  if (t.dataset.vista) {
    VISTA = t.dataset.vista;
    document.querySelectorAll(".pestana").forEach(b => { const on = b === t; b.classList.toggle("activa", on); on ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"); });
    pintar(); window.scrollTo(0, 0);
  }
});
window.addEventListener("popstate", () => cerrarFicha(true));
document.addEventListener("keydown", ev => { if (ev.key === "Escape") cerrarFicha(); });

/* ---------- Al volver de segundo plano (5-dic-2026) ----------
   El iPhone deja la app congelada con los datos de cuando se abrió. Si vuelve tras 15 min o en otro día,
   se recarga sola (datos y fecha al día), salvo que haya una ficha abierta. */
let OCULTA = null;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { OCULTA = Date.now(); return; }
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const otroDia = hoy.getTime() !== HOY.getTime(), mucho = OCULTA && Date.now() - OCULTA > 15 * 6e4;
  if ((otroDia || mucho) && $("#ficha").hidden) { history.replaceState(null, ""); location.reload(); }
});

/* ---------- Portadas que no cargan (5-dic-2026) ----------
   Si un cartel falla, se borra de la caché (pudo guardarse un error) y se pide otra vez; si vuelve a fallar,
   se oculta para que no salga el icono de imagen rota. */
document.addEventListener("error", async ev => {
  const img = ev.target;
  if (!(img instanceof HTMLImageElement)) return;
  if (img.dataset.reintento) { img.style.visibility = "hidden"; return; }
  img.dataset.reintento = "1";
  const src = img.src;
  try { const c = await caches.open("cine-img"); await c.delete(src); } catch {}
  img.src = src + (src.includes("?") ? "&" : "?") + "r=" + Date.now();
}, true);

/* Sin zoom (5-dic-2026, Pablo: la app tiene que estar fija). iOS ignora user-scalable=no en Safari: se corta el gesto. */
["gesturestart", "gesturechange"].forEach(e => document.addEventListener(e, ev => ev.preventDefault(), { passive: false }));

/* ---------- Arranque ---------- */
(async function () {
  const f = HOY.toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });
  $("#fecha").textContent = f[0].toUpperCase() + f.slice(1);
  const [seg, ver, lb, sc, fa, tit] = await Promise.all(["seguimiento", "veredictos", "letterboxd", "sensacine", "filmaffinity", "titulos"].map(cargar));
  if (!seg) { $("#vista").innerHTML = `<p class="vacio">No se han podido leer los datos. Comprueba la conexión y vuelve a abrir la app.</p>`; return; }
  DATOS = { seg, ver, lb, sc, fa, tit };
  PELIS = construir(seg, ver, lb, sc, fa, tit);
  const u = localStorage.getItem("cine:ultima"); ULTIMA = u ? fecha(u) : null;
  if (!ULTIMA || dias(ULTIMA) < 0) localStorage.setItem("cine:ultima", ISO(HOY));
  // Enlaces directos: ?vista=agenda|todo y ?ficha=<clave>
  const q = new URLSearchParams(location.search);
  const qv = q.get("vista"); if (TITULOS[qv]) { const b = $(`[data-vista="${qv}"]`); b && b.click(); } else pintar();
  if (q.get("ficha")) abrirFicha(q.get("ficha"));
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
})();
