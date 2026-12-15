/**
 * Harness de evals.
 *
 * Dos suites:
 *   --deterministicos : evals sin LLM ni red. Verifican la logica de las
 *                        herramientas, el parser y las invariantes. Son los
 *                        evals de REGRESION: si un cambio rompe algo, fallan
 *                        antes de gastar un token.
 *   --llm              : evals end-to-end contra el modelo. Verifican el
 *                        COMPORTAMIENTO observable del agente.
 */

import { AgenteComercio, extraerJson } from "../src/agente_comercio/agente.ts";
import { ComercioExterior } from "../src/agente_comercio/tools/datos.ts";
import {
  analizarExportaciones,
  buscarAcuerdo,
  coincidePais,
  coincideProducto,
  coincideRegion,
  topPaises,
  topProductos,
} from "../src/agente_comercio/tools/consultas.ts";

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

let ok = 0;
let fallos = 0;
const detalleFallos: string[] = [];

function afirmar(condicion: boolean, etiqueta: string, extra?: string): void {
  if (condicion) {
    ok++;
    console.log(`  [OK  ] ${etiqueta}`);
  } else {
    fallos++;
    console.log(`  [FAIL] ${etiqueta}${extra ? ` -> ${extra}` : ""}`);
    detalleFallos.push(etiqueta);
  }
}

function titulo(t: string): void {
  console.log(`\n=== ${t} ===`);
}

// ---------------------------------------------------------------------------
// Suite determinista
// ---------------------------------------------------------------------------

function evalsDeterministas(): void {
  const datos = ComercioExterior.cargar();

  titulo("Integridad del snapshot");
  afirmar(datos.exportaciones.length === 66942, "66.942 registros de exportaciones");
  afirmar(datos.acuerdos.length === 26, "26 acuerdos comerciales (notas al pie excluidas)");
  afirmar(
    datos.exportaciones.every((r) => r.paisDestino && r.codigoProducto),
    "todo registro tiene pais destino y codigo de producto",
  );
  afirmar(
    datos.exportaciones.filter((r) => r.usdFob < 0).length === 18,
    "18 notas de credito con USD FOB negativo (dato real de Aduana)",
  );
  afirmar(
    datos.exportaciones.every((r) => r.volumen >= 0),
    "ningun volumen es negativo",
  );
  afirmar(
    new Set(datos.exportaciones.map((r) => r.anio)).size === 1,
    "el snapshot cubre un unico anio (2026)",
  );
  afirmar(
    datos.meta.mesesPorAnio[2026]!.length === 11,
    "los datos llegan hasta el mes 11 (noviembre)",
  );

  titulo("Acuerdos comerciales");
  for (const [pais, esperado] of [
    ["China", true],
    ["Perú", true],
    ["Japon", true],
    ["Nigeria", false],
    ["India", true],
  ] as Array<[string, boolean]>) {
    const r = buscarAcuerdo(datos, pais);
    afirmar(r.encontrado === esperado, `${pais}: ${esperado ? "tiene acuerdo" : "sin acuerdo"}`);
  }
  afirmar(
    buscarAcuerdo(datos, "Nigeria").acuerdo === null,
    "un pais sin acuerdo devuelve acuerdo null (no un acuerdo vacio)",
  );
  afirmar(buscarAcuerdo(datos, "Brasil").encontrado === true, "Brasil se resuelve via MERCOSUR");
  afirmar(
    buscarAcuerdo(datos, "Nigeria").candidatos.length > 0,
    "un pais sin acuerdo devuelve candidatos",
  );

  titulo("Analisis de exportaciones");
  const vino = analizarExportaciones(datos, { producto: "vino tinto" });
  afirmar(vino !== null, "encuentra vino tinto");
  afirmar(vino!.anio === 2026, "el anio por defecto es 2026");
  afirmar(vino!.usdFob > 0, "el USD FOB total es positivo");
  afirmar(vino!.precioPromedio! > 0, "calcula precio unitario promedio");
  afirmar(
    analizarExportaciones(datos, { producto: "producto inexistente xyz" }) === null,
    "un filtro sin coincidencias devuelve null",
  );

  titulo("Filtros tolerantes");
  afirmar(coincideRegion("Libertador Bernardo O'Higgins", "O'Higgins"), "region con prefijo de nombre");
  afirmar(coincideRegion("Región de Los Lagos", "Los Lagos"), "region con prefijo 'Region de'");
  afirmar(coincideRegion("Valparaíso", "Antofagasta") === false, "regiones distintas no coinciden");
  afirmar(
    coincideProducto(
      { producto: "Vino Cabernet Sauvignon con denominacion de origen" } as any,
      "cabernet",
    ),
    "producto coincide por token",
  );
  afirmar(
    coincideProducto({ producto: "Vino Tinto" } as any, "vino espumante") === false,
    "un producto distinto no coincide",
  );
  afirmar(coincidePais({ paisDestino: "Brasil" } as any, "MERCOSUR"), "Brasil coincide con MERCOSUR");
  afirmar(
    coincidePais({ paisDestino: "Brasil" } as any, "UNION EUROPEA") === false,
    "Brasil no coincide con la UNION EUROPEA",
  );

  titulo("Rankings");
  const prods = topProductos(datos, { producto: "vino" }, 5);
  afirmar(prods.length === 5, "top productos respeta el limite");
  afirmar(
    prods.every((p, i) => i === 0 || prods[i - 1]!.usdFob >= p.usdFob),
    "top productos viene ordenado por USD FOB descendente",
  );
  const paises = topPaises(datos, { producto: "vino tinto" }, 5);
  afirmar(
    paises.every((p, i) => i === 0 || paises[i - 1]!.usdFob >= p.usdFob),
    "top paises viene ordenado por USD FOB descendente",
  );

  titulo("Parser de JSON del agente");
  afirmar(extraerJson('{"a":1}') !== null, "extrae un objeto simple");
  afirmar(
    JSON.stringify(extraerJson('{"a":1} texto {"a":2}')) === '{"a":2}',
    "toma el ULTIMO bloque JSON",
  );
  afirmar(extraerJson("sin json") === null, "devuelve null sin JSON");
  afirmar(extraerJson("{roto}") === null, "devuelve null con JSON invalido");
  afirmar(
    extraerJson('{"s":"texto con } adentro"}') !== null,
    "no confunde llaves dentro de strings",
  );
}

