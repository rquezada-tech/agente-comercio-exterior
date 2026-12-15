/**
 * Consultas sobre el comercio exterior chileno y los acuerdos comerciales.
 *
 * Estas funciones son DETERMINISTAS: no hay LLM dentro. Solo calculan y
 * filtran sobre los snapshots oficiales. El agente LLM las invoca como
 * herramientas; el patron ReAct decide cuando llamarlas, no que dice la
 * respuesta final.
 */

import {
  ComercioExterior,
  normalizarPais,
  normalizarTexto,
  type AcuerdoComercial,
  type RegistroExportacion,
} from "./datos.ts";

/**
 * Miembros de los grupos economicos con los que Chile tiene acuerdo.
 * Fuente: notas al pie del listado oficial de acuerdos vigentes.
 */
export const GRUPOS: Record<string, string[]> = {
  // ASEAN NO esta en la lista de acuerdos de Chile: Chile negocia bilateral
  // con Malasia y Singapur. No se incluye aqui a proposito.
  MERCOSUR: ["ARGENTINA", "BRASIL", "PARAGUAY", "URUGUAY", "BOLIVIA"],
  "UNION EUROPEA": [
    "ALEMANIA", "AUSTRIA", "BELGICA", "BULGARIA", "CHIPRE", "CROACIA",
    "DINAMARCA", "ESLOVAQUIA", "ESLOVENIA", "ESPANA", "ESTONIA", "FINLANDIA",
    "FRANCIA", "GRECIA", "HUNGRIA", "IRLANDA", "ITALIA", "LETONIA",
    "LITUANIA", "LUXEMBURGO", "MALTA", "PAISES BAJOS", "POLONIA", "PORTUGAL",
    "REPUBLICA CHECA", "RUMANIA", "SUECIA",
  ],
  EFTA: ["ISLANDIA", "LIECHTENSTEIN", "NORUEGA", "SUIZA"],
  "P-4": ["CHILE", "NUEVA ZELANDA", "PERU", "SINGAPUR"],
};

export interface ResumenExportacion {
  producto: string;
  codigoProducto: string;
  paisDestino: string;
  anio: number;
  meses: number;
  volumen: number;
  unidad: string;
  usdFob: number;
  precioPromedio: number | null;
  regiones: string[];
  tendencia: "al_alza" | "a_la_baja" | "estable" | "insuficiente";
}

export interface OpcionesFiltro {
  producto?: string;
  paisDestino?: string;
  regionOrigen?: string;
  anio?: number;
  codigoProducto?: string;
}

/** Comparacion tolerante de producto: coincidencia por tokens, no solo prefijo. */
export function coincideProducto(registro: RegistroExportacion, consulta: string): boolean {
  const q = normalizarTexto(consulta);
  if (!q) return true;
  const p = normalizarTexto(registro.producto);
  if (!p) return false;

  if (p === q) return true;
  if (p.includes(q)) return true;

  // coincidencia por tokens: todos los tokens de la consulta deben aparecer
  const tokens = q.split(" ").filter((t) => t.length >= 4);
  if (tokens.length === 0) return false;
  return tokens.every((t) => p.includes(t));
}

/** Comparacion tolerante de pais, con soporte de grupos ("ASEAN", "MERCOSUR"). */
export function coincidePais(registro: RegistroExportacion, consulta: string): boolean {
  const q = normalizarPais(consulta);
  if (!q) return true;
  const destino = normalizarPais(registro.paisDestino);
  if (destino === q) return true;
  if (destino.includes(q) || q.includes(destino)) return true;

  // La consulta es un grupo economico (MERCOSUR, UNION EUROPEA, EFTA, P-4):
  // se expande a sus paises miembro.
  const miembros = GRUPOS[q];
  if (miembros) return miembros.includes(destino);

  // La consulta es un pais MIEMBRO de un grupo (Brasil, Argentina, Alemania):
  // se busca el acuerdo del grupo que lo contiene.
  for (const [grupo, paises] of Object.entries(GRUPOS)) {
    if (paises.includes(destino)) return grupo === q;
  }
  return false;
}

/**
 * Comparacion tolerante de region: "O'Higgins" debe encontrar
 * "Libertador Bernardo O'Higgins", y "Los Lagos" debe encontrar
 * "Region de Los Lagos".
 */
