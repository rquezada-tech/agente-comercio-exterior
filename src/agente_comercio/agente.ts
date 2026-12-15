/**
 * Agente ReAct + Reflexion sobre datos de comercio exterior chileno.
 *
 * PATRON DE ARQUITECTURA: ReAct (Yao et al., 2022) + Reflexion (Shinn et al.,
 * 2023). Es deliberadamente el contrario del patron del proyecto
 * `agente-fito-sag` ("el modelo propone, el codigo decide"). Aqui:
 *
 *   1. REACT: el modelo RAZONA (Thought), decide una ACCION (tool call),
 *      observa el RESULTADO, y repite. El codigo solo entrega hechos y NUNCA
 *      evalua la calidad de la respuesta.
 *   2. REFLEXION: cuando el agente produce una respuesta final, un segundo
 *      passage del mismo modelo la CRITICA con las herramientas como evidencia.
 *      Si la critica detecta problemas, el agente vuelve al loop con la
 *      critica como contexto y reintenta (tope de rondas de reflexion).
 *   3. APROBACION HUMANA: si tras todas las rondas subsiste un problema
 *      critico, el resultado queda marcado para revision humana. El agente
 *      nunca "aprueba" un analisis por si mismo.
 *
 * La diferencia de fondo: en el patron "el codigo decide", las reglas viven
 * en el codigo. Aqui las reglas viven en el PROMPT del modelo, y el codigo
 * aporta la evidencia y la trazabilidad.
 */

import {
  chat,
  MODELOS,
  type HerramientaOpenAI,
  type Mensaje,
  type RespuestaModelo,
  type Ruta,
} from "./cliente_minimax.ts";
import { ComercioExterior } from "./tools/datos.ts";
import {
  analizarExportaciones,
  buscarAcuerdo,
  listarAcuerdos,
  topPaises,
  topProductos,
} from "./tools/consultas.ts";

// ---------------------------------------------------------------------------
// Definicion de herramientas
// ---------------------------------------------------------------------------

export interface Herramienta {
  nombre: string;
  descripcion: string;
  parametros: Record<string, unknown>;
  /** Firma OpenAI para la API. */
  esquema(): HerramientaOpenAI;
  /** Ejecuta la herramienta. Determinista: no hay LLM aqui. */
  ejecutar(args: Record<string, unknown>, datos: ComercioExterior): unknown;
}

const str = (desc: string) => ({ type: "string", description: desc });

