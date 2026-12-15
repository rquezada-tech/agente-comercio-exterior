/**
 * Regenera los snapshots de datos desde las fuentes oficiales.
 *
 *   node scripts/refresh_data.ts
 *
 * Fuentes (datos.gob.cl, API CKAN):
 *   - Comercio Exterior / Exportaciones del anio en curso
 *   - Listado de acuerdos comerciales vigentes de Chile
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(AQUI, "..");
const DIR_DATOS = join(RAIZ, "data");

const CKAN = "https://datos.gob.cl/api/3/action";

/** Resource id de "Exportaciones del anio en curso" en Comercio Exterior. */
const RESOURCE_COMERCIO = "f6fe6014-e353-4bc6-bd5d-762511a4dd57";
/** Resource id del "Listado de acuerdos comerciales vigentes de Chile". */
const RESOURCE_ACUERDOS = "b11d989e-20a6-44f7-bddb-07df7f020272";

const ANIO = new Date().getFullYear();
const LIMITE_PAGINA = 20000;

async function get(url: string): Promise<any> {
  const res = await fetch(url, {
    headers: { "User-Agent": "agente-comercio-exterior/0.1 (demo educativa)" },
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} en ${url}: ${(await res.text()).slice(0, 200)}`);
  }
  return res.json();
}

/** Descarga todas las filas del datastore de un resource. */
async function bajarTodo(resourceId: string): Promise<any[]> {
  const filas: any[] = [];
  let offset = 0;
  for (;;) {
    const d = await get(
      `${CKAN}/datastore_search?resource_id=${resourceId}&limit=${LIMITE_PAGINA}&offset=${offset}`,
    );
    const registros = d?.result?.records ?? [];
    filas.push(...registros);
    console.log(`  ${filas.length} registros...`);
    if (registros.length < LIMITE_PAGINA) break;
    offset += LIMITE_PAGINA;
  }
  return filas;
}

/**
 * Convierte las filas planas del datastore al formato compacto del snapshot.
 */
function compactar(crudos: any[]): Record<string, unknown> {
  const codigos: Record<string, number> = {};
  const nombres: Record<string, number> = {};
  const regiones: Record<string, number> = {};
  const paises: Record<string, number> = {};
  const unidades: Record<string, number> = {};

  const idx = (d: Record<string, number>, k: string): number => {
    const existe = d[k];
    if (existe === undefined) {
      const nuevo = Object.keys(d).length;
      d[k] = nuevo;
      return nuevo;
    }
    return existe;
  };

  const filas = crudos.map((r) => [
    Number(r["Anio"]),
    Number(r["Mes"]),
    idx(codigos, String(r["Codigo producto"] ?? "")),
    idx(nombres, String(r["Producto"] ?? "")),
    idx(regiones, String(r["Region origen"] ?? "")),
    idx(paises, String(r["Pais destino"] ?? "")),
    idx(unidades, String(r["Unidad"] ?? "")),
    Math.round(Number(String(r["Volumen"] ?? "0").replace(/\./g, "").replace(",", ".")) * 10000) / 10000,
    Math.round(Number(String(r["USD FOB"] ?? "0").replace(/\./g, "").replace(",", ".")) * 100) / 100,
  ]);

  const expandir = (d: Record<string, number>): string[] => {
    const arr: string[] = new Array(Object.keys(d).length);
    for (const [k, v] of Object.entries(d)) arr[v] = k;
    return arr;
  };

  return {
    formato: "compacto-v1",
    descripcion:
      "Filas: [anio, mes, idxCodigo, idxProducto, idxRegion, idxPais, idxUnidad, volumen, usdFob]",
    codigosProducto: expandir(codigos),
    nombresProducto: expandir(nombres),
    regiones: expandir(regiones),
    paises: expandir(paises),
    unidades: expandir(unidades),
    filas,
  };
}

async function main(): Promise<void> {
  mkdirSync(DIR_DATOS, { recursive: true });

  console.log(`Descargando exportaciones ${ANIO} desde datos.gob.cl...`);
  const exportaciones = await bajarTodo(RESOURCE_COMERCIO);
  console.log(`  -> ${exportaciones.length} registros de exportaciones`);

  console.log("Descargando acuerdos comerciales vigentes...");
  const acuerdos = await bajarTodo(RESOURCE_ACUERDOS);
  console.log(`  -> ${acuerdos.length} filas (incluye notas al pie)`);

  const meta = {
    descargado: new Date().toISOString().slice(0, 10),
    anio: ANIO,
    registrosExportaciones: exportaciones.length,
    filasAcuerdos: acuerdos.length,
    fuentes: {
      exportaciones: {
        dataset: "Comercio Exterior",
        resourceId: RESOURCE_COMERCIO,
        url: `https://datos.gob.cl/dataset/comercio-exterior2`,
      },
      acuerdos: {
        dataset: "Acuerdo Comerciales Vigentes",
        resourceId: RESOURCE_ACUERDOS,
        url: "https://datos.gob.cl/dataset/2938",
      },
    },
    aviso:
      "Proyecto de demostracion educativa. No esta en produccion. " +
      "Los datos son un snapshot; la fuente oficial se actualiza periodicamente.",
  };

  // Se guarda en formato compacto: los campos de texto repetidos van en
  // diccionarios y cada fila guarda el indice. Sin perdida de informacion y
  // ~8x mas liviano (2.7 MB en vez de 21.3 MB), lo que mantiene el repo
  // clonable rapido.
  writeFileSync(
    join(DIR_DATOS, "exportaciones_2026.json"),
    JSON.stringify(compactar(exportaciones), null, 0),
    "utf-8",
  );
  writeFileSync(
    join(DIR_DATOS, "acuerdos_comerciales.json"),
    JSON.stringify(acuerdos, null, 1),
    "utf-8",
  );
  writeFileSync(join(DIR_DATOS, "meta.json"), JSON.stringify(meta, null, 2), "utf-8");

  console.log("\nListo:");
  console.log("  data/exportaciones_2026.json");
  console.log("  data/acuerdos_comerciales.json");
  console.log("  data/meta.json");
}

main().catch((err) => {
  console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
