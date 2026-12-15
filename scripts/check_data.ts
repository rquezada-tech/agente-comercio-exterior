/**
 * Valida la integridad del snapshot de datos en CI.
 *
 * Falla si el snapshot cambio de forma inesperada: asi un refresh accidental
 * (o un snapshot corrupto) se detecta antes de que llegue a los evals.
 */

import { ComercioExterior } from "../src/agente_comercio/tools/datos.ts";

const ESPERADO = {
  registros: 66942,
  acuerdos: 26,
  productos: 1031,
  paises: 168,
  regiones: 17,
  notasCredito: 18,
  mesMaximo: 11,
};

let fallos = 0;

function afirmar(condicion: boolean, etiqueta: string, valor?: unknown): void {
  if (condicion) {
    console.log(`  [OK  ] ${etiqueta}`);
  } else {
    fallos++;
    console.log(`  [FAIL] ${etiqueta} -> ${String(valor)}`);
  }
}

const d = ComercioExterior.cargar();

console.log("Validando el snapshot de datos:");
afirmar(d.exportaciones.length === ESPERADO.registros, `${ESPERADO.registros} registros`, d.exportaciones.length);
afirmar(d.acuerdos.length === ESPERADO.acuerdos, `${ESPERADO.acuerdos} acuerdos`, d.acuerdos.length);
afirmar(d.meta.productosDistintos === ESPERADO.productos, `${ESPERADO.productos} productos distintos`, d.meta.productosDistintos);
afirmar(d.meta.paisesDistintos === ESPERADO.paises, `${ESPERADO.paises} paises distintos`, d.meta.paisesDistintos);
afirmar(d.meta.regionesDistintas === ESPERADO.regiones, `${ESPERADO.regiones} regiones distintas`, d.meta.regionesDistintas);
afirmar(
  d.exportaciones.filter((r) => r.usdFob < 0).length === ESPERADO.notasCredito,
  `${ESPERADO.notasCredito} notas de credito (USD FOB negativo)`,
  d.exportaciones.filter((r) => r.usdFob < 0).length,
);
afirmar(
  d.exportaciones.every((r) => r.volumen >= 0),
  "ningun volumen negativo",
);
afirmar(
  d.exportaciones.every((r) => r.paisDestino && r.codigoProducto),
  "todo registro con pais y codigo de producto",
);
afirmar(
  d.acuerdos.every((a) => a.pais.trim() && a.tipo.trim()),
  "ningun acuerdo con pais o tipo vacio (notas al pie filtradas)",
);
afirmar(
  Math.max(...d.meta.mesesPorAnio[d.meta.anios[0]!]!) === ESPERADO.mesMaximo,
  `los datos llegan hasta el mes ${ESPERADO.mesMaximo}`,
);

if (fallos > 0) {
  console.error(`\n${fallos} validaciones fallaron.`);
  process.exit(1);
}
console.log("\nSnapshot OK.");