export const HERRAMIENTAS: Herramienta[] = [
  {
    nombre: "analizar_exportaciones",
    descripcion:
      "Analiza las exportaciones chilenas que cumplen un filtro y devuelve volumen, " +
      "USD FOB, precio unitario promedio, regiones de origen y tendencia entre meses. " +
      "Usar para preguntas sobre 'como va X', 'cuanto exporto', 'a que precio vendo'.",
    parametros: {
      type: "object",
      properties: {
        producto: str("Producto a consultar, en palabras naturales (ej: 'vino tinto', 'cobre')"),
        paisDestino: str("Pais o grupo de destino (ej: 'China', 'ASEAN', 'Estados Unidos')"),
        regionOrigen: str("Region de origen (ej: 'O'Higgins', 'Antofagasta')"),
        anio: { type: "integer", description: "Anio de analisis. Por defecto, el mas reciente con datos." },
        codigoProducto: str("Codigo de producto arancelario (opcional, si se conoce)"),
      },
    },
    esquema() {
      return {
        type: "function",
        function: {
          name: this.nombre,
          description: this.descripcion,
          parameters: this.parametros,
        },
      };
    },
    ejecutar(args, datos) {
      const filtro = {
        producto: args["producto"] ? String(args["producto"]) : undefined,
        paisDestino: args["paisDestino"] ? String(args["paisDestino"]) : undefined,
        regionOrigen: args["regionOrigen"] ? String(args["regionOrigen"]) : undefined,
        anio: args["anio"] != null ? Number(args["anio"]) : undefined,
        codigoProducto: args["codigoProducto"] ? String(args["codigoProducto"]) : undefined,
      };
      const resumen = analizarExportaciones(datos, filtro);
      if (!resumen) {
        return {
          encontrado: false,
          mensaje:
            "No hay registros que cumplan el filtro. Sugerí relajar el filtro o verificar el nombre del producto.",
          filtros: filtro,
        };
      }
      return { encontrado: true, ...resumen };
    },
  },
  {
    nombre: "top_productos",
    descripcion:
      "Lista los productos mas exportados que cumplen un filtro, ordenados por USD FOB. " +
      "Usar para 'que exporta mas', 'cuales son los principales productos', 'top 10 de'.",
    parametros: {
      type: "object",
      properties: {
        producto: str("Filtro opcional por producto"),
        paisDestino: str("Filtro opcional por pais destino"),
        regionOrigen: str("Filtro opcional por region de origen"),
        anio: { type: "integer", description: "Anio de analisis" },
        limite: { type: "integer", description: "Cuantos productos devolver (por defecto 8)" },
      },
    },
    esquema() {
      return {
        type: "function",
        function: {
          name: this.nombre,
          description: this.descripcion,
          parameters: this.parametros,
        },
      };
    },
    ejecutar(args, datos) {
      const productos = topProductos(
        datos,
        {
          producto: args["producto"] ? String(args["producto"]) : undefined,
          paisDestino: args["paisDestino"] ? String(args["paisDestino"]) : undefined,
          regionOrigen: args["regionOrigen"] ? String(args["regionOrigen"]) : undefined,
          anio: args["anio"] != null ? Number(args["anio"]) : undefined,
        },
        args["limite"] != null ? Number(args["limite"]) : 8,
      );
      return { encontrados: productos.length, productos };
    },
  },
  {
    nombre: "top_paises",
    descripcion:
      "Lista los paises destino principales que cumplen un filtro, ordenados por USD FOB. " +
      "Usar para 'a que paises exporto', 'cual es mi principal mercado', 'destinos principales'.",
    parametros: {
      type: "object",
      properties: {
        producto: str("Filtro opcional por producto"),
        regionOrigen: str("Filtro opcional por region de origen"),
        anio: { type: "integer", description: "Anio de analisis" },
        limite: { type: "integer", description: "Cuantos paises devolver (por defecto 8)" },
      },
    },
    esquema() {
      return {
        type: "function",
        function: {
          name: this.nombre,
          description: this.descripcion,
          parameters: this.parametros,
        },
      };
    },
    ejecutar(args, datos) {
      const paises = topPaises(
        datos,
        {
          producto: args["producto"] ? String(args["producto"]) : undefined,
          regionOrigen: args["regionOrigen"] ? String(args["regionOrigen"]) : undefined,
          anio: args["anio"] != null ? Number(args["anio"]) : undefined,
        },
        args["limite"] != null ? Number(args["limite"]) : 8,
      );
      return { encontrados: paises.length, paises };
    },
  },
  {
    nombre: "buscar_acuerdo_comercial",
    descripcion:
      "Determina si hay un acuerdo comercial vigente entre Chile y el pais destino, " +
      "y cual es (tratado, fecha de firma, entrada en vigencia). " +
      "Usar SIEMPRE antes de afirmar sobre arancel preferencial o arancel 0%: " +
      "es la unica fuente disponible para afirmar que existe un acuerdo.",
    parametros: {
      type: "object",
      properties: {
        paisDestino: str("Pais destino a consultar (ej: 'China', 'Corea del Sur', 'Japon')"),
      },
    },
    esquema() {
      return {
        type: "function",
        function: {
          name: this.nombre,
          description: this.descripcion,
          parameters: this.parametros,
        },
      };
    },
    ejecutar(args, datos) {
      const pais = String(args["paisDestino"] ?? "");
      const r = buscarAcuerdo(datos, pais);
      if (r.encontrado) {
        return {
          encontrado: true,
          pais: r.acuerdo!.pais,
          tipo: r.acuerdo!.tipo,
          fechaFirma: r.acuerdo!.fechaFirma,
          entradaEnVigencia: r.acuerdo!.entradaEnVigencia,
          publicacionDiarioOficial: r.acuerdo!.publicacionDiarioOficial,
        };
      }
      return {
        encontrado: false,
        paisConsultado: pais,
        candidatos: r.candidatos,
        mensaje:
          "No hay acuerdo comercial registrado con ese pais en la fuente oficial. " +
          "No se debe afirmar arancel preferencial.",
      };
    },
  },
  {
    nombre: "listar_acuerdos_comerciales",
    descripcion:
      "Lista los acuerdos comerciales vigentes de Chile, con el tipo de acuerdo y " +
      "su fecha de entrada en vigencia. Usar para 'con que paises hay acuerdo'.",
    parametros: {
      type: "object",
      properties: {
        filtro: str("Filtro opcional por pais o tipo de acuerdo"),
      },
    },
    esquema() {
      return {
        type: "function",
        function: {
          name: this.nombre,
          description: this.descripcion,
          parameters: this.parametros,
        },
      };
    },
    ejecutar(args, datos) {
      const acuerdos = listarAcuerdos(datos, String(args["filtro"] ?? ""));
      return { total: acuerdos.length, acuerdos };
    },
  },
  {
    nombre: "estado_datos",
    descripcion:
      "Devuelve el estado del snapshot de datos: anios disponibles, cuantos registros, " +
      "cuantos productos, paises y regiones hay, y hasta que mes llega cada anio. " +
      "Usar cuando el usuario pregunte por el alcance de los datos o antes de afirmar " +
      "que un anio esta completo.",
    parametros: { type: "object", properties: {} },
    esquema() {
      return {
        type: "function",
        function: {
          name: this.nombre,
          description: this.descripcion,
          parameters: this.parametros,
        },
      };
    },
    ejecutar(_args, datos) {
      return datos.meta;
    },
  },
];

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

