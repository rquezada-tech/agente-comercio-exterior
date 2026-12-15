#!/usr/bin/env node
/**
 * CLI del agente de comercio exterior.
 *
 *   consultar "<pregunta>"   ejecuta el agente (ReAct + Reflexion)
 *   datos                    estado del snapshot de datos
 *   acuerdo "<pais>"         busca el acuerdo comercial vigente
 *   top-productos            productos mas exportados
 */

import { AgenteComercio } from "./agente.ts";
import { MODELOS } from "./cliente_minimax.ts";
import { ComercioExterior } from "./tools/datos.ts";
import { buscarAcuerdo, topProductos } from "./tools/consultas.ts";

function parsearArgs(argv: string[]): { cmd: string; args: string[]; flags: Record<string, string> } {
  const [cmd = "ayuda", ...rest] = argv;
  const flags: Record<string, string> = {};
  const posicionales: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a.startsWith("--")) {
      const clave = a.slice(2);
      const siguiente = rest[i + 1];
      if (siguiente && !siguiente.startsWith("--")) {
        flags[clave] = siguiente;
        i++;
      } else {
        flags[clave] = "true";
      }
    } else {
      posicionales.push(a);
    }
  }
  return { cmd, args: posicionales, flags };
}

function imprimirUso(): void {
  console.log(`
Agente de comercio exterior de Chile (demo educativa, no esta en produccion).

USO:
  agente-comercio consultar "<pregunta>" [opciones]
  agente-comercio datos
  agente-comercio acuerdo "<pais>"
  agente-comercio top-productos [opciones]

OPCIONES DE "consultar":
  --modelo <id>        ${Object.values(MODELOS).join(" | ")}   (por defecto ${MODELOS.M4})
  --ruta <ruta>        openai | anthropic
  --max-iteraciones <n>
  --max-rondas <n>     rondas de reflexion
  --temperatura <f>
  --timeout <ms>
  --verbose            muestra la traza completa de razonamiento y herramientas

EJEMPLOS:
  agente-comercio consultar "A que paises exporto vino tinto desde O'Higgins?"
  agente-comercio consultar "China tiene acuerdo comercial con Chile?"
`);
}

async function main(): Promise<number> {
  const { cmd, args, flags } = parsearArgs(process.argv.slice(2));

  if (cmd === "ayuda" || cmd === "--help" || cmd === "-h") {
    imprimirUso();
    return 0;
  }

  if (cmd === "datos") {
    const d = ComercioExterior.cargar();
    console.log(
      JSON.stringify(
        {
          ...d.meta,
          acuerdosComerciales: d.acuerdos.length,
          aviso: "Proyecto de demostracion educativa. No esta en produccion.",
        },
        null,
        2,
      ),
    );
    return 0;
  }

  if (cmd === "acuerdo") {
    const pais = args.join(" ");
    if (!pais) {
      console.error("Falta el pais. Uso: agente-comercio acuerdo \"<pais>\"");
      return 2;
    }
    const d = ComercioExterior.cargar();
    console.log(JSON.stringify(buscarAcuerdo(d, pais), null, 2));
    return 0;
  }

  if (cmd === "top-productos") {
    const d = ComercioExterior.cargar();
    console.log(
      JSON.stringify(
        topProductos(
          d,
          {
            anio: flags["anio"] ? Number(flags["anio"]) : undefined,
            paisDestino: flags["pais"],
            producto: flags["producto"],
          },
          flags["limite"] ? Number(flags["limite"]) : 10,
        ),
        null,
        2,
      ),
    );
    return 0;
  }

  if (cmd === "consultar") {
    const consulta = args.join(" ");
    if (!consulta) {
      console.error("Falta la consulta. Uso: agente-comercio consultar \"<pregunta>\"");
      return 2;
    }

    const agente = new AgenteComercio({
      modelo: flags["modelo"] ?? MODELOS.M4,
      ruta: (flags["ruta"] as "openai" | "anthropic") ?? "openai",
      maxIteraciones: flags["max-iteraciones"] ? Number(flags["max-iteraciones"]) : undefined,
      maxRondasReflexion: flags["max-rondas"] ? Number(flags["max-rondas"]) : undefined,
      temperatura: flags["temperatura"] ? Number(flags["temperatura"]) : undefined,
      timeout: flags["timeout"] ? Number(flags["timeout"]) : undefined,
    });

    const resultado = await agente.ejecutar(consulta);

    if (flags["verbose"]) {
      console.log("\n=== TRAZA ===");
      for (const t of resultado.traza) {
        const etiqueta =
          t.tipo === "tool_call"
            ? `🔧 ${t.herramienta}(${JSON.stringify(t.argumentos ?? {})})`
            : t.tipo === "razonamiento"
              ? "🧠 razonamiento"
              : t.tipo === "observacion"
                ? "👁 observacion"
                : t.tipo === "reflexion"
                  ? "🔍 reflexion"
                  : "📝 respuesta";
        console.log(`\n[${t.paso}] ${etiqueta}`);
        console.log(t.contenido.slice(0, 700));
      }
      console.log("\n=== FIN TRAZA ===\n");
    }

    console.log(`ESTADO: ${resultado.estado}`);
    console.log(`RONDAS DE REFLEXION: ${resultado.rondasReflexion}`);
    console.log(`HERRAMIENTAS: ${resultado.herramientasUsadas.join(", ") || "(ninguna)"}`);
    console.log(`USO: ${JSON.stringify(resultado.uso)}`);

    if (resultado.respuesta) {
      const r = resultado.respuesta;
      console.log(`\nRESPUESTA:\n${r.respuesta}`);
      console.log(`\nCONFIANZA: ${r.confianza}`);
      console.log(`REQUIERE REVISION HUMANA: ${r.requiere_revision_humana ? "SI" : "NO"}`);

      if (r.evidencia.length > 0) {
        console.log("\nEVIDENCIA:");
        for (const e of r.evidencia) {
          console.log(`  - ${e.afirmacion} | ${e.dato} | via ${e.fuente}`);
        }
      }
      if (r.acuerdos_aplicables.length > 0) {
        console.log("\nACUERDOS APLICABLES:");
        for (const a of r.acuerdos_aplicables) {
          console.log(`  - ${a.pais}: ${a.acuerdo} (vigencia ${a.vigencia})`);
        }
      }
      if (r.datos_no_disponibles.length > 0) {
        console.log("\nDATOS NO DISPONIBLES:");
        for (const d of r.datos_no_disponibles) console.log(`  - ${d}`);
      }
    }

    if (resultado.problemasDetectados.length > 0) {
      console.log("\nPROBLEMAS DETECTADOS POR REFLEXION:");
      for (const p of resultado.problemasDetectados) {
        console.log(`  [${p.tipo}] ${p.descripcion}`);
        console.log(`     correccion: ${p.correccion}`);
      }
    }

    return resultado.estado === "ERROR" ? 1 : 0;
  }

  console.error(`Comando desconocido: ${cmd}`);
  imprimirUso();
  return 2;
}

main()
  .then((codigo) => process.exit(codigo))
  .catch((err) => {
    console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
