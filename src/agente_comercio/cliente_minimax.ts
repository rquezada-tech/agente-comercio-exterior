/**
 * Cliente MiniMax con tool use (function calling).
 *
 * Dos rutas soportadas, ambas probadas contra la API real:
 *
 * - `api.minimax.io/v1/chat/completions`   -> ruta OpenAI-compatible
 * - `api.minimax.io/anthropic/v1/messages` -> ruta Anthropic-compatible
 *
 * La ruta OpenAI-compatible es la que se usa por defecto porque expone
 * `tools` (function calling) de forma nativa.
 */

export const OPENAI_BASE = "https://api.minimax.io/v1";
export const ANTHROPIC_BASE = "https://api.minimax.io/anthropic";

export type ModeloId = "M4" | "M3" | "FLASH";

export const MODELOS: Record<ModeloId, string> = {
  M4: "MiniMax-M4",
  M3: "MiniMax-M3",
  FLASH: "MiniMax-M3.1-Flash",
};
export type Ruta = "openai" | "anthropic";

export class ErrorMinimax extends Error {
  readonly estado?: number;
  constructor(mensaje: string, estado?: number) {
    super(mensaje);
    this.name = "ErrorMinimax";
    this.estado = estado;
  }
}

/** Tool call normalizada entre las dos rutas. */
export interface ToolCall {
  id: string;
  nombre: string;
  argumentos: Record<string, unknown>;
}

/** Respuesta normalizada entre las dos rutas. */
export interface RespuestaModelo {
  texto: string;
  /** Tool calls en el formato crudo que espera la API (para el historial). */
  toolCallsCrudos?: Mensaje["tool_calls"];
  /**
   * Razonamiento del modelo, cuando el modelo es de razonamiento (M3/M4).
   * En el patron ReAct esto es el "Thought": queda en la traza para que el
   * usuario vea por que el agente eligio cada herramienta.
   */
  razonamiento: string;
  toolCalls: ToolCall[];
  uso: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
}

export interface OpcionesChat {
  prompt: string;
  tools?: HerramientaOpenAI[];
  modelo?: string;
  sistema?: string;
  apiKey?: string;
  ruta?: Ruta;
  maxTokens?: number;
  temperatura?: number;
  timeout?: number;
  /** Historial de la conversación (ruta OpenAI). */
  mensajes?: Mensaje[];
}

