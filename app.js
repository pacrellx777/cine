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
  const vistasLB = new Set(), notaLB = {};
  const fich = {};
  (lb?.fichas || []).forEach(f => fich[f.slug] = f);
  (lb?.vistas || []).forEach(v => {
    const f = fich[v.slug] || {};
    const c = norm(f.titulo || v.nombre.replace(/\s*\(\d{4}\)$/, "")) + "|" + (f.anio || "");
    vistasLB.add(c); notaLB[c] = v.nota;
  });
  const claveVista = (t, a) => [0, -1, 1].map(d => norm(t) + "|" + (a ? a + d : "")).concat(norm(t) + "|").find(c => vistasLB.has(c));
  const yaVista = (t, a) => !!claveVista(t, a);
  YA_VISTAS = [];
  const scPor = {};
  Object.entries(sc?.videos || {}).forEach(([id, v]) => (v.peliculas || []).forEach(p => {
    [p.titulo_original, p.titulo_es].forEach(t => t && (scPor[norm(t)] ??= []).push({ ...p, video: id, habla: v.habla }));
  }));
  const V = ver?.peliculas || {};
  const out = [];
  for (const [k, p] of Object.entries(seg?.peliculas || {})) {
    const cv = claveVista(p.titulo, p.anio) || (p.jw_titulo && claveVista(p.jw_titulo, p.anio));
    const slug = k.startsWith("lb:") ? k.slice(3) : null;
    const f = slug ? fich[slug] || {} : {};
    const ops = scPor[norm(p.titulo)] || scPor[norm(p.jw_titulo)] || [];
    (cv ? YA_VISTAS : out).push({ vistaLB: cv ? { nota: notaLB[cv] } : null, k, ...p, titulo_es: p.jw_titulo || p.titulo, slug, lb: f, v: V[k] || null,
      sc: ops.find(o => o.papel === "principal") || ops[0] || null });
  }
  for (const [k, v] of Object.entries(V)) if (k.startsWith("x:")) {
    if (yaVista(v.titulo, v.anio)) continue;
    out.push({ k, titulo: v.titulo, titulo_es: v.titulo_es || v.titulo, anio: v.anio, directores: v.directores || [],
      cines: [], mis_plataformas: [], digital: [], fechas_es: v.fecha_cines_es ? { cines: v.fecha_cines_es } : {}, v, lb: {}, sc: null });
  }
  // Nota de FilmAffinity: la leída directamente de FilmAffinity (datos/filmaffinity.json, desde el PC) manda;
  // si no hay, la que encontró la rutina de veredictos.
  const FA = fa?.peliculas || {};
  for (const p of out.concat(YA_VISTAS)) {
    const d = FA[p.k], c = p.v?.consenso || {};
    p.fa = d?.nota ? { nota: d.nota, votos: d.votos, url: d.url }
      : c.filmaffinity ? { nota: c.filmaffinity, votos: c.fa_votos } : null;
  }
  // Título que se enseña (5-dic-2026, Pablo): el de la Wikipedia en inglés (el de consenso: «No Other Choice»,
  // «La Haine»), salvo las españolas, que van con su título español. datos/titulos.json, por código de IMDb.
  const T = tit || {};
  for (const p of out.concat(YA_VISTAS)) {
    const t = T[p.imdb];
    if (!t) continue;
    const nuevo = t.es_pais ? p.titulo_es : t.en;
    if (nuevo && nuevo !== p.titulo) { p.titulo_orig = p.titulo; p.titulo = nuevo; }
  }
  return out;
}

const estadoDe = p => p.v?.estado || null;
const claseEstado = e => e ? "e-" + ESTADOS[e] : "e-sin";
const reciente = p => (p.anio || 0) >= AÑO - 1;
function fechaCines(p) { const f = p.fechas_es || {}; return fecha(f.cines || f.cines_limitado || f.preestreno); }

