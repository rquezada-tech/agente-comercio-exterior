/**
 * Carga de los snapshots oficiales de comercio exterior y acuerdos comerciales.
 *
 * Datos de la Aduana de Chile, publicados via datos.gob.cl (CKAN).
 * Todo se lee desde disco: el agente nunca consulta la red en tiempo de
 * ejecucion, lo que hace las respuestas reproducibles.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));
export const RAIZ_DATOS = join(AQUI, "..", "..", "..", "data");

export interface RegistroExportacion {
  anio: number;
  mes: number;
  codigoProducto: string;
  producto: string;
  idRegion?: number;
  regionOrigen?: string;
  paisDestino: string;
  unidad: string;
  volumen: number;
  usdFob: number;
}

export interface AcuerdoComercial {
  pais: string;
  tipo: string;
  fechaFirma: string;
  entradaEnVigencia: string;
  publicacionDiarioOficial: string;
}

/** Convierte "63.000,0000" (formato chileno) a numero. */
export function parsearNumeroChileno(bruto: string | number | null | undefined): number {
  if (bruto == null) return 0;
  if (typeof bruto === "number") return bruto;
  const limpio = String(bruto).trim().replace(/\./g, "").replace(",", ".");
  const n = Number.parseFloat(limpio);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Quita las anotaciones al pie de los nombres de pais.
 *
 * La fuente oficial (CSV de la Aduana) viene con notas al pie que se
 * incluyen en el mismo campo de pais, por ejemplo:
 *   "COSTA RICA (TLC CHILE-CENTROAMERICA)"  -> "COSTA RICA"
 *   "EFTA (3)"                              -> "EFTA"
 *   "P-4 (4)"                               -> "P-4"
 *
 * Sin esta limpieza, "Nigeria" terminaba haciendo match parcial contra una
 * entrada con el pais vacio.
 */
export function limpiarNombrePais(bruto: string): string {
  let s = String(bruto ?? "").trim();
  // quita el bloque de anotacion final "(...)" solo si NO es parte del nombre
  // (los grupos como "UNION EUROPEA (2)" si lo son, pero se limpian aparte)
  s = s.replace(/\s*\(TLC\s+CHILE-CENTROAMERICA\)\s*$/i, "");
  s = s.replace(/\s*\(\d+\)\s*$/, "");
  return s.trim();
}

/**
 * Normaliza un nombre de pais para comparar sin acentos ni ruido.
 *
 * IMPORTANTE: los paises que son GRUPOS economicos (EFTA, MERCOSUR, UNION
 * EUROPEA, P-4) se expanden a sus miembros en `coincidePais`.
 */
export function normalizarPais(bruto: string): string {
  return String(bruto ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9 -]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Indica si una fila del CSV de acuerdos es una NOTA AL PIE y no un
 * acuerdo. Las notas al pie vienen con el tipo de acuerdo vacio.
 */
export function esNotaAlPie(acuerdo: { tipo: string; pais: string }): boolean {
  return !acuerdo.tipo || !acuerdo.pais;
}

/** Normaliza un nombre de producto para comparar sin acentos ni ruido. */
export function normalizarTexto(bruto: string): string {
  return String(bruto ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Convierte "2026" o "06" a numero de mes. */
function parsearMes(bruto: string): number {
  const n = Number.parseInt(String(bruto), 10);
  return Number.isFinite(n) ? n : 0;
}

/** Deserializa el snapshot en formato plano (una fila por registro). */
function deserializarPlano(crudos: any[]): RegistroExportacion[] {
  return crudos.map((r) => ({
    anio: Number(r["Anio"]),
    mes: parsearMes(r["Mes"]),
    codigoProducto: String(r["Codigo producto"] ?? ""),
    producto: String(r["Producto"] ?? ""),
    idRegion: r["ID region"] != null ? Number(r["ID region"]) : undefined,
    regionOrigen: r["Region origen"] ? String(r["Region origen"]) : undefined,
    paisDestino: String(r["Pais destino"] ?? ""),
    unidad: String(r["Unidad"] ?? ""),
    volumen: parsearNumeroChileno(r["Volumen"]),
    usdFob: parsearNumeroChileno(r["USD FOB"]),
  }));
}

/**
 * Deserializa el snapshot en formato compacto (diccionarios + filas).
 *
 * Cada fila es:
 *   [anio, mes, idxCodigo, idxProducto, idxRegion, idxPais, idxUnidad,
 *    volumen, usdFob]
 */
function deserializarCompacto(crudo: any): RegistroExportacion[] {
  const codigos = crudo["codigosProducto"] as string[];
  const nombres = crudo["nombresProducto"] as string[];
  const regiones = crudo["regiones"] as string[];
  const paises = crudo["paises"] as string[];
  const unidades = crudo["unidades"] as string[];
  const filas = crudo["filas"] as any[][];

  return filas.map((f) => ({
    anio: f[0],
    mes: f[1],
    codigoProducto: codigos[f[2]] ?? "",
    producto: nombres[f[3]] ?? "",
    regionOrigen: regiones[f[4]] || undefined,
    paisDestino: paises[f[5]] ?? "",
    unidad: unidades[f[6]] ?? "",
    volumen: f[7],
    usdFob: f[8],
  }));
}

export class ComercioExterior {
  readonly exportaciones: RegistroExportacion[];
  readonly acuerdos: AcuerdoComercial[];
  readonly meta: {
    registros: number;
    anios: number[];
    productosDistintos: number;
    paisesDistintos: number;
    regionesDistintas: number;
    mesesPorAnio: Record<number, number[]>;
    descargado: string;
  };

  constructor(exportaciones: RegistroExportacion[], acuerdos: AcuerdoComercial[], descargado: string) {
    this.exportaciones = exportaciones;
    this.acuerdos = acuerdos;

    const anios = new Set<number>();
    const productos = new Set<string>();
    const paises = new Set<string>();
    const regiones = new Set<string>();
    const mesesPorAnio: Record<number, number[]> = {};

    for (const r of exportaciones) {
      anios.add(r.anio);
      productos.add(r.codigoProducto);
      paises.add(normalizarPais(r.paisDestino));
      if (r.regionOrigen) regiones.add(r.regionOrigen);
      (mesesPorAnio[r.anio] ??= []).push(r.mes);
    }
    for (const a of Object.keys(mesesPorAnio)) {
      mesesPorAnio[Number(a)] = [...new Set(mesesPorAnio[Number(a)])].sort((x, y) => x - y);
    }

    this.meta = {
      registros: exportaciones.length,
      anios: [...anios].sort((a, b) => a - b),
      productosDistintos: productos.size,
      paisesDistintos: paises.size,
      regionesDistintas: regiones.size,
      mesesPorAnio,
      descargado,
    };
  }

  /**
   * Formato compacto del snapshot: los campos de texto repetidos (producto,
   * region, pais, unidad) se guardan una sola vez en un diccionario y cada
   * fila guarda el indice. Sin perdida de informacion y ~8x mas liviano que
   * el CSV plano (2.7 MB en vez de 21.3 MB).
   */
  static cargar(directorio: string = RAIZ_DATOS): ComercioExterior {
    const expPath = join(directorio, "exportaciones_2026.json");
    const acPath = join(directorio, "acuerdos_comerciales.json");
    const metaPath = join(directorio, "meta.json");

    const crudo = JSON.parse(readFileSync(expPath, "utf-8"));
    const exportaciones: RegistroExportacion[] = Array.isArray(crudo)
      ? deserializarPlano(crudo)
      : deserializarCompacto(crudo);

    const crudosAcuerdos = JSON.parse(readFileSync(acPath, "utf-8")) as any[];
    // La fuente oficial incluye notas al pie al final del CSV (definiciones de
    // los grupos economicos). No son acuerdos: se descartan aqui.
    const acuerdos: AcuerdoComercial[] = crudosAcuerdos
      .map((a) => ({
        pais: limpiarNombrePais(String(a["Pais o grupo de paises"] ?? "")),
        tipo: String(a["Tipo de Acuerdo"] ?? "").trim(),
        fechaFirma: String(a["Fecha firma"] ?? "").trim(),
        entradaEnVigencia: String(a["Entrada en vigencia"] ?? "").trim(),
        publicacionDiarioOficial: String(a["Publicacion Diario Oficial"] ?? "").trim(),
      }))
      .filter((a) => !esNotaAlPie(a));

    let descargado = new Date().toISOString().slice(0, 10);
    try {
      const meta = JSON.parse(readFileSync(metaPath, "utf-8"));
      if (meta?.descargado) descargado = String(meta.descargado);
    } catch {
      // meta.json es opcional
    }

    return new ComercioExterior(exportaciones, acuerdos, descargado);
  }
}