const SISTEMA_REACT = `Eres un analista de comercio exterior de Chile. Tu trabajo es responder preguntas sobre exportaciones chilenas usando UNICAMENTE las herramientas disponibles.

PROTOCOLO ReAct (seguilo paso a paso, en orden):

1. RAZONA (Thought): antes de actuar, piensa explicitamente que falta saber. Escribe tu razonamiento en el campo de razonamiento.
2. ACTUA (Action): elige UNA herramienta y sus argumentos. No adivines cifras.
3. OBSERVA (Observation): lees el resultado de la herramienta.
4. REPITE: si te falta informacion, vuelve al paso 1 con una herramienta distinta. Si ya tienes lo necesario, pasa a RESPUESTA.

REGLAS DURAS:
- NUNCA inventes una cifra, un producto, un pais o un acuerdo. Todo lo que afirmes debe venir de una observacion de herramienta.
- Si una herramienta no encuentra lo que buscabas, ajusta el filtro y vuelve a intentarlo UNA vez. Si tampoco aparece, dilo explicitamente.
- Para afirmar sobre arancel preferencial, DEBES consultar buscar_acuerdo_comercial. Si no hay acuerdo registrado, dilo con esas palabras.
- El snapshot tiene datos hasta un mes dado del anio en curso. Si el usuario pregunta por un anio o mes sin datos, dilo.
- Si el usuario pregunta algo que NO tiene relacion con exportaciones chilenas, acuerdos comerciales o datos de la Aduana, dilo con claridad y no inventes.

FORMATO DE RESPUESTA FINAL (obligatorio, en espanol):
Cuando tengas suficiente informacion, responde con un bloque JSON y nada mas:

{
  "respuesta": "la respuesta en espanol, en 2-5 frases, citando las cifras clave",
  "evidencia": [
    {"afirmacion": "cada afirmacion cuantitativa que hiciste", "dato": "la cifra exacta y su unidad", "fuente": "nombre de la herramienta"}
  ],
  "acuerdos_aplicables": [
    {"pais": "pais", "acuerdo": "tipo de acuerdo", "vigencia": "fecha"}
  ],
  "datos_no_disponibles": ["lo que no se pudo verificar con las herramientas"],
  "confianza": "alta | media | baja",
  "requiere_revision_humana": true | false
}

reglas del JSON:
- "evidencia" debe listar SOLO cifras que aparecieron literalmente en alguna observacion.
- "datos_no_disponibles" va vacio [] solo si no te faltó nada.
- "confianza" es "baja" si tuviste que relajar filtros o si alguna herramienta no encontro lo que buscabas.
- "requiere_revision_humana" es true si afirmaste algo sobre aranceles,eneficios tributarios o normativa, o si te faltaron datos.`;

