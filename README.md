# Agente Comercio Exterior Chile

> [!IMPORTANT]
> **Proyecto de demostración con fines educativos.**
> Este repositorio es un **ejemplo académico** que ilustra el patrón de
> arquitectura **ReAct + Reflexion** aplicado a datos reales de comercio
> exterior chileno. **No está en producción** y **no debe usarse para tomar
> decisiones comerciales, arancelarias ni de política exterior reales.**
> No hay soporte, garantía ni validación normativa. Ver
> [Alcance y límites](#alcance-y-límites).

Agente LLM (MiniMax) que responde preguntas sobre las **exportaciones de Chile**
usando datos oficiales de la Aduana, y que **se auto-revisa** antes de entregar
su respuesta.

Este es el **segundo** proyecto de la misma línea. El primero
([`agente-fito-sag`](https://github.com/rquezada-tech/agente-fito-sag)) usa el
patrón *"el modelo propone, el código decide"*. Este usa el patrón
**opuesto y deliberadamente distinto**: **ReAct + Reflexion**, donde el modelo
**razona, actúa, observa y se critica a sí mismo**, y el código solo entrega
hechos y trazabilidad.

---

## Índice

- [Nivel 0 — el problema](#nivel-0--el-problema)
- [Arquitectura: ReAct + Reflexion](#arquitectura-react--reflexion)
- [Cómo funciona: iteración a iteración](#cómo-funciona-iteración-a-iteración)
- [Comparación con el patrón del proyecto anterior](#comparación-con-el-patrón-del-proyecto-anterior)
- [Herramientas y datos](#herramientas-y-datos)
- [Instalación y uso](#instalación-y-uso)
- [Tests y evals](#tests-y-evals)
- [Estructura del proyecto](#estructura-del-proyecto)
- [Notas de implementación](#notas-de-implementación)
- [Alcance y límites](#alcance-y-límites)

---

## Nivel 0 — el problema

Un exportador chileno — una viña en O'Higgins, una empresa minera en
Antofagasta — necesita responder preguntas como:

> *"¿A qué países vendo más vino tinto? ¿Tengo acuerdo comercial con China?
> ¿Cuánto exporté el año pasado? ¿Mi precio unitario está bien?"*

Hoy eso significa abrir planillas, cruzar con el listado de acuerdos
vigentes, y calcular a mano. Cada pregunta repetida es la misma tarea.

El problema estructural: **la respuesta correcta depende de cruzar fuentes
distintas**, y el error más caro no es una cifra equivocada sino **afirmar
algo normativo sin respaldo** — por ejemplo, decir que hay arancel preferencial
porque "hay TLC con China", cuando lo que determina el arancel es además la
**regla de origen** y el **código arancelario específico**.

```mermaid
flowchart LR
    A["🏭 Exportador pregunta<br/>'¿a dónde vendo más vino?'"] --> B["1. Registro de exportaciones<br/><i>volumen, USD FOB, región</i>"]
    A --> C["2. Acuerdos comerciales vigentes<br/><i>26 tratados con Chile</i>"]
    A --> D["3. Arancel arancelario por código<br/><i>NO disponible en datos abiertos</i>"]
    A --> E["4. Reglas de origen<br/><i>NO disponible en datos abiertos</i>"]

    B --> F["🧠 Cruzar las fuentes<br/>a mano, en cada consulta"]
    C --> F
    D -.->|"falta"| F
    E -.->|"falta"| F

    F --> G{"¿Error humano?"}
    G -->|"Afirma arancel 0%<br/>sin verificar"| H["❌ Decisión comercial errónea"]
    G -->|"Cifra desactualizada"| H
    G -->|"No sabe que el año<br/>está incompleto"| H

    style H fill:#ffd7d7,stroke:#c0392b,stroke-width:2px
    style D fill:#fff4d6,stroke:#f39c12
    style E fill:#fff4d6,stroke:#f39c12
    style F fill:#e8f0fe,stroke:#4285f4
```

**Lo que propone este agente:** automatizar el cruce de las fuentes
**disponibles**, declarar explícitamente **qué no está disponible**, y que
toda afirmación normativa quede marcada para revisión humana.

---

## Arquitectura: ReAct + Reflexion

Este es el patrón central, y es **deliberadamente distinto** al del proyecto
anterior. La diferencia de fondo:

| | `agente-fito-sag` (proyecto 1) | `agente-comercio-exterior` (este) |
|---|---|---|
| **Patrón** | El modelo propone, el código decide | **ReAct + Reflexion** |
| **Dónde viven las reglas** | En el **código** (guardrails) | En el **prompt** del modelo |
| **Qué hace el modelo** | Redacta una propuesta | **Razona, actúa, observa y se critica** |
| **Quién evalúa** | El código, de forma determinista | **El propio modelo, en una segunda pasada** |
| **Error típico** | El modelo omite un campo → el código lo detecta | El modelo razona mal → la **reflexión** lo detecta |
| **Aprobación** | El código bloquea | El agente **marca** para revisión humana |

```mermaid
flowchart TB
    subgraph USUARIO["👤 Usuario"]
        U["Consulta en lenguaje natural"]
    end

    subgraph REACT["🔄 FASE 1 — ReAct (razonar → actuar → observar)"]
        direction TB
        P["💭 THOUGHT<br/><i>¿qué falta saber?</i>"]
        A["🎯 ACTION<br/><i>tool call</i>"]
        O["👁 OBSERVATION<br/><i>hecho crudo</i>"]
        P --> A --> O
        O -->|"¿falta información?"| P
    end

    subgraph TOOLS["🔧 Herramientas — solo hechos, sin LLM"]
        T1["analizar_exportaciones"]
        T2["top_productos"]
        T3["top_paises"]
        T4["buscar_acuerdo_comercial"]
        T5["listar_acuerdos_comerciales"]
        T6["estado_datos"]
    end

    subgraph DATOS["📂 Snapshot oficial — Aduana de Chile"]
        D1["exportaciones_2026.json<br/><i>66.942 registros</i>"]
        D2["acuerdos_comerciales.json<br/><i>26 tratados</i>"]
    end

    subgraph REFLEXION["🪞 FASE 2 — Reflexion (auto-critica)"]
        direction TB
        RES["📝 Respuesta candidata"]
        CRIT["🔍 Revisor critic<br/><i>¿todo afirmación tiene respaldo?</i>"]
        VER{"¿Problemas?"}
        RES --> CRIT --> VER
    end

    subgraph SALIDA["📋 Salida"]
        OK["✅ CONCRETADO<br/><i>respuesta + evidencia trazable</i>"]
        REV["⚠️ REVISADO / REQUIERE REVISION HUMANA<br/><i>con los problemas listados</i>"]
        ERR["❌ ERROR"]
    end

    U --> REACT
    A --> TOOLS
    TOOLS --> DATOS
    DATOS --> O
    O --> RES
    RES --> REFLEXION
    VER -->|"no"| OK
    VER -->|"sí"| REV
    VER -->|"el agente rehace<br/>con la crítica"| REACT
    REV --> REACT

    style REACT fill:#e8f0fe,stroke:#4285f4,stroke-width:2px
    style REFLEXION fill:#f3e8ff,stroke:#9c5fd6,stroke-width:2px
    style TOOLS fill:#e6f4ea,stroke:#34a853
    style OK fill:#d7f0dc,stroke:#27ae60,stroke-width:2px
    style REV fill:#fff4d6,stroke:#f39c12,stroke-width:2px
```

### Las dos fases

**ReAct** (Yao et al., 2022): el modelo razona explícitamente, elige **una**
acción, observa el resultado crudo, y repite hasta tener lo que necesita. El
código **no evalúa** nada en esta fase: solo entrega hechos.

**Reflexion** (Shinn et al., 2023): cuando hay una respuesta candidata, una
**segunda pasada del mismo modelo** la somete a crítica, con las salidas
literales de las herramientas como evidencia. Si detecta problemas, el agente
**vuelve al loop ReAct** con la crítica como contexto y reintenta.

```mermaid
flowchart LR
    subgraph REACT["🔄 ReAct"]
        direction TB
        T["💭 Thought:<br/>'necesito saber los destinos'"] --> AC["🎯 Action:<br/>top_paises(producto='vino tinto')"]
        AC --> OB["👁 Observation:<br/>Brasil 15.3M USD, China 6.6M USD, ..."]
        OB --> T2["💭 Thought:<br/>'ahora el acuerdo con China'"]
        T2 --> AC2["🎯 Action:<br/>buscar_acuerdo_comercial('China')"]
        AC2 --> OB2["👁 Observation:<br/>TLC vigente desde 2006"]
    end

    subgraph REF["🪞 Reflexion"]
        direction TB
        R["📝 Respuesta candidata"] --> C["🔍 Crítico:<br/>¿cada cifra aparece<br/>en la evidencia?"]
        C --> J{"Veredicto"}
    end

    subgraph OUT["📋 Resultado"]
        A["✅ CONCRETADO"] --> B["⚠️ REVISADO<br/>+ lista de problemas"]
    end

    OB2 --> R
    J -->|"aprobado"| A
    J -->|"requiere_correccion"| B
    B -.->|"el agente vuelve<br/>a razonar con la crítica"| T

    style REACT fill:#e8f0fe,stroke:#4285f4
    style REF fill:#f3e8ff,stroke:#9c5fd6
    style A fill:#d7f0dc,stroke:#27ae60
    style B fill:#fff4d6,stroke:#f39c12
```

---

## Cómo funciona: iteración a iteración

Recorrido real de una consulta con las llamadas que hizo el agente:

```mermaid
sequenceDiagram
    autonumber
    actor U as Usuario
    participant A as Agente
    participant M as MiniMax-M4
    participant T as Herramientas
    participant R as Revisor (Reflexión)

    U->>A: "A qué países exporto vino tinto<br/>desde O'Higgins y tenemos acuerdo con China?"

    rect rgb(232, 240, 254)
        Note over A,M: Iteración 1 — razonamiento
        A->>M: consulta + 6 herramientas
        M-->>A: 💭 "Primero necesito saber<br/>hasta cuándo hay datos"
        M-->>A: 🎯 tool_call: estado_datos()
        A->>T: ejecutar
        T-->>A: 👁 datos hasta nov 2026
    end

    rect rgb(232, 240, 254)
        Note over A,M: Iteración 2 — razonamiento
        A->>M: historial + observaciones
        M-->>A: 💭 "Ahora los destinos y el acuerdo"
        M-->>A: 🎯 tool_call: top_paises(vino tinto, O'Higgins)
        M-->>A: 🎯 tool_call: buscar_acuerdo_comercial(China)
        A->>T: ejecutar ambas
        T-->>A: 👁 Brasil 15,3M USD · China 6,6M USD
        T-->>A: 👁 TLC CHINA vigente desde 01/10/2006
    end

    rect rgb(232, 240, 254)
        Note over A,M: Iteración 3 — respuesta
        A->>M: historial completo
        M-->>A: 📝 JSON con respuesta, evidencia,<br/>acuerdos y datos no disponibles
    end

    rect rgb(243, 232, 255)
        Note over A,R: Reflexión — auto-critica
        A->>R: respuesta + evidencia literal
        R-->>A: { problemas: [], veredicto: "aprobado" }
    end

    A-->>U: ✅ CONCRETADO<br/>respuesta + evidencia + acuerdos
```

### Iteraciones y salidas posibles

```mermaid
flowchart TB
    START(["Consulta del usuario"]) --> I1["Iteración 1<br/><i>razonamiento + tool call</i>"]
    I1 --> TOOL["Herramientas<br/><i>solo hechos, sin LLM</i>"]
    TOOL --> OBS["Observación<br/><i>hecho crudo</i>"]
    OBS --> NEC{"¿Falta información?"}

    NEC -->|"sí"| I2["Siguiente iteración<br/><i>razonamiento + tool call</i>"]
    I2 --> TOOL
    NEC -->|"no"| RESP["📝 Respuesta candidata<br/><i>JSON con evidencia</i>"]

    RESP --> REF["🪞 Reflexión<br/><i>crítica con la evidencia</i>"]
    REF --> VERD{"¿Problemas?"}

    VERD -->|"no"| OK["✅ CONCRETADO"]
    VERD -->|"sí"| CORR["🔁 Corrección<br/><i>el agente vuelve a ReAct<br/>con la crítica</i>"]
    CORR --> TOOL
    CORR -->|"agotadas las rondas"| REV["⚠️ REQUIERE REVISION HUMANA<br/><i>con los problemas listados</i>"]

    RESP -->|"sin JSON"| REP["Reintento de formato<br/><i>1 vez</i>"]
    REP --> RESP
    I1 -.->|"max iteraciones"| ERR["❌ ERROR"]
    TOOL -.->|"misma tool,<br/>mismos args"| CUT["✂️ Corte anti-bucle"]

    style OK fill:#d7f0dc,stroke:#27ae60,stroke-width:2px
    style REV fill:#fff4d6,stroke:#f39c12,stroke-width:2px
    style ERR fill:#ffd7d7,stroke:#c0392b
    style REF fill:#f3e8ff,stroke:#9c5fd6
```

### Los modos de fallo controlados

```mermaid
flowchart LR
    subgraph F1["🔁 Fallo de API"]
        A1["HTTP 429 / 5xx"] --> A2["Backoff exponencial<br/>3 intentos"]
        A2 --> A3["ErrorMinimax"]
    end

    subgraph F2["📄 Respuesta sin JSON"]
        B1["content vacío o<br/>texto libre"] --> B2["Reintento de formato<br/><i>1 vez</i>"]
        B2 --> B3["ERROR"]
    end

    subgraph F3["🔁 Tool repetida"]
        C1["misma tool +<br/>mismos args"] --> C2["Corte del loop"]
        C2 --> C3("Traza lo registra")
    end

    subgraph F4["🪞 Reflexión sin fin"]
        D1["el crítico siempre<br/>encuentra algo"] --> D2["Tope de rondas<br/><i>2 por defecto</i>"]
        D2 --> D3["Sale con la mejor versión<br/>y los problemas listados"]
    end

    style A3 fill:#ffe9c7,stroke:#e67e22
    style B3 fill:#ffe9c7,stroke:#e67e22
    style C3 fill:#ffe9c7,stroke:#e67e22
    style D3 fill:#ffe9c7,stroke:#e67e22
```

---

## Comparación con el patrón del proyecto anterior

Esta tabla es el punto central del repositorio: **dos arquitecturas
deliberadamente distintas** para el mismo tipo de problema.

```mermaid
flowchart TB
    subgraph P1["📦 agente-fito-sag — 'el modelo propone, el código decide'"]
        direction TB
        A1["LLM redacta propuesta"] --> B1["Guardrails en CÓDIGO<br/><i>SAG-001..DAT-001</i>"]
        B1 --> C1{"¿Bloqueo?"}
        C1 -->|"sí"| D1["❌ RECHAZADO<br/><i>motivo + requisito</i>"]
        C1 -->|"no"| E1["✅ APROBADO"]
    end

    subgraph P2["📦 agente-comercio-exterior — ReAct + Reflexion"]
        direction TB
        A2["LLM razona y actúa"] --> B2["Reflexión<br/><i>CRÍTICA en el PROMPT</i>"]
        B2 --> C2{"¿Problemas?"}
        C2 -->|"sí"| D2["⚠️ REQUIERE REVISION HUMANA<br/><i>problemas listados</i>"]
        C2 -->|"no"| E2["✅ CONCRETADO"]
    end

    subgraph DIF["🔍 Diferencia clave"]
        F1["Las reglas están<br/><b>EN EL CÓDIGO</b>"]
        F2["Las reglas están<br/><b>EN EL PROMPT</b>"]
    end

    P1 -.-> F1
    P2 -.-> F2

    style P1 fill:#e6f4ea,stroke:#34a853
    style P2 fill:#f3e8ff,stroke:#9c5fd6
    style DIF fill:#fef7e0,stroke:#fbbc04
```

| Aspecto | `agente-fito-sag` | `agente-comercio-exterior` |
|---|---|---|
| **Patrón** | Tool use con validación determinista | **ReAct + Reflexion** |
| **Quién detecta el error** | Guardrails en código | **El modelo, en una segunda pasada** |
| **Fallo del modelo** | Se ignora: el código manda | **Se detecta y se corrige** |
| **Aprobación** | Bloqueante (no hay salida con error) | **Marcada** (`requiere_revision_humana`) |
| **Trazabilidad** | Código de guardrail | **Evidencia literal + problemas detectados** |
| **Costo por consulta** | 1 pasada | 2-3 passes (respuesta + crítica + corrección) |
| **Trazabilidad del razonamiento** | No se guarda | **Sí: la traza completa del Thought** |

---

## Herramientas y datos

Las seis herramientas son **deterministas**: no hay LLM dentro, solo
cálculo y filtrado sobre el snapshot.

```mermaid
flowchart TB
    subgraph AG["🤖 El agente decide qué usar"]
        direction TB
        Q["Consulta"] --> D{"¿Qué necesito?"}
    end

    subgraph H1["📊 Datos de exportación"]
        T1["analizar_exportaciones<br/><i>volumen, USD FOB, precio unitario,<br/>regiones, tendencia</i>"]
        T2["top_productos<br/><i>ranking por USD FOB</i>"]
        T3["top_paises<br/><i>ranking por USD FOB</i>"]
    end

    subgraph H2["🤝 Acuerdos comerciales"]
        T4["buscar_acuerdo_comercial<br/><i>tipo, firma, vigencia</i>"]
        T5["listar_acuerdos_comerciales<br/><i>los 26 tratados</i>"]
    end

    subgraph H3["ℹ️ Metadatos"]
        T6["estado_datos<br/><i>cobertura y límites del snapshot</i>"]
    end

    D --> H1
    D --> H2
    D --> H3

    style H1 fill:#e6f4ea,stroke:#34a853
    style H2 fill:#e8f0fe,stroke:#4285f4
    style H3 fill:#fef7e0,stroke:#fbbc04
```

### Los datos reales

Sin datos simulados: todo viene de la Aduana de Chile vía datos.gob.cl.

```mermaid
flowchart LR
    subgraph FUENTES["🌐 Fuentes oficiales"]
        W1["datos.gob.cl<br/><i>API CKAN</i>"]
    end

    subgraph REPO["📦 data/ versionado"]
        F1["exportaciones_2026.json<br/><b>66.942</b> registros<br/><i>1.031 productos · 168 países<br/>17 regiones · 11 meses</i>"]
        F2["acuerdos_comerciales.json<br/><b>26</b> tratados vigentes"]
        F3["meta.json<br/><i>fecha de descarga y origen</i>"]
    end

    subgraph CAMPOS["🗂 Campos por registro"]
        C1["Código de producto<br/>Producto · Región origen<br/>País destino · Unidad<br/>Volumen · USD FOB"]
    end

    W1 -->|"datastore_search"| F1
    W1 --> F2
    W1 --> F3
    F1 --> CAMPOS

    style REPO fill:#e6f4ea,stroke:#34a853
    style FUENTES fill:#e8f0fe,stroke:#4285f4
```

| Dato | Volumen | Origen |
|---|---|---|
| Exportaciones 2026 | 66.942 registros | Aduana de Chile vía datos.gob.cl (CKAN, dataset *Comercio Exterior*) |
| Acuerdos comerciales vigentes | 26 tratados | datos.gob.cl, dataset *Acuerdo Comerciales Vigentes* |

El snapshot de exportaciones se versiona en **formato compacto**: los campos de
texto repetidos (producto, región, país, unidad) se guardan una sola vez en un
diccionario y cada fila guarda el índice. Sin pérdida de información y **2,7 MB
en vez de 21,3 MB**, lo que mantiene el repo clonable rápido. El loader acepta
también el formato plano.

Cada registro trae: código de producto, producto, región de origen, país
destino, unidad, volumen y USD FOB.

### Lo que la fuente oficial contiene (y hay que limpiar)

La fuente de acuerdos trae **31 filas**, pero 5 son **notas al pie** (las
definiciones de los grupos económicos: *"Los países miembros de la Unión
Europea son Albania..."*). El código las filtra; sin ese filtro, una búsqueda
por país terminaba devolviendo un acuerdo vacío.

```mermaid
flowchart LR
    A["31 filas del CSV"] --> B{"¿Tiene tipo de acuerdo<br/>y país?"}
    B -->|"no (nota al pie)"| C["🗑 Descartada"]
    B -->|"sí"| D["✅ 26 tratados"]

    style C fill:#ffd7d7,stroke:#c0392b
    style D fill:#d7f0dc,stroke:#27ae60
```

Además, los nombres vienen con anotaciones que hay que limpiar:
`"COSTA RICA (TLC CHILE-CENTROAMERICA)"` → `COSTA RICA`,
`"EFTA (3)"` → `EFTA`, `"P-4 (4)"` → `P-4`.

### Un detalle de los datos que no es un bug

El snapshot contiene **18 registros con USD FOB negativo**. Son **notas de
crédito reales** registradas por Aduana (devoluciones, correcciones de
facturación), no un error de carga. Se conservan tal cual y hay un eval que
verifica que sigan siendo exactamente 18, para que cualquier cambio en el
snapshot sea detectable.

---

## Instalación y uso

Requiere **Node.js ≥ 22.6** (usa type-stripping nativo: TypeScript se
ejecuta sin paso de build). No hay bundler, ni `tsc` en runtime, ni
dependencias de producción.

```bash
npm install
export MINIMAX_API_KEY="..."      # la key va por entorno, nunca en el código
```

```bash
# Consulta en lenguaje natural (el agente decide qué herramientas usar)
node src/agente_comercio/cli.ts consultar \
  "A qué países exporto vino tinto desde O'Higgins y tenemos acuerdo con China?"

# Con la traza completa de razonamiento y herramientas
node src/agente_comercio/cli.ts consultar "..." --verbose

# Estado del snapshot
node src/agente_comercio/cli.ts datos

# Acuerdo comercial de un país
node src/agente_comercio/cli.ts acuerdo "China"

# Rankings sin LLM
node src/agente_comercio/cli.ts top-productos --producto "vino tinto" --limite 10
```

Salida típica:

```
ESTADO: CONCRETADO
RONDAS DE REFLEXION: 1
HERRAMIENTAS: estado_datos, top_paises, buscar_acuerdo_comercial
USO: {"promptTokens":8707,"completionTokens":4316,"totalTokens":13023}

RESPUESTA:
En 2026 (datos disponibles hasta noviembre), los principales destinos del
vino tinto exportado desde O'Higgins son Brasil (USD 15.315.198,49 FOB),
China (USD 6.584.772,10) y Reino Unido (USD 4.299.909,01)...

EVIDENCIA:
  - Brasil es el principal destino de vino tinto desde O'Higgins | 15315198.49 USD FOB | via top_paises
  - ...
```

---

## Tests y evals

```mermaid
flowchart LR
    subgraph REGR["🔁 Regresión — sin LLM, sin red"]
        T1["45 tests unitarios<br/><i>node:test</i>"]
        T2["35 evals deterministas<br/><i>invariantes de los datos</i>"]
    end

    subgraph E2E["🤖 End-to-end — requiere API"]
        T3["5 evals con MiniMax-M4<br/><i>comportamiento del agente</i>"]
    end

    CI["🟢 GitHub Actions"] --> REGR
    CI --> E2E

    REGR -->|"rápido, siempre"| OK1["Bloquea un cambio<br/>que rompa una regla"]
    E2E -->|"más lento, con API"| OK2["Detecta deriva<br/>de comportamiento"]

    style REGR fill:#e6f4ea,stroke:#34a853
    style E2E fill:#f3e8ff,stroke:#9c5fd6
```

```bash
# Tests unitarios
node --test "tests/**/*.test.ts"

# Evals deterministas
node evals/run_evals.ts --deterministicos

# Evals end-to-end con el modelo (requiere MINIMAX_API_KEY)
node evals/run_evals.ts --llm

# Chequeo de tipos
npm run tipo
```

| Suite | Resultado |
|---|---|
| Tests unitarios (`node:test`) | 45/45 |
| Evals deterministas | 35/35 |
| Evals con MiniMax-M4 | 5/5 |

Los evals deterministas son los de **regresión**: si un cambio rompe una
regla, la suite falla antes de gastar un token.

Los evals con LLM verifican **comportamiento observable**, no texto exacto:
que el agente use las herramientas correctas, que **no invente** un acuerdo
para Nigeria, que declare que el año está incompleto, y que marque para
revisión humana cuando la pregunta es normativa.

---

## Estructura del proyecto

```mermaid
flowchart TB
    subgraph SRC["src/agente_comercio/"]
        direction TB
        AG["agente.ts<br/><i>ReAct + Reflexion</i>"]
        CL["cliente_minimax.ts<br/><i>cliente + retries + tool calls</i>"]
        CLI["cli.ts<br/><i>interfaz de linea de comandos</i>"]
        subgraph TOOLS["tools/ — deterministas"]
            DA["datos.ts<br/><i>carga y normalizacion</i>"]
            CO["consultas.ts<br/><i>las consultas</i>"]
        end
        AG --> CL
        AG --> TOOLS
        CLI --> AG
    end

    subgraph OTROS["otros directorios"]
        EV["evals/run_evals.ts"]
        TE["tests/nucleo.test.ts"]
        SC["scripts/refresh_data.ts"]
        DA2["data/ — snapshots oficiales"]
    end

    AG -.-> EV
    TOOLS -.-> TE
    SC -.-> DA2
    DA2 -.-> TOOLS

    style TOOLS fill:#e6f4ea,stroke:#34a853
    style AG fill:#f3e8ff,stroke:#9c5fd6
```

```
src/agente_comercio/
├── agente.ts            # núcleo ReAct + Reflexion: el loop y el crítico
├── cliente_minimax.ts   # cliente MiniMax (tool use, retries, historial)
├── cli.ts               # interfaz de línea de comandos
└── tools/
    ├── datos.ts         # carga del snapshot, normalización, limpieza
    └── consultas.ts     # las consultas deterministas
evals/run_evals.ts       # harness de evals
tests/nucleo.test.ts     # tests del núcleo determinista
scripts/refresh_data.ts  # regenera los snapshots desde datos.gob.cl
data/                    # snapshots oficiales (versionados)
```

---

## Notas de implementación

- **TypeScript sin build**: Node ≥ 22.6 ejecuta los `.ts` directamente
  (type-stripping). Por eso los imports llevan extensión `.ts` real y no
  se usa `as const` (el stripper no lo soporta dentro de expresiones).
- **MiniMax-M4 es un modelo de razonamiento**: con prompts largos + tool use,
  el campo `content` puede llegar vacío y la respuesta real queda en
  `reasoning_content`. El cliente lo usa como fallback y separa ambos campos
  en la respuesta, para que el *Thought* quede visible en la traza.
- **El parser toma el último bloque JSON** balanceado: el razonamiento del
  modelo puede emitir varios bloques intermedios, y el válido es el final.
- **El historial conserva los `tool_calls` crudos.** La API rechaza un
  mensaje `tool` si el mensaje `assistant` previo no declara el `tool_call_id`
  correspondiente. Cada iteración produce **un** mensaje assistant con todas
  sus llamadas, seguido de un mensaje tool por llamada.
- **Reflexión acotada**: máximo 2 rondas por defecto. Si el crítico siempre
  encuentra algo, el agente sale con su mejor versión y **los problemas
  listados**, en vez de iterar sin fin.
- **Los grupos económicos se resuelven en ambos sentidos**: consultar
  "MERCOSUR" trae los países del bloque; consultar "Brasil" encuentra el
  acuerdo vía MERCOSUR.
- **ASEAN no es un acuerdo de Chile.** Chile negocia bilateral con Malasia y
  Singapur; no hay TLC con el bloque ASEAN. El código no lo inventa.
- `data/` se versiona para que los evals sean reproducibles. Para refrescar:
  `node scripts/refresh_data.ts`.

---

## Alcance y límites

> [!WARNING]
> **Esto es un ejemplo académico. No está en producción.**

- **No es una herramienta de comercio exterior.** No reemplaza el análisis de
  un profesional de comercio exterior, de un abogado de comercio internacional
  ni la consulta de la Aduana o de un agente de aduanas.
- **No hay soporte, SLA ni garantía de disponibilidad.**
- **No hay arancel ni reglas de origen.** El arancel arancelario por código
  y las reglas de origen **no están disponibles en datos abiertos**. El
  agente **no puede afirmar un arancel**, y por eso toda pregunta normativa
  queda marcada para revisión humana.
- **Los datos son un snapshot.** La Aduana actualiza periódicamente; este
  repositorio congela la fecha de descarga (ver `data/meta.json`). El año en
  curso está **incompleto** (llega hasta el mes 11).
- **Un acuerdo comercial no implica arancel 0%.** El arancel preferencial
  depende además del código arancelario y del cumplimiento de las reglas de
  origen, que este agente **no verifica**.
- **Los valores son FOB**, no CIF ni netos: no incorporan flete ni seguro.
- **La revisión humana es obligatoria** para cualquier decisión comercial o
  arancelaria.

### Cómo tendría que llevarse a producción

1. **Arancel arancelario vigente** por código y país (fuente oficial de
   Aduana, con control de vigencia).
2. **Reglas de origen** por acuerdo y por producto.
3. **Tipos de cambio y deflactores** si se quiere comparar entre años.
4. **Datos de importación** además de exportación (el snapshot actual solo
   cubre exportaciones).
5. **Auditoría**: registro inmutable de cada consulta, cada tool call y cada
   veredicto.
6. **Revisión humana obligatoria** antes de que un análisis llegue a un
   operador.

---

## Licencia

MIT — ver [`LICENSE`](LICENSE).

---

**MSc. Rodrigo Quezada Lastra**