/* Dónde se puede ver HOY: cines (si es estreno), sus plataformas o Stremio (ya hay copia digital) */
function donde(p) {
  const fc = fechaCines(p);
  // Solo estrenos de verdad (5-dic-2026, Pablo): estrenada en España hace 5 meses o menos (incluye las que tardan en irse
  // de algún cine). Más antiguas = reestrenos o sesiones sueltas: fuera. Sin fecha española, solo si es del año en curso.
  const enCines = p.cines?.length && (fc ? dias(fc) > -150 && dias(fc) <= 0 : (p.anio || 0) >= AÑO);
  if (enCines) return { tipo: "cine", txt: "En cines", clase: "donde-cine" };
  if (p.mis_plataformas?.length) return { tipo: "casa", txt: "En " + p.mis_plataformas[0], clase: "donde-casa" };
  if (p.digital?.length) return { tipo: "stremio", txt: "En Stremio", clase: "donde-stremio" };
  return null;
}

/* Generador pseudoaleatorio con la fecha como semilla: la selección cambia cada día y no al recargar */
function semilla(str) { let h = 2166136261; for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return () => ((h = Math.imul(h ^ h >>> 15, 2246822507), h = Math.imul(h ^ h >>> 13, 3266489909), (h ^= h >>> 16) >>> 0) / 4294967296); }

function sesionDeHoy() {
  const rnd = semilla(ISO(HOY));
  const vistas = local.vistas;
  const nota = p => p.fa?.nota || 6;
  const pool = PELIS.filter(p => !vistas[p.k] && donde(p) && PESO[estadoDe(p)] >= 8)
    .map(p => ({ p, s: PESO[estadoDe(p)] + (reciente(p) ? 25 : 0) + nota(p) * 1.5 + rnd() * 14 }))
    .sort((a, b) => b.s - a.s);
  const elegidas = [], porTipo = {};
  const tomar = filtro => { for (const { p } of pool) {
    if (elegidas.length >= 4) break;
    const t = donde(p).tipo;
    if (elegidas.includes(p) || !filtro(p) || (porTipo[t] || 0) >= 2) continue;
    elegidas.push(p); porTipo[t] = (porTipo[t] || 0) + 1;
  } };
  tomar(p => reciente(p) && estadoDe(p) !== "En observación"); // estrenos primero
  tomar(p => reciente(p));                                       // estrenos en observación
  tomar(() => true);                                             // lo antiguo, solo de relleno
  return elegidas;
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
  const fondo = p.fondo || p.poster;
  const porque = p.v?.resumen || p.sc?.opinion || p.sinopsis || "";
  return `<button class="pase" data-k="${esc(p.k)}" aria-label="${esc(p.titulo)}">
    ${fondo ? `<img class="luz" src="${esc(fondo)}" alt="" decoding="async">` : `<div class="luz sin-poster"></div>`}
    <span class="orden">${i + 1} de ${n}</span>
    <div class="cuerpo">
      <h2>${esc(p.titulo)}</h2>
      <p class="meta">${[dirs(p), p.anio, p.duracion ? p.duracion + " min" : ""].filter(Boolean).map(esc).join(", ")}</p>
      <p class="porque">${esc(porque)}</p>
      <div class="pie"><span class="chip ${d.clase}">${esc(d.txt)}</span>${chipEstado(p)}${chipFA(p)}</div>
    </div></button>`;
}
// La etiqueta del veredicto va sobre el póster (solo las que importan); debajo, título y año con la nota de FilmAffinity
const cartel = p => `<button class="cartel" data-k="${esc(p.k)}"><div class="poster">${imagenPoster(p)}${PESO[estadoDe(p)] >= 8 ? chipEstado(p) : ""}</div>
  <div class="t">${esc(p.titulo)}</div><div class="m">${[p.anio, p.fa?.nota ? "FA " + num(p.fa.nota) : ""].filter(Boolean).map(esc).join(", ")}</div></button>`;