const SISTEMA_REFLEXION = `Eres un revisor critico de analisis de comercio exterior. Tu unico trabajo es detectar problemas en una respuesta dada.

Recibes:
- La PREGUNTA del usuario.
- La RESPUESTA propuesta por otro agente.
- La EVIDENCIA (salidas literales de las herramientas que el agente consulto).

Revisa la respuesta y reporta UNICAMENTE problemas reales:

1. AFIRMACIONES SIN RESPALDO: toda cifra de la respuesta que NO aparece en la evidencia.
2. INFERENCIAS EXCESIVAS: conclusiones que la evidencia no sostiene (ej: atribuir causalidad, proyectar tendencias).
3. OMISIONES RELEVANTES: informacion disponible en la evidencia que el agente no uso y que era pertinente a la pregunta.
4. ERRORES DE ALCANCE: afirmar mas de lo que los datos cubren (ej: decir 'el anio completo' cuando los datos llegan a junio).
5. AFIRMACIONES NORMATIVAS SIN FUENTE: cualquier afirmacion sobre arancel, acuerdo o norma sin el respaldo de buscar_acuerdo_comercial.

IMPORTANTE:
- No sugieras estilo, redaccion ni tono. Solo problemas de contenido.
- No marques como problema algo que la evidencia SI respalda.
- Si la respuesta es solida, devuelve el array vacio. No inventes problemas.

Responde SOLO con este JSON, sin texto adicional:
{
  "problemas": [
    {
      "tipo": "afirmacion_sin_respaldo | inferencia_excesiva | omision | error_de_alcance | afirmacion_normativa_sin_fuente",
      "descripcion": "que esta mal, quoting la parte exacta de la respuesta",
      "correccion": "como deberia decirse, o que dato falta"
    }
  ],
  "veredicto": "aprobado | requiere_correccion"
}`;

// ---------------------------------------------------------------------------
// Parser de JSON (robusto: el razonamiento puede traer bloques intermedios)
// ---------------------------------------------------------------------------

/**
 * Extrae el ULTIMO objeto JSON balanceado del texto.
 * El modelo de razonamiento puede emitir varios bloques JSON a lo largo de su
 * razonamiento; el que vale es el final.
 */
export function extraerJson<T = unknown>(texto: string): T | null {
  if (!texto) return null;

  let mejor: T | null = null;
  let profundidad = 0;
  let inicio = -1;
  let enCadena = false;
  let escapado = false;

  for (let i = 0; i < texto.length; i++) {
    const c = texto[i]!;

    if (enCadena) {
      if (escapado) escapado = false;
      else if (c === "\\") escapado = true;
      else if (c === '"') enCadena = false;
      continue;
    }

    if (c === '"') {
      enCadena = true;
      continue;
    }

    if (c === "{") {
      if (profundidad === 0) inicio = i;
      profundidad++;
    } else if (c === "}") {
      profundidad--;
      if (profundidad === 0 && inicio >= 0) {
        const trozo = texto.slice(inicio, i + 1);
        try {
          const parseado = JSON.parse(trozo) as T;
          if (parseado && typeof parseado === "object") mejor = parseado;
        } catch {
          // bloque invalido: se ignora y se busca el siguiente
        }
        inicio = -1;
      }
      if (profundidad < 0) profundidad = 0;
    }
  }
  return mejor;
}

// ---------------------------------------------------------------------------
// Tipos de salida
// ---------------------------------------------------------------------------

export interface TrazaPaso {
  paso: number;
  tipo: "razonamiento" | "tool_call" | "observacion" | "respuesta" | "reflexion";
  contenido: string;
  herramienta?: string;
  argumentos?: Record<string, unknown>;
  duracionMs?: number;
}

export interface RespuestaFinal {
  respuesta: string;
  evidencia: Array<{ afirmacion: string; dato: string; fuente: string }>;
  acuerdos_aplicables: Array<{ pais: string; acuerdo: string; vigencia: string }>;
  datos_no_disponibles: string[];
  confianza: Confianza;
  requiere_revision_humana: boolean;
}