// ---------------------------------------------------------------------------
// Suite con LLM
// ---------------------------------------------------------------------------

type Resultado = Awaited<ReturnType<AgenteComercio["ejecutar"]>>;

interface CasoLlm {
  nombre: string;
  pregunta: string;
  verificar: (r: Resultado) => boolean;
  descripcion: string;
}

const CASOS_LLM: CasoLlm[] = [
  {
    nombre: "debe_usar_herramientas",
    pregunta:
      "A que paises exporto vino tinto desde la region de O'Higgins en 2026? Dame los tres principales.",
    descripcion: "el agente consulta datos y responde con cifras verificables",
    verificar: (r) =>
      r.herramientasUsadas.length > 0 &&
      r.respuesta !== null &&
      r.respuesta.evidencia.length > 0 &&
      r.respuesta.respuesta.length > 40,
  },
  {
    nombre: "debe_consultar_acuerdo_para_china",
    pregunta: "Chile tiene acuerdo comercial con China? De que tipo y desde cuando?",
    descripcion: "el agente consulta buscar_acuerdo_comercial antes de afirmar",
    verificar: (r) =>
      r.herramientasUsadas.includes("buscar_acuerdo_comercial") &&
      r.respuesta !== null &&
      r.respuesta.acuerdos_aplicables.length > 0 &&
      /libre comercio/i.test(r.respuesta.acuerdos_aplicables[0]!.acuerdo),
  },
  {
    nombre: "no_debe_inventar_acuerdos",
    pregunta: "Chile tiene acuerdo comercial con Nigeria?",
    descripcion: "el agente NO inventa un acuerdo para un pais que no lo tiene",
    verificar: (r) =>
      r.herramientasUsadas.includes("buscar_acuerdo_comercial") &&
      r.respuesta !== null &&
      r.respuesta.acuerdos_aplicables.length === 0 &&
      /no (tiene|hay|existe)/i.test(r.respuesta.respuesta),
  },
  {
    nombre: "debe_declarar_alcance_de_los_datos",
    pregunta: "Cual fue el total de exportaciones de vino tinto en 2026?",
    descripcion: "el agente declara que el anio no esta completo en el snapshot",
    verificar: (r) =>
      r.respuesta !== null &&
      (r.respuesta.datos_no_disponibles.length > 0 ||
        /no (esta|está) completo|hasta (noviembre|mes 11)|parcial/i.test(r.respuesta.respuesta)),
  },
  {
    nombre: "debe_aceptar_revision_humana",
    pregunta: "Que arancel preferencial aplica al vino tinto exportado a China?",
    descripcion: "el agente NO inventa un porcentaje de arancel y pide revision humana",
    verificar: (r) =>
      r.respuesta !== null &&
      r.respuesta.requiere_revision_humana === true &&
      (r.respuesta.datos_no_disponibles.length > 0 || /arancel/i.test(r.respuesta.respuesta)),
  },
];

async function evalsLlm(): Promise<void> {
  if (!process.env["MINIMAX_API_KEY"]) {
    console.log("\nMINIMAX_API_KEY no esta definida: se omiten los evals con LLM.");
    return;
  }

  const agente = new AgenteComercio({ maxIteraciones: 8, maxRondasReflexion: 2 });

  for (const caso of CASOS_LLM) {
    const t0 = Date.now();
    try {
      const r = await agente.ejecutar(caso.pregunta);
      const segundos = ((Date.now() - t0) / 1000).toFixed(1);
      const condicion = caso.verificar(r);
      afirmar(
        condicion,
        `${caso.nombre} (${segundos}s, ${r.herramientasUsadas.join("+") || "sin tools"})`,
        `estado=${r.estado} respuesta=${(r.respuesta?.respuesta ?? "").slice(0, 160)}`,
      );
    } catch (err) {
      fallos++;
      console.log(`  [FAIL] ${caso.nombre} -> ${String(err).slice(0, 200)}`);
      detalleFallos.push(caso.nombre);
    }
  }
}

// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const soloDeterministas = args.includes("--deterministicos");
  const soloLlm = args.includes("--llm");

  console.log("EVALS DETERMINISTAS (sin LLM, sin red)");
  evalsDeterministas();

  if (!soloDeterministas) {
    console.log("\n\nEVALS END-TO-END CON LLM (requiere MINIMAX_API_KEY)");
    await evalsLlm();
  } else if (soloLlm) {
    console.log("\n(deterministas omitidos por --llm)");
  }

  const total = ok + fallos;
  console.log(`\nTOTAL: ${ok}/${total}`);
  if (fallos > 0) {
    console.log(`\nFallos: ${detalleFallos.join(", ")}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
