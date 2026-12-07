/* node herramientas/historial-hoy.cjs AAAA-MM-DD [HH:MM]
   Reconstrucción con main a esa hora de Madrid; por defecto, al cierre del día.
   Las vistas marcadas solo en un dispositivo no están en Git. */
const { execFileSync } = require("node:child_process");
const vm = require("node:vm");
const path = require("node:path");
process.env.TZ = "Europe/Madrid";
const [dia, hora = "23:59"] = process.argv.slice(2);
if (!/^\d{4}-\d\d-\d\d$/.test(dia) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora))
  throw Error("Uso: node herramientas/historial-hoy.cjs AAAA-MM-DD [HH:MM]");
const instante = new Date(dia + "T" + hora + ":59");
if (!Number.isFinite(+instante) || instante.getDate() !== Number(dia.slice(-2))) throw Error("Fecha no válida");
function git(...args) {
  return execFileSync("git", args, {cwd:path.resolve(__dirname,".."), encoding:"utf8", maxBuffer:64*1024*1024});
}
const commit = git("rev-list","--first-parent","-1","--before="+instante.toISOString(),"main").trim();
if (!commit) throw Error("No hay versión para esa fecha");
const codigo = git("show",commit+":app.js");
const corte = codigo.indexOf("/* ---------- Piezas");
if (corte < 0 || !codigo.includes("function sesionDeHoy")) throw Error("Esta versión aún no admite reconstrucción");
const archivos = new Set(git("ls-tree","-r","--name-only",commit,"datos").trim().split(/\r?\n/));
const datos = ["seguimiento","veredictos","letterboxd","sensacine","filmaffinity","titulos"].map(n => {
  const ruta = "datos/"+n+".json";
  return archivos.has(ruta) ? JSON.parse(git("show",commit+":"+ruta)) : null;
});
class FechaHistorica extends Date { constructor(...args) { super(...(args.length ? args : [instante.getTime()])); } }
const peliculas = vm.runInNewContext(codigo.slice(0,corte) +
  "\nPELIS=construir(...datos); sesionDeHoy().map(p=>({clave:p.k,titulo:p.titulo,estado:p.v?.estado,nota_fa:p.fa?.nota??null}));",
  {datos, Date:FechaHistorica, localStorage:{getItem:()=>null}}, {timeout:30000});
console.log(JSON.stringify({dia,hora,zona:"Europe/Madrid",commit,peliculas},null,2));