export interface ResultadoAgente {
  estado: "CONCRETADO" | "REVISADO" | "REQUIERE_REVISION_HUMANA" | "ERROR";
  respuesta: RespuestaFinal | null;
  rondasReflexion: number;
  problemasDetectados: Array<{ tipo: string; descripcion: string; correccion: string }>;
  traza: TrazaPaso[];
  uso: { promptTokens: number; completionTokens: number; totalTokens: number };
  herramientasUsadas: string[];
}

// ---------------------------------------------------------------------------
// Agente
// ---------------------------------------------------------------------------

export interface OpcionesAgente {
  modelo?: string;
  ruta?: Ruta;
  apiKey?: string;
  maxIteraciones?: number;
  maxRondasReflexion?: number;
  maxTokens?: number;
  temperatura?: number;
  timeout?: number;
  datos?: ComercioExterior;
}

export class AgenteComercio {
  private readonly datos: ComercioExterior;
  private readonly opciones: Required<Omit<OpcionesAgente, "datos" | "apiKey">> & {
    apiKey?: string;
  };

  constructor(opciones: OpcionesAgente = {}) {
    this.datos = opciones.datos ?? ComercioExterior.cargar();
    this.opciones = {
      modelo: opciones.modelo ?? MODELOS.M4,
      ruta: opciones.ruta ?? "openai",
      maxIteraciones: opciones.maxIteraciones ?? 8,
      maxRondasReflexion: opciones.maxRondasReflexion ?? 2,
      maxTokens: opciones.maxTokens ?? 8192,
      temperatura: opciones.temperatura ?? 0.2,
      timeout: opciones.timeout ?? 180_000,
      apiKey: opciones.apiKey,
    };
  }