export function coincideRegion(region: string, consulta: string): boolean {
  const r = normalizarTexto(region);
  const q = normalizarTexto(consulta);
  if (!q) return true;
  if (!r) return false;
  if (r === q) return true;
  if (r.includes(q) || q.includes(r)) return true;
  // se ignoran los prefijos administrativos: "region de", "de"
  const rLimpio = r.replace(/^region de /, "");
  const qLimpio = q.replace(/^region de /, "");
  return rLimpio.includes(qLimpio) || qLimpio.includes(rLimpio);
}

function cumpleFiltros(r: RegistroExportacion, f: OpcionesFiltro): boolean {
  if (f.anio != null && r.anio !== f.anio) return false;
  if (f.codigoProducto && r.codigoProducto !== f.codigoProducto) return false;
  if (f.paisDestino && !coincidePais(r, f.paisDestino)) return false;
  if (f.regionOrigen && !coincideRegion(r.regionOrigen ?? "", f.regionOrigen))
    return false;
  if (f.producto && !coincideProducto(r, f.producto)) return false;
  return true;
}

/**
 * Analiza las exportaciones que cumplen un filtro y devuelve un resumen con
 * volumen, USD FOB, precio promedio unitario y tendencia entre meses.
 */
export function analizarExportaciones(
  datos: ComercioExterior,
  filtro: OpcionesFiltro = {},
): ResumenExportacion | null {
  const filas = datos.exportaciones.filter((r) => cumpleFiltros(r, filtro));
  if (filas.length === 0) return null;

  const anio = filtro.anio ?? filas[0]!.anio;
  const delAnio = filas.filter((r) => r.anio === anio);

  const volumen = delAnio.reduce((s, r) => s + r.volumen, 0);
  const usdFob = delAnio.reduce((s, r) => s + r.usdFob, 0);
  const precioPromedio = volumen > 0 ? usdFob / volumen : null;

  // tendencia: compara la mitad temprana del ano contra la tardia
  let tendencia: ResumenExportacion["tendencia"] = "insuficiente";
  const conMes = [...delAnio].sort((a, b) => a.mes - b.mes);
  if (conMes.length >= 4) {
    const mitad = Math.floor(conMes.length / 2);
    const usdTemprano = conMes.slice(0, mitad).reduce((s, r) => s + r.usdFob, 0);
    const usdTardio = conMes.slice(mitad).reduce((s, r) => s + r.usdFob, 0);
    if (usdTemprano > 0) {
      const delta = (usdTardio - usdTemprano) / usdTemprano;
      tendencia = delta > 0.1 ? "al_alza" : delta < -0.1 ? "a_la_baja" : "estable";
    }
  }

  const primerRegistro = conMes[0] ?? filas[0]!;
  return {
    producto: primerRegistro.producto,
    codigoProducto: primerRegistro.codigoProducto,
    paisDestino: primerRegistro.paisDestino,
    anio,
    meses: new Set(delAnio.map((r) => r.mes)).size,
    volumen: Math.round(volumen * 100) / 100,
    unidad: primerRegistro.unidad,
    usdFob: Math.round(usdFob * 100) / 100,
    precioPromedio:
      precioPromedio == null ? null : Math.round(precioPromedio * 10000) / 10000,
    regiones: [...new Set(delAnio.map((r) => r.regionOrigen).filter(Boolean))].sort() as string[],
    tendencia,
  };
}

/** Lista los productos mas exportados que cumplen un filtro. */
export function topProductos(
  datos: ComercioExterior,
  filtro: OpcionesFiltro = {},
  limite = 8,
): Array<{ producto: string; codigoProducto: string; usdFob: number; volumen: number; paises: number }> {
  const filas = datos.exportaciones.filter((r) => cumpleFiltros(r, filtro));
  const porCodigo = new Map<
    string,
    { producto: string; codigoProducto: string; usdFob: number; volumen: number; paises: Set<string> }
  >();
  for (const r of filas) {
    const clave = r.codigoProducto;
    const actual = porCodigo.get(clave) ?? {
      producto: r.producto,
      codigoProducto: clave,
      usdFob: 0,
      volumen: 0,
      paises: new Set<string>(),
    };
    actual.usdFob += r.usdFob;
    actual.volumen += r.volumen;
    actual.paises.add(r.paisDestino);
    porCodigo.set(clave, actual);
  }
  return [...porCodigo.values()]
    .sort((a, b) => b.usdFob - a.usdFob)
    .slice(0, limite)
    .map((e) => ({
      producto: e.producto,
      codigoProducto: e.codigoProducto,
      usdFob: Math.round(e.usdFob * 100) / 100,
      volumen: Math.round(e.volumen * 100) / 100,
      paises: e.paises.size,
    }));
}