function fila(titulo, sub, lista) {
  if (!lista.length) return "";
  return `<section class="bloque"><h3>${esc(titulo)}</h3>${sub ? `<p class="sub">${esc(sub)}</p>` : ""}
    <div class="fila">${lista.map(cartel).join("")}</div></section>`;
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
  const libres = PELIS.filter(p => !vistas[p.k] && !ses.includes(p));
  const buena = p => PESO[estadoDe(p)] >= 20;
  const alCine = libres.filter(p => donde(p)?.tipo === "cine" && buena(p)).sort(orden);
  const enCasa = libres.filter(p => ["casa", "stremio"].includes(donde(p)?.tipo) && buena(p) && reciente(p)).sort(orden);
  const clasicos = libres.filter(p => ["casa", "stremio"].includes(donde(p)?.tipo) && buena(p) && !reciente(p)).sort(orden);
  const obs = libres.filter(p => estadoDe(p) === "En observación").sort((a, b) => (b.anio || 0) - (a.anio || 0));
  let h = "";
  if (ses.length) {
    h += `<div class="sesion encendido" id="sesion">${ses.map((p, i) => pase(p, i, ses.length)).join("")}</div>
      <div class="puntos" id="puntos">${ses.map((_, i) => `<i class="${i ? "" : "on"}"></i>`).join("")}</div>`;
  } else {
    h += `<p class="vacio">Todavía no hay veredictos. La rutina los escribe cada mañana a las 8:00; mañana tendrás aquí tus películas del día.</p>`;
  }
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
  (DATOS.seg?.cambios || []).filter(c => fecha(c.fecha) > ULTIMA).slice(-6).forEach(c => {
    const p = PELIS.find(x => x.k === c.pelicula); if (!p) return;
    const que = { cines: "ya está en cines", mis_plataformas: "ya está en " + c.nuevo[0], digital: "ya salió en digital" }[c.campo];
    items.push(`<li><button data-k="${esc(p.k)}"><b>${esc(p.titulo)}</b> ${esc(que)}</button></li>`);
  });
  PELIS.filter(p => p.v && fecha(p.v.fecha) > ULTIMA && p.v.estado_antes && p.v.estado_antes !== p.v.estado).slice(0, 6).forEach(p =>
    items.push(`<li><button data-k="${esc(p.k)}"><b>${esc(p.titulo)}</b> pasa de ${esc(p.v.estado_antes)} a ${esc(p.v.estado)}</button></li>`));
  return items.length ? `<div class="novedades"><h3>Desde tu última visita</h3><ul>${items.join("")}</ul></div>` : "";
}

function vistaAgenda() {
  const vistas = local.vistas;
  const prox = PELIS.filter(p => !vistas[p.k] && fechaCines(p) && dias(fechaCines(p)) >= 0 && estadoDe(p) !== "Pasa")
    .sort((a, b) => fechaCines(a) - fechaCines(b));
  const digital = PELIS.filter(p => { const d = fecha(p.fechas_es?.digital || p.fechas_es?.fisico); return !vistas[p.k] && d && dias(d) >= 0; })
    .sort((a, b) => fecha(a.fechas_es.digital || a.fechas_es.fisico) - fecha(b.fechas_es.digital || b.fechas_es.fisico));
  let h = "", mes = "";
  if (!prox.length && !digital.length) h = `<p class="vacio">No hay fechas de estreno a la vista todavía.</p>`;
  for (const p of prox) {
    const d = fechaCines(p), m = fmt(d, { month: "long", year: "numeric" });
    if (m !== mes) { h += `<h3 class="mes">${esc(m[0].toUpperCase() + m.slice(1))}</h3>`; mes = m; }
    h += filaEstreno(p, d, fmt(d, { weekday: "long", day: "numeric" }) + " en cines");
  }
  if (digital.length) {
    h += `<h3 class="mes">Para ver en casa</h3>`;
    digital.forEach(p => { const d = fecha(p.fechas_es.digital || p.fechas_es.fisico);
      h += filaEstreno(p, d, (p.fechas_es.digital ? "digital" : "Blu-ray") + " el " + fmt(d)); });
  }
  $("#vista").innerHTML = h + pie();
}

