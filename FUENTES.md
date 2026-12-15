# Fuentes oficiales y trazabilidad

> [!IMPORTANT]
> **Proyecto de demostración con fines educativos. No está en producción.**
> Las referencias siguientes documentan el origen de los datos del ejemplo
> académico; no constituyen respaldo normativo para decisiones comerciales,
> arancelarias o de política exterior reales.

Todo el contenido de datos de este repositorio proviene de fuentes oficiales
chilenas. No hay datos inventados ni simulados.

## Comercio exterior (exportaciones)

| Campo | Valor |
|---|---|
| Organismo | Aduana de Chile (Servicio Nacional de Aduanas) |
| Portal | datos.gob.cl — API CKAN |
| Dataset | *Comercio Exterior* (`comercio-exterior2`) |
| Resource | `f6fe6014-e353-4bc6-bd5d-762511a4dd57` — "Exportaciones del año 2026" |
| Formato | CSV indexado en datastore (consultable por API) |
| Registros | 66.942 |
| Cobertura | enero–noviembre de 2026 |
| Descarga | `node scripts/refresh_data.ts` |

Campos por registro: año, mes, código de producto, producto, ID región,
región de origen, país destino, unidad, volumen y USD FOB.

### Agregados derivados

Los siguientes valores se calculan en el código, no vienen en la fuente:

| Métrica | Cálculo |
|---|---|
| Volumen total | Suma de `Volumen` de las filas que cumplen el filtro |
| USD FOB total | Suma de `USD FOB` de las filas que cumplen el filtro |
| Precio unitario promedio | `USD FOB total ÷ Volumen total` |
| Tendencia | Compara el USD FOB de la primera mitad de los meses contra la segunda. Umbral ±10 %: `al_alza` / `a_la_baja` / `estable`; `insuficiente` si hay menos de 4 observaciones |

### Notas sobre la limpieza de la fuente

- **Valores en formato chileno**: `"63.000,0000"` se interpreta como 63.000
  (punto de miles, coma decimal). La función `parsearNumeroChileno` aplica
  esta conversión.
- **18 registros con USD FOB negativo**: son **notas de crédito reales**
  registradas por Aduana (devoluciones y correcciones de facturación), no un
  error de carga. Se conservan tal cual. El eval `notasCredito` verifica que
  sigan siendo exactamente 18.
- **Nombres de país con acentos y formatos heterogéneos**: "Perú",
  "Países Bajos", "Corea del Sur". `normalizarPais` los unifica para
  comparar.

## Acuerdos comerciales vigentes

| Campo | Valor |
|---|---|
| Organismo | Ministerio de Relaciones Exteriores / datos.gob.cl |
| Dataset | *Acuerdo Comerciales Vigentes* (`2938`) |
| Resource | `b11d989e-20a6-44f7-bddb-07df7f020272` |
| URL directa | https://datos.gob.cl/uploads/recursos/acuerdosComercialesDeChile.csv |
| Filas en el CSV | 31 |
| Acuerdos reales | **26** (5 filas son notas al pie) |
| Cobertura | Vigentes a la fecha de descarga |

Campos: país o grupo de países, tipo de acuerdo, fecha de firma, entrada en
vigencia, publicación en el Diario Oficial.

### Notas al pie del CSV

Las últimas 5 filas del CSV **no son acuerdos**, son las definiciones de los
grupos económicos:

```
(1) El Mercado Común del Sur está integrado por Argentina, Brasil...
(2) Los países miembros de la Unión Europea son Albania, Austria...
(3) La Asociación Europea de Libre Comercio (EFTA) está integrada por...
(4) Pacífico - 4 integrado por Chile, Nueva Zelanda, Perú y Singapur.
```

Se descartan en la carga (`esNotaAlPie`: sin tipo de acuerdo o sin país). Sin
ese filtro, una búsqueda por un país sin acuerdo terminaba devolviendo un
acuerdo **vacío** en lugar de "no encontrado".

### Anotaciones dentro del nombre del país

| En la fuente | Normalizado |
|---|---|
| `COSTA RICA (TLC CHILE-CENTROAMERICA)` | `COSTA RICA` |
| `EFTA (3)` | `EFTA` |
| `MERCOSUR (1)` | `MERCOSUR` |
| `P-4 (4)` | `P-4` |
| `UNION EUROPEA (2)` | `UNION EUROPEA` |

### Grupos económicos

Un acuerdo con un grupo no es un acuerdo con cada miembro por separado, pero
Chile sí tiene acuerdo con los miembros (vía el grupo o bilateral). El código
resuelve **en ambos sentidos**:

- Consultar `MERCOSUR` → devuelve el acuerdo del bloque
- Consultar `Brasil` → devuelve el acuerdo del MERCOSUR, con `viaGrupo`

**ASEAN no está en la lista**: Chile negocia bilateral con Malasia y Singapur,
no hay TLC con el bloque ASEAN. No se inventa.

## Datos que NO están en el repositorio

Estos vacíos son **deliberados** y el agente debe declararlos:

| Dato | Por qué no está | Consecuencia |
|---|---|---|
| **Arancel arancelario por código** | La Aduana no lo publica como datos abiertos | El agente **no puede afirmar un arancel** |
| **Reglas de origen** | No hay dataset público | Un TLC **no implica** arancel 0 % |
| **Precios unitarios de referencia** | Dependen de la categoría y del mercado | El agente reporta precio promedio observado, no un precio oficial |
| **Serie histórica completa** | El snapshot actual cubre 2026 | No hay comparación interanual con datos propios |
| **Importaciones** | El snapshot cubre solo exportaciones | No hay análisis de balance comercial |
| **Tipo de cambio, flete, seguro** | No están en la fuente; los valores son FOB | Las cifras no son CIF ni netas |

## Verificación

```bash
node scripts/check_data.ts   # valida los invariantes del snapshot en CI
node scripts/refresh_data.ts # regenera los snapshots desde la fuente oficial
```

`check_data.ts` falla si cambia cualquiera de estos valores: número de
registros, acuerdos, productos distintos, países distintos, regiones
distintas, notas de crédito y mes máximo cubierto.

## Alcance

Este repositorio es un **ejemplo académico con fines educativos**, construido
para demostrar un patrón de arquitectura de agentes (ReAct + Reflexion).
**No está en producción**, no tiene soporte ni garantía de disponibilidad, y
no constituye una recomendación comercial, arancelaria ni de política
exterior.
