import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { ComercioExterior, normalizarPais, normalizarTexto, parsearNumeroChileno } from "../src/agente_comercio/tools/datos.ts";
import {
  analizarExportaciones,
  buscarAcuerdo,
  coincidePais,
  coincideProducto,
  listarAcuerdos,
  topPaises,
  topProductos,
} from "../src/agente_comercio/tools/consultas.ts";
import { extraerJson, normalizarRespuesta } from "../src/agente_comercio/agente.ts";

const datos = ComercioExterior.cargar();

// ---------------------------------------------------------------------------
describe("normalizacion", () => {
  test("parsea numeros en formato chileno", () => {
    assert.equal(parsearNumeroChileno("63.000,0000"), 63000);
    assert.equal(parsearNumeroChileno("79514,20"), 79514.2);
    assert.equal(parsearNumeroChileno("0,01"), 0.01);
    assert.equal(parsearNumeroChileno(1234.5), 1234.5);
    assert.equal(parsearNumeroChileno(null), 0);
    assert.equal(parsearNumeroChileno(""), 0);
  });

  test("normaliza paises quitando acentos y ruido", () => {
    assert.equal(normalizarPais("Perú"), "PERU");
    assert.equal(normalizarPais("  Estados Unidos "), "ESTADOS UNIDOS");
    assert.equal(normalizarPais("Corea del Sur"), "COREA DEL SUR");
    assert.equal(normalizarPais("Holanda (Países Bajos)"), "HOLANDA PAISES BAJOS");
  });

  test("normaliza texto para comparar productos", () => {
    assert.equal(normalizarTexto("Vino Tinto (Cabernet)"), "vino tinto cabernet");
    assert.equal(normalizarTexto("  COBRE  "), "cobre");
  });
});

// ---------------------------------------------------------------------------
describe("coincidencia de producto", () => {
  const registro = {
    anio: 2026, mes: 1, codigoProducto: "220421",
    producto: "Vino Cabernet Sauvignon con denominación de origen con capacidad inferior o igual a 2 lts (desde 2012)",
    paisDestino: "Estados Unidos", unidad: "Litro", volumen: 100, usdFob: 1000,
  };

  test("coincide por token exacto", () => {
    assert.equal(coincideProducto(registro, "vino cabernet sauvignon"), true);
  });

  test("coincide por subcadena", () => {
    assert.equal(coincideProducto(registro, "cabernet"), true);
  });

  test("no coincide con producto inventado", () => {
    assert.equal(coincideProducto(registro, "vino tintico rosado"), false);
  });

  test("consulta vacia coincide con todo", () => {
    assert.equal(coincideProducto(registro, ""), true);
  });

  test("tokens cortos se ignoran (evita falsos positivos)", () => {
    assert.equal(coincideProducto(registro, "vino de mesa"), false);
  });
});

// ---------------------------------------------------------------------------
describe("coincidencia de pais con grupos economicos", () => {
  const registro = {
    anio: 2026, mes: 1, codigoProducto: "220421", producto: "vino",
    paisDestino: "Singapur", unidad: "Litro", volumen: 1, usdFob: 1,
  };

  test("grupo MERCOSUR no incluye a Singapur", () => {
    assert.equal(coincidePais(registro, "MERCOSUR"), false);
  });

  test("un pais miembro del MERCOSUR si coincide con el grupo", () => {
    const brasil = { ...registro, paisDestino: "Brasil" };
    assert.equal(coincidePais(brasil, "MERCOSUR"), true);
  });

  test("un pais miembro no coincide con otro grupo", () => {
    const brasil = { ...registro, paisDestino: "Brasil" };
    assert.equal(coincidePais(brasil, "UNION EUROPEA"), false);
  });

  test("nombre exacto", () => {
    assert.equal(coincidePais(registro, "Singapur"), true);
  });
});