/** Lista los paises destino principales que cumplen un filtro. */
export function topPaises(
  datos: ComercioExterior,
  filtro: OpcionesFiltro = {},
  limite = 8,
): Array<{ pais: string; usdFob: number; volumen: number; codigosProducto: number }> {
  const filas = datos.exportaciones.filter((r) => cumpleFiltros(r, filtro));
  const porPais = new Map<
    string,
    { pais: string; usdFob: number; volumen: number; productos: Set<string> }
  >();
  for (const r of filas) {
    const clave = normalizarPais(r.paisDestino);
    const actual = porPais.get(clave) ?? {
      pais: r.paisDestino,
      usdFob: 0,
      volumen: 0,
      productos: new Set<string>(),
    };
    actual.usdFob += r.usdFob;
    actual.volumen += r.volumen;
    actual.productos.add(r.codigoProducto);
    porPais.set(clave, actual);
  }
  return [...porPais.values()]
    .sort((a, b) => b.usdFob - a.usdFob)
    .slice(0, limite)
    .map((e) => ({
      pais: e.pais,
      usdFob: Math.round(e.usdFob * 100) / 100,
      volumen: Math.round(e.volumen * 100) / 100,
      codigosProducto: e.productos.size,
    }));
}

/** Busca el acuerdo comercial aplicable a un pais destino. */
export function buscarAcuerdo(
  datos: ComercioExterior,
  paisDestino: string,
): {
  encontrado: boolean;
  acuerdo: AcuerdoComercial | null;
  candidatos: string[];
  viaGrupo?: string;
} {
  const q = normalizarPais(paisDestino);
  if (!q) return { encontrado: false, acuerdo: null, candidatos: [] };

  const normalizados = datos.acuerdos
    .filter((a) => a.pais.trim().length > 0)
    .map((a) => ({
      acuerdo: a,
      norm: normalizarPais(a.pais),
    }));

  const exacto = normalizados.find((x) => x.norm === q);
  if (exacto) return { encontrado: true, acuerdo: exacto.acuerdo, candidatos: [] };

  // el pais queried puede ser un grupo economico (MERCOSUR, UNION EUROPEA, ...)
  if (GRUPOS[q]) {
    const delGrupo = normalizados.find((x) => x.norm === q);
    if (delGrupo) return { encontrado: true, acuerdo: delGrupo.acuerdo, candidatos: [] };
  }

  // el pais queried puede ser un MIEMBRO de un grupo (Brasil -> MERCOSUR)
  for (const [grupo, paises] of Object.entries(GRUPOS)) {
    if (paises.includes(q)) {
      const delGrupo = normalizados.find((x) => x.norm === grupo);
      if (delGrupo) {
        return {
          encontrado: true,
          acuerdo: delGrupo.acuerdo,
          candidatos: [],
          viaGrupo: grupo,
        };
      }
    }
  }

  // coincidencias parciales: "COREA DEL SUR" vs "COREA"
  const parcial = normalizados.filter(
    (x) => x.norm.length > 2 && (x.norm.includes(q) || q.includes(x.norm)),
  );
  if (parcial.length === 1) {
    return { encontrado: true, acuerdo: parcial[0]!.acuerdo, candidatos: [] };
  }
  if (parcial.length > 1) {
    return {
      encontrado: false,
      acuerdo: null,
      candidatos: parcial.map((x) => x.acuerdo.pais),
    };
  }
  return {
    encontrado: false,
    acuerdo: null,
    candidatos: datos.acuerdos.map((a) => a.pais).slice(0, 12),
  };
}

/** Lista los acuerdos con su pais y tipo. */
export function listarAcuerdos(
  datos: ComercioExterior,
  filtro = "",
): Array<{ pais: string; tipo: string; entradaEnVigencia: string }> {
  const q = normalizarTexto(filtro);
  return datos.acuerdos
    .filter((a) => !q || normalizarTexto(a.pais).includes(q) || normalizarTexto(a.tipo).includes(q))
    .map((a) => ({
      pais: a.pais,
      tipo: a.tipo,
      entradaEnVigencia: a.entradaEnVigencia,
    }));
}