let filtro = "todas", busca = "";
function vistaTodas() {
  const vistas = local.vistas;
  const F = { todas: () => true, Imprescindible: p => estadoDe(p) === "Imprescindible", Probable: p => estadoDe(p) === "Probable",
    "En observación": p => estadoDe(p) === "En observación", Pasa: p => estadoDe(p) === "Pasa", sin: p => !p.v, vistas: p => vistas[p.k] };
  const n = k => PELIS.filter(F[k]).length;
  const lista = PELIS.filter(p => (filtro === "vistas" || !vistas[p.k]) && F[filtro](p) &&
      (!busca || norm(p.titulo + " " + (p.titulo_orig || "") + " " + p.titulo_es + " " + (p.directores || []).join(" ")).includes(norm(busca)))).sort(orden);
  // Al buscar, también salen las que ya vio en Letterboxd (al final, marcadas)
  if (busca) YA_VISTAS.filter(p => norm(p.titulo + " " + (p.titulo_orig || "") + " " + p.titulo_es + " " + (p.directores || []).join(" ")).includes(norm(busca)))
    .forEach(p => lista.push(p));
  const chip = (k, t) => `<button class="chip" data-filtro="${esc(k)}" aria-pressed="${filtro === k}">${esc(t)} ${n(k)}</button>`;
  $("#vista").innerHTML = `<div class="buscador"><input id="busca" type="search" placeholder="Busca una película o un director" value="${esc(busca)}" enterkeyhint="search" autocomplete="off"></div>
    <div class="filtros">${chip("todas", "Todas")}${chip("Imprescindible", "Imprescindibles")}${chip("Probable", "Probables")}${chip("En observación", "En observación")}${chip("Pasa", "Pasa")}${chip("sin", "Sin veredicto")}${chip("vistas", "Vistas aquí")}</div>
    <div class="lista">${lista.slice(0, 150).map(p => filaEstreno(p, null, [p.vistaLB ? "Ya vista" + (p.vistaLB.nota ? ` (${String(p.vistaLB.nota).replace(".", ",")}★)` : "") : null, dirs(p), p.anio].filter(Boolean).join(", "))).join("") || `<p class="vacio">Nada con ese filtro.</p>`}</div>` + pie();
  const i = $("#busca");
  i.addEventListener("input", () => { busca = i.value; const pos = i.selectionStart; vistaTodas(); const j = $("#busca"); j.focus(); j.setSelectionRange(pos, pos); });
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
  (p.mis_plataformas || []).forEach(x => casas.push(`<span class="chip donde-casa">En ${esc(x)}</span>`));
  if (p.digital?.length) casas.push(p.imdb ? `<a class="chip donde-stremio" href="https://web.stremio.com/#/detail/movie/${esc(p.imdb)}" target="_blank" rel="noopener">En Stremio</a>` : `<span class="chip donde-stremio">Ya en digital</span>`);
  if (!casas.length) casas.push(`<span class="chip">Aún no se puede ver en España</span>`);
  const filasF = [["En cines", f.cines || f.cines_limitado || f.preestreno], ["Digital", f.digital], ["Blu-ray", f.fisico]]
    .filter(x => x[1]).map(([t, x]) => `<div><span>${t}</span><span>${esc(fmt(fecha(x), { day: "numeric", month: "long", year: "numeric" }))}</span></div>`).join("");
  const ya = !!local.vistas[p.k];
  // Botón principal (el único con color): ir a verla donde se pueda hoy
  const flecha = `<svg viewBox="0 0 24 24"><path d="M7 4.5v15l12-7.5z"/></svg>`;
  let principal = "";
  if (d?.tipo === "stremio" && p.imdb) principal = `<a class="boton principal" href="https://web.stremio.com/#/detail/movie/${esc(p.imdb)}" target="_blank" rel="noopener">${flecha}Ver en Stremio</a>`;
  else if (d?.tipo === "casa" && p.jw) principal = `<a class="boton principal" href="${esc(p.jw)}" target="_blank" rel="noopener">${flecha}Ver en ${esc(p.mis_plataformas[0])}</a>`;
  else if (d?.tipo === "cine") principal = `<a class="boton principal" href="https://www.google.com/search?q=${encodeURIComponent((p.titulo_es || p.titulo) + " cartelera horarios")}" target="_blank" rel="noopener">${flecha}Buscar sesiones</a>`;
  $("#ficha").innerHTML = `
    <div class="tirador"><i></i></div>
    <div class="portada">${p.fondo || p.poster ? `<img src="${esc(p.fondo || p.poster)}" alt="">` : ""}
      <button class="cerrar" aria-label="Cerrar"><svg viewBox="0 0 16 16"><path d="M3 3l10 10M13 3L3 13"/></svg></button></div>
    <div class="cab"><h2>${esc(p.titulo)}</h2>${dirs(p) ? `<p class="orig">${esc(dirs(p))}</p>` : ""}
      ${p.titulo_es && norm(p.titulo_es) !== norm(p.titulo) ? `<p class="es">En España: ${esc(p.titulo_es)}</p>` : ""}
      <div class="datos">${chipEstado(p)}${[p.anio, p.duracion ? p.duracion + " min" : ""].filter(Boolean).map(x => `<span class="dato">${esc(x)}</span>`).join("")}${p.fa?.nota ? `<span class="dato"><small>FA</small> ${num(p.fa.nota)}</span>` : ""}</div></div>
    <div class="acciones">${principal}
      <button class="boton vista-btn ${ya ? "hecha" : ""}" data-vista-k="${esc(p.k)}">${ya ? "Vista ✓ (tócala para deshacer)" : "Ya la he visto"}</button></div>
    <div class="veredicto"><h3 class="bloque-v">Veredicto</h3>
      <p>${esc(v.resumen || "Todavía sin veredicto: la rutina de cada mañana lo escribirá pronto.")}</p>
      ${v.estado_antes && v.estado_antes !== v.estado ? `<p class="antes">Antes: ${esc(v.estado_antes)}</p>` : ""}
      ${v.fecha ? `<p class="antes">Revisado el ${esc(fmt(fecha(v.fecha), { day: "numeric", month: "long" }))}</p>` : ""}</div>
    <section><h3>Dónde verla</h3><div class="donde">${casas.join("")}</div></section>
    ${fuentesDe(p).length ? `<section><h3>Por qué está en la lista</h3><div class="etiquetas">${fuentesDe(p).map(f => f.url ? `<a class="chip" href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.texto)}</a>` : `<span class="chip">${esc(f.texto)}</span>`).join("")}</div></section>` : ""}
    <section><h3>Qué dicen</h3><div class="etiquetas notas">
      ${[["FilmAffinity", p.fa?.nota, 1, p.fa?.votos], ["IMDb", p.imdb_nota, 1, p.imdb_votos], ["Letterboxd", lbMedia, 2, null]].filter(x => x[1] != null)
        .map(([n, x, dec, vot]) => `<span class="chip"><b>${num(x, dec)}</b> ${n}${vot ? ` <small>${Number(vot).toLocaleString("es-ES")} votos</small>` : ""}</span>`).join("") || `<span class="chip">Aún sin notas</span>`}</div>
      ${c.critica ? `<p class="critica">${esc(c.critica)}</p>` : ""}
      ${sc ? `<p class="critica"><b>SensaCine:</b> ${esc(String(sc.linea || "").replace(/[.\s]+$/, ""))}.${sc.contexto ? ` <span class="tenue">${esc(String(sc.contexto).replace(/[.s]+$/, ""))}.</span>` : ""}</p>` : ""}</section>
    ${e.texto ? `<section class="encaje"><h3>Por qué a ti</h3><p>${esc(e.texto)}</p><ul>
      ${(e.a_favor || []).map(x => `<li class="si">${esc(x)}</li>`).join("")}${(e.en_contra || []).map(x => `<li class="no">${esc(x)}</li>`).join("")}</ul></section>` : ""}
    ${filasF ? `<section><h3>Fechas en España</h3><div class="fechas">${filasF}</div></section>` : ""}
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
  const t = ev.target.closest("[data-k], [data-vista], [data-filtro], [data-vista-k], .cerrar, #velo");
  if (!t) return;
  if (t.matches(".cerrar, #velo")) return cerrarFicha();
  if (t.dataset.vistaK) {
    const k = t.dataset.vistaK, si = !local.vistas[k]; local.marcar(k, si);
    t.classList.toggle("hecha", si); t.textContent = si ? "Vista ✓ (tócala para deshacer)" : "Ya la he visto";
    return pintar();
  }
  if (t.dataset.k) return abrirFicha(t.dataset.k);
  if (t.dataset.filtro) { filtro = t.dataset.filtro; return vistaTodas(); }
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