// ---------------------------------------------------------------------------
describe("busqueda de acuerdos comerciales", () => {
  test("encuentra acuerdo exacto", () => {
    const r = buscarAcuerdo(datos, "China");
    assert.equal(r.encontrado, true);
    assert.ok(r.acuerdo);
    assert.ok(r.acuerdo!.tipo.length > 0);
  });

  test("encuentra pais con acento", () => {
    const r = buscarAcuerdo(datos, "Perú");
    assert.equal(r.encontrado, true);
  });

  test("pais sin acuerdo devuelve candidatos, no acuerdo", () => {
    const r = buscarAcuerdo(datos, "Nigeria");
    assert.equal(r.encontrado, false);
    assert.equal(r.acuerdo, null);
    assert.ok(Array.isArray(r.candidatos));
  });

  test("pais vacio no encuentra nada", () => {
    const r = buscarAcuerdo(datos, "");
    assert.equal(r.encontrado, false);
  });

  test("los acuerdos son los reales: 26 de la fuente, sin notas al pie", () => {
    // La fuente oficial trae 31 filas, pero 5 son notas al pie (definiciones de
    // los grupos economicos), no acuerdos. El filtro las descarta.
    assert.equal(datos.acuerdos.length, 26);
    assert.equal(
      datos.acuerdos.filter((a) => !a.pais.trim() || !a.tipo.trim()).length,
      0,
    );
  });

  test("las notas al pie no producen acuerdos vacios", () => {
    for (const a of datos.acuerdos) {
      assert.ok(a.pais.length > 0);
      assert.ok(a.tipo.length > 0);
      assert.notEqual(a.pais.trim(), "None");
    }
  });

  test("pais sin acuerdo devuelve candidatos, no acuerdo", () => {
    const r = buscarAcuerdo(datos, "Nigeria");
    assert.equal(r.encontrado, false);
    assert.equal(r.acuerdo, null);
    assert.ok(r.candidatos.length > 0);
  });

  test("los grupos economicos con acuerdo se reconocen", () => {
    for (const g of ["MERCOSUR", "UNION EUROPEA", "EFTA", "P-4"]) {
      const r = buscarAcuerdo(datos, g);
      assert.equal(r.encontrado, true, `deberia encontrar ${g}`);
      assert.ok(r.acuerdo);
    }
  });

  test("ASEAN NO es un acuerdo de Chile", () => {
    // Chile negocia bilateral con Malasia y Singapur; no hay TLC con ASEAN.
    const r = buscarAcuerdo(datos, "ASEAN");
    assert.equal(r.encontrado, false);
  });

  test("los paises miembro de un grupo tienen acuerdo bilateral propio o del grupo", () => {
    // Malasia tiene TLC bilateral; Brasil via MERCOSUR
    assert.equal(buscarAcuerdo(datos, "Malasia").encontrado, true);
    assert.equal(buscarAcuerdo(datos, "Brasil").encontrado, true);
  });

  test("listar acuerdos filtra por pais", () => {
    const todos = listarAcuerdos(datos);
    assert.equal(todos.length, 26);
    const filtrados = listarAcuerdos(datos, "china");
    assert.ok(filtrados.length >= 1);
  });
});

// ---------------------------------------------------------------------------
describe("analisis de exportaciones", () => {
  test("encuentra vino tinto y calcula volumen", () => {
    const r = analizarExportaciones(datos, { producto: "vino tinto" });
    assert.ok(r, "deberia encontrar vino tinto");
    assert.ok(r!.usdFob > 0);
    assert.ok(r!.volumen > 0);
    assert.ok(r!.precioPromedio! > 0);
  });

  test("el anio por defecto es el mas reciente con datos", () => {
    const r = analizarExportaciones(datos, { producto: "vino tinto" });
    assert.equal(r!.anio, 2026);
  });

  test("filtro por region origen", () => {
    const r = analizarExportaciones(datos, {
      producto: "vino tinto",
      regionOrigen: "O'Higgins",
    });
    assert.ok(r, "deberia encontrar vino tinto en O'Higgins");
    assert.ok(r!.regiones.some((x) => x.includes("O'Higgins")));
  });

  test("filtro imposible devuelve null", () => {
    const r = analizarExportaciones(datos, { producto: "unicornios de chocolate" });
    assert.equal(r, null);
  });

  test("la tendencia es una categoria valida", () => {
    const r = analizarExportaciones(datos, { producto: "vino tinto" });
    assert.ok(["al_alza", "a_la_baja", "estable", "insuficiente"].includes(r!.tendencia));
  });
});