  /** Ejecuta el ciclo ReAct y luego las rondas de Reflexion. */
  async ejecutar(consulta: string): Promise<ResultadoAgente> {
    const traza: TrazaPaso[] = [];
    const herramientasUsadas: string[] = [];
    let uso = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

    const historial: Mensaje[] = [{ role: "user", content: consulta }];
    const esquemas = HERRAMIENTAS.map((h) => h.esquema());

    let paso = 0;
    let respuestaCruda: RespuestaFinal | null = null;
    let limiteAlcanzado = false;

    // ---------------- FASE 1: ReAct ----------------
    for (let i = 0; i < this.opciones.maxIteraciones; i++) {
      paso++;
      const t0 = Date.now();
      const r: RespuestaModelo = await chat({
        prompt: consulta,
        mensajes: historial,
        tools: esquemas,
        sistema: SISTEMA_REACT,
        modelo: this.opciones.modelo,
        apiKey: this.opciones.apiKey,
        ruta: this.opciones.ruta,
        maxTokens: this.opciones.maxTokens,
        temperatura: this.opciones.temperatura,
        timeout: this.opciones.timeout,
      });
      uso = sumarUso(uso, r.uso);

      if (r.razonamiento.trim()) {
        traza.push({
          paso,
          tipo: "razonamiento",
          contenido: r.razonamiento.trim(),
          duracionMs: Date.now() - t0,
        });
      }

      if (r.toolCalls.length === 0) {
        const parseado = extraerJson<RespuestaFinal>(r.texto);
        if (parseado && typeof parseado.respuesta === "string") {
          respuestaCruda = normalizarRespuesta(parseado);
          traza.push({
            paso,
            tipo: "respuesta",
            contenido: respuestaCruda.respuesta,
            duracionMs: Date.now() - t0,
          });
          break;
        }
        // respuesta sin JSON utilizable: se repregunta pidiendo el bloque
        historial.push({ role: "assistant", content: r.texto || "(sin contenido)" });
        historial.push({
          role: "user",
          content:
            "Tu respuesta no venue en el formato JSON requerido. Responde SOLO con el " +
            "objeto JSON completo, sin texto antes ni despues.",
        });
        continue;
      }

      // Ejecuta las tool calls y agrega las observaciones.
      //
      // REGLA DE LA API: cada mensaje `tool` debe ir precedido por un mensaje
      // `assistant` que declare los `tool_calls` con el MISMO id. Si una
      // iteracion produce varias tool calls, hay UN solo mensaje assistant
      // con todas, seguido de un mensaje tool por cada llamada, en orden.
      const mensajeAssistant: Mensaje = {
        role: "assistant",
        content: r.texto || "",
        tool_calls: r.toolCallsCrudos ?? r.toolCalls.map((c) => ({
          id: c.id,
          type: "function" as const,
          function: { name: c.nombre, arguments: JSON.stringify(c.argumentos) },
        })),
      };
      historial.push(mensajeAssistant);

      for (const tc of r.toolCalls) {
        const herramienta = HERRAMIENTAS.find((h) => h.nombre === tc.nombre);
        if (!herramienta) {
          historial.push({
            role: "tool",
            tool_call_id: tc.id,
            name: tc.nombre,
            content: `Herramienta desconocida: ${tc.nombre}. Disponibles: ${HERRAMIENTAS.map((h) => h.nombre).join(", ")}`,
          });
          continue;
        }
        herramientasUsadas.push(tc.nombre);

        let resultado: unknown;
        let error: string | null = null;
        try {
          resultado = herramienta.ejecutar(tc.argumentos, this.datos);
        } catch (err) {
          error = String(err);
          resultado = { error };
        }

        const contenido = JSON.stringify(resultado);
        traza.push({
          paso,
          tipo: "tool_call",
          herramienta: tc.nombre,
          argumentos: tc.argumentos,
          contenido: `-> ${contenido.slice(0, 400)}`,
          duracionMs: Date.now() - t0,
        });

        historial.push({
          role: "tool",
          tool_call_id: tc.id,
          name: tc.nombre,
          content: error ? `ERROR: ${error}` : contenido,
        });
      }
      // evita que el historial crezca sin limite con el ultimo assistant
      if (historial.length > 40) {
        historial.splice(0, historial.length - 40);
      }
    }

    if (!respuestaCruda) {
      limiteAlcanzado = true;
      traza.push({
        paso: ++paso,
        tipo: "respuesta",
        contenido:
          `Se alcanzo el limite de ${this.opciones.maxIteraciones} iteraciones sin obtener ` +
          "una respuesta final valida.",
      });
    }

    // ---------------- FASE 2: Reflexion ----------------
    let problemas: ResultadoAgente["problemasDetectados"] = [];
    let rondasReflexion = 0;

    if (respuestaCruda) {
      for (let ronda = 0; ronda < this.opciones.maxRondasReflexion; ronda++) {
        rondasReflexion++;
        const t0 = Date.now();
        const r = await this.reflexionar(consulta, respuestaCruda, historial);
        uso = sumarUso(uso, r.uso);

        const veredicto = extraerJson<{
          problemas?: Array<{ tipo: string; descripcion: string; correccion: string }>;
          veredicto?: string;
        }>(r.texto);

        const encontrados = (veredicto?.problemas ?? []).filter(
          (p) => p && (p.descripcion || p.tipo),
        );

        traza.push({
          paso: ++paso,
          tipo: "reflexion",
          contenido:
            encontrados.length === 0
              ? "Sin problemas detectados."
              : encontrados.map((p) => `[${p.tipo}] ${p.descripcion}`).join(" | "),
          duracionMs: Date.now() - t0,
        });

        if (encontrados.length === 0) {
          problemas = [];
          break;
        }

        problemas = encontrados;

        // Reintento: el agente recibe la critica y vuelve a trabajar
        const reintento = await chat({
          prompt: `La revision critics (Reflexion) detecto estos problemas en tu respuesta:

${encontrados.map((p, i) => `${i + 1}. [${p.tipo}] ${p.descripcion}\n   Correccion sugerida: ${p.correccion}`).join("\n")}

Vuelve a responder la pregunta original corrigiendo esos problemas. Usa las herramientas que necesites para verificar. Responde SOLO con el objeto JSON en el formato indicado.`,
          tools: esquemas,
          sistema: SISTEMA_REACT,
          modelo: this.opciones.modelo,
          apiKey: this.opciones.apiKey,
          ruta: this.opciones.ruta,
          maxTokens: this.opciones.maxTokens,
          temperatura: this.opciones.temperatura,
          timeout: this.opciones.timeout,
        });
        uso = sumarUso(uso, reintento.uso);

        const corregida = extraerJson<RespuestaFinal>(reintento.texto);
        if (!corregida || typeof corregida.respuesta !== "string") {
          traza.push({
            paso: ++paso,
            tipo: "respuesta",
            contenido: "El reintento tras reflexion no devolvio JSON valido. Se conserva la respuesta original.",
          });
          break;
        }
        respuestaCruda = normalizarRespuesta(corregida);
        traza.push({
          paso: ++paso,
          tipo: "respuesta",
          contenido: respuestaCruda.respuesta,
        });
      }
    }

    // ---------------- Veredicto ----------------
    const requiereRevision =
      !respuestaCruda ||
      respuestaCruda.requiere_revision_humana ||
      respuestaCruda.confianza === "baja" ||
      problemas.length > 0;

    const estado: ResultadoAgente["estado"] = !respuestaCruda
      ? "ERROR"
      : problemas.length > 0
        ? "REQUIERE_REVISION_HUMANA"
        : requiereRevision
          ? "REVISADO"
          : "CONCRETADO";

    return {
      estado,
      respuesta: respuestaCruda,
      rondasReflexion,
      problemasDetectados: problemas,
      traza,
      uso,
      herramientasUsadas: [...new Set(herramientasUsadas)],
    };
  }