export interface HerramientaOpenAI {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface Mensaje {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_call_id?: string;
  name?: string;
  /**
   * Tool calls del mensaje assistant. OBLIGATORIO cuando el mensaje es la
   * respuesta a una tool call: la API rechaza el `tool_call_id` si el mensaje
   * assistant previo no trae el `tool_calls` con el mismo `id`.
   */
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
}

function apiKey(explicita?: string): string {
  const key = (explicita ?? process.env["MINIMAX_API_KEY"] ?? "").trim();
  if (!key) {
    throw new ErrorMinimax(
      "Falta MINIMAX_API_KEY. Exportarla en el entorno o pasarla como argumento.",
    );
  }
  return key;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Reintenta con backoff exponencial ante 429/5xx. */
async function reintentar<T>(
  fn: () => Promise<T>,
  intentos = 3,
  esperaBase = 1500,
): Promise<T> {
  let ultimo: unknown;
  for (let i = 0; i < intentos; i++) {
    try {
      return await fn();
    } catch (err) {
      ultimo = err;
      const estado = err instanceof ErrorMinimax ? err.estado : undefined;
      const reintentable =
        estado === undefined || [429, 500, 502, 503, 504].includes(estado);
      if (!reintentable || i === intentos - 1) {
        if (err instanceof ErrorMinimax) throw err;
        throw new ErrorMinimax(`MiniMax: error de red (${String(err)})`);
      }
      await sleep(esperaBase * 2 ** i);
    }
  }
  throw new ErrorMinimax(`MiniMax: fallo tras ${intentos} intentos: ${String(ultimo)}`);
}

/** Llama a MiniMax y normaliza la respuesta. */
export async function chat(opciones: OpcionesChat): Promise<RespuestaModelo> {
  const key = apiKey(opciones.apiKey);
  const modelo = opciones.modelo ?? MODELOS.M4;
  const ruta = opciones.ruta ?? "openai";

  if (ruta === "anthropic") {
    return chatAnthropic({ ...opciones, modelo, apiKey: key });
  }
  return chatOpenai({ ...opciones, modelo, apiKey: key });
}

interface Base extends Omit<OpcionesChat, "apiKey" | "modelo"> {
  modelo: string;
  apiKey: string;
}

async function chatOpenai(op: Base): Promise<RespuestaModelo> {
  const mensajes: Mensaje[] = [];
  if (op.sistema) mensajes.push({ role: "system", content: op.sistema });
  if (op.mensajes && op.mensajes.length > 0) {
    mensajes.push(...op.mensajes);
  } else {
    mensajes.push({ role: "user", content: op.prompt });
  }

  const payload: Record<string, unknown> = {
    model: op.modelo,
    messages: mensajes,
    max_tokens: op.maxTokens ?? 4096,
    temperature: op.temperatura ?? 0.1,
  };
  if (op.tools && op.tools.length > 0) {
    payload["tools"] = op.tools;
    payload["tool_choice"] = "auto";
  }

  const crudo = await reintentar(async () => {
    const res = await fetch(`${OPENAI_BASE}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${op.apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(op.timeout ?? 180_000),
    });
    if (!res.ok) {
      const detalle = (await res.text()).slice(0, 400);
      throw new ErrorMinimax(`MiniMax HTTP ${res.status}: ${detalle}`, res.status);
    }
    return (await res.json()) as Record<string, any>;
  });

  const choice = (crudo["choices"] as any[])?.[0] ?? {};
  const msg = (choice["message"] ?? {}) as Record<string, any>;

  // MiniMax M3/M4 son modelos de razonamiento: con prompts largos + tools, el
  // `content` puede llegar VACIO y la respuesta completa quedar en
  // `reasoning_content`. Se usa como fallback.
  const razonamiento = String(msg["reasoning_content"] ?? "");
  let texto = String(msg["content"] ?? "");
  if (!texto.trim()) {
    texto = razonamiento;
  }

  const toolCalls: ToolCall[] = (msg["tool_calls"] ?? []).map((tc: any, i: number) => ({
    id: String(tc?.id ?? `call_${i}`),
    nombre: String(tc?.function?.name ?? ""),
    argumentos: parsearArgumentos(tc?.function?.arguments),
  }));

  // Se conserva la forma cruda que espera la API para reenviarla en el
  // historial (con `arguments` como string JSON).
  const toolCallsCrudos: Mensaje["tool_calls"] = (msg["tool_calls"] ?? []).map(
    (tc: any, i: number) => ({
      id: String(tc?.id ?? `call_${i}`),
      type: "function" as const,
      function: {
        name: String(tc?.function?.name ?? ""),
        arguments:
          typeof tc?.function?.arguments === "string"
            ? tc.function.arguments
            : JSON.stringify(tc?.function?.arguments ?? {}),
      },
    }),
  );

  const uso = crudo["usage"] ?? {};
  return {
    texto,
    razonamiento,
    toolCalls,
    toolCallsCrudos,
    uso: {
      promptTokens: uso["prompt_tokens"],
      completionTokens: uso["completion_tokens"],
      totalTokens: uso["total_tokens"],
    },
  };
}

async function chatAnthropic(op: Base): Promise<RespuestaModelo> {
  const mensajes: any[] = [];
  if (op.mensajes && op.mensajes.length > 0) {
    for (const m of op.mensajes) {
      mensajes.push({ role: m.role === "assistant" ? "assistant" : "user", content: m.content });
    }
  } else {
    mensajes.push({ role: "user", content: op.prompt });
  }

  const payload: Record<string, unknown> = {
    model: op.modelo,
    max_tokens: op.maxTokens ?? 4096,
    temperature: op.temperatura ?? 0.1,
    messages: mensajes,
  };
  if (op.sistema) payload["system"] = op.sistema;

  const crudo = await reintentar(async () => {
    const res = await fetch(`${ANTHROPIC_BASE}/v1/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": op.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(op.timeout ?? 180_000),
    });
    if (!res.ok) {
      const detalle = (await res.text()).slice(0, 400);
      throw new ErrorMinimax(`MiniMax HTTP ${res.status}: ${detalle}`, res.status);
    }
    return (await res.json()) as Record<string, any>;
  });

  const partes = (crudo["content"] ?? []) as any[];
  const texto = partes
    .filter((p) => p?.type === "text")
    .map((p) => String(p["text"] ?? ""))
    .join("");

  const toolCalls: ToolCall[] = partes
    .filter((p) => p?.type === "tool_use")
    .map((p, i) => ({
      id: String(p?.id ?? `call_${i}`),
      nombre: String(p?.name ?? ""),
      argumentos: (p?.input ?? {}) as Record<string, unknown>,
    }));

  const uso = crudo["usage"] ?? {};
  return {
    texto,
    razonamiento: "",
    toolCalls,
    uso: {
      promptTokens: uso["input_tokens"],
      completionTokens: uso["output_tokens"],
      totalTokens:
        (uso["input_tokens"] ?? 0) + (uso["output_tokens"] ?? 0) || undefined,
    },
  };
}

/** `arguments` puede venir como string JSON o ya como objeto. */
function parsearArgumentos(bruto: unknown): Record<string, unknown> {
  if (bruto == null) return {};
  if (typeof bruto === "object") return bruto as Record<string, unknown>;
  try {
    const parseado = JSON.parse(String(bruto));
    return typeof parseado === "object" && parseado !== null
      ? (parseado as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