// ---------------------------------------------------------------------------
describe("rankings", () => {
  test("top productos ordena por USD FOB descendente", () => {
    const t = topProductos(datos, { producto: "vino" }, 5);
    assert.ok(t.length > 0);
    for (let i = 1; i < t.length; i++) {
      assert.ok(t[i - 1]!.usdFob >= t[i]!.usdFob);
    }
  });

  test("top paises ordena por USD FOB descendente", () => {
    const t = topPaises(datos, { producto: "vino tinto" }, 5);
    assert.ok(t.length > 0);
    for (let i = 1; i < t.length; i++) {
      assert.ok(t[i - 1]!.usdFob >= t[i]!.usdFob);
    }
  });

  test("el limite se respeta", () => {
    assert.equal(topProductos(datos, {}, 3).length, 3);
  });
});

// ---------------------------------------------------------------------------
describe("integridad del snapshot", () => {
  test("tiene los registros esperados", () => {
    assert.equal(datos.exportaciones.length, 66942);
  });

  test("todos los registros tienen pais destino", () => {
    const sinPais = datos.exportaciones.filter((r) => !r.paisDestino);
    assert.equal(sinPais.length, 0);
  });

  test("todos los registros tienen codigo de producto", () => {
    const sinCodigo = datos.exportaciones.filter((r) => !r.codigoProducto);
    assert.equal(sinCodigo.length, 0);
  });

  test("no hay volumen negativo", () => {
    const negativos = datos.exportaciones.filter((r) => r.volumen < 0);
    assert.equal(negativos.length, 0);
  });

  test("los USD FOB negativos son notas de credito, no errores de carga", () => {
    // Aduana registra notas de credito con monto negativo. Son datos reales:
    // se conservan, pero se documenta el numero exacto para que cualquier
    // cambio en el snapshot sea detectable.
    const negativos = datos.exportaciones.filter((r) => r.usdFob < 0);
    assert.equal(negativos.length, 18);
    // ninguna nota de credito tiene volumen negativo
    assert.equal(negativos.filter((r) => r.volumen < 0).length, 0);
  });
});

// ---------------------------------------------------------------------------
describe("extractor de JSON", () => {
  test("extrae un objeto simple", () => {
    const r = extraerJson<{ a: number }>('texto previo {"a": 1}');
    assert.deepEqual(r, { a: 1 });
  });

  test("toma el ULTIMO bloque cuando hay varios", () => {
    const r = extraerJson<{ a: number }>('{"a": 1} razonamiento {"a": 2}');
    assert.deepEqual(r, { a: 2 });
  });

  test("ignora bloques con llaves dentro de strings", () => {
    const r = extraerJson<{ s: string }>('{"s": "texto con } adentro"}');
    assert.deepEqual(r, { s: "texto con } adentro" });
  });

  test("ignora JSON invalido y busca el siguiente", () => {
    const r = extraerJson<{ a: number }>('{invalido} {"a": 5}');
    assert.deepEqual(r, { a: 5 });
  });

  test("devuelve null si no hay JSON", () => {
    assert.equal(extraerJson("sin json aqui"), null);
    assert.equal(extraerJson(""), null);
  });

  test("no confunde arrays con objetos", () => {
    assert.equal(extraerJson("[1,2,3]"), null);
  });
});

// ---------------------------------------------------------------------------
describe("normalizacion de respuesta final", () => {
  test("rellena campos faltantes con valores seguros", () => {
    const r = normalizarRespuesta({ respuesta: "hola" } as any);
    assert.equal(r.respuesta, "hola");
    assert.deepEqual(r.evidencia, []);
    assert.deepEqual(r.acuerdos_aplicables, []);
    assert.deepEqual(r.datos_no_disponibles, []);
    assert.equal(r.confianza, "baja");
    assert.equal(r.requiere_revision_humana, false);
  });

  test("una confianza invalida cae a baja", () => {
    const r = normalizarRespuesta({ respuesta: "x", confianza: "altisima" } as any);
    assert.equal(r.confianza, "baja");
  });

  test("conserva una confianza valida", () => {
    const r = normalizarRespuesta({ respuesta: "x", confianza: "media" } as any);
    assert.equal(r.confianza, "media");
  });
});