  /** Invoca al revisor critico. */
  private async reflexionar(
    consulta: string,
    respuesta: RespuestaFinal,
    historial: Mensaje[],
  ): Promise<RespuestaModelo> {
    const evidencia = historial
      .filter((m) => m.role === "tool")
      .map((m) => `[${m.name ?? "herramienta"}] ${m.content}`)
      .join("\n");

    return chat({
      prompt: `PREGUNTA DEL USUARIO:
${consulta}

RESPUESTA PROPUESTA:
${JSON.stringify(respuesta, null, 2)}

EVIDENCIA RECOPILADA (salidas literales de las herramientas):
${evidencia || "(no se registraron observaciones de herramientas)"}`,
      sistema: SISTEMA_REFLEXION,
      modelo: this.opciones.modelo,
      apiKey: this.opciones.apiKey,
      ruta: this.opciones.ruta,
      maxTokens: 2048,
      temperatura: 0.0,
      timeout: this.opciones.timeout,
    });
  }
}

function sumarUso(
  a: { promptTokens: number; completionTokens: number; totalTokens: number },
  b: { promptTokens?: number; completionTokens?: number; totalTokens?: number },
) {
  return {
    promptTokens: a.promptTokens + (b.promptTokens ?? 0),
    completionTokens: a.completionTokens + (b.completionTokens ?? 0),
    totalTokens: a.totalTokens + (b.totalTokens ?? 0),
  };
}

/** Tipo de confianza valido. */
export type Confianza = "alta" | "media" | "baja";

const CONFIANZAS_VALIDAS: string[] = ["alta", "media", "baja"];

/** Indica si el valor es una confianza valida. */
export function esConfianzaValida(valor: unknown): valor is Confianza {
  return typeof valor === "string" && CONFIANZAS_VALIDAS.includes(valor);
}

/** Normaliza y valida la forma del JSON de respuesta final. */
export function normalizarRespuesta(r: RespuestaFinal): RespuestaFinal {
  return {
    respuesta: String(r.respuesta ?? ""),
    evidencia: Array.isArray(r.evidencia)
      ? r.evidencia.map((e) => ({
          afirmacion: String(e?.afirmacion ?? ""),
          dato: String(e?.dato ?? ""),
          fuente: String(e?.fuente ?? ""),
        }))
      : [],
    acuerdos_aplicables: Array.isArray(r.acuerdos_aplicables)
      ? r.acuerdos_aplicables.map((a) => ({
          pais: String(a?.pais ?? ""),
          acuerdo: String(a?.acuerdo ?? ""),
          vigencia: String(a?.vigencia ?? ""),
        }))
      : [],
    datos_no_disponibles: Array.isArray(r.datos_no_disponibles)
      ? r.datos_no_disponibles.map((d) => String(d))
      : [],
    confianza: esConfianzaValida(r.confianza) ? r.confianza : "baja",
    requiere_revision_humana: Boolean(r.requiere_revision_humana),
  };
}
