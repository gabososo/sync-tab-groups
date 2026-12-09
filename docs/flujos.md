# Flujos de trabajo

Cada sección describe un flujo desde su disparador hasta su efecto, con las funciones implicadas. Los diagramas usan
Mermaid (GitHub los muestra directamente).

Índice:

1. [Arranque de la extensión](#1-arranque-de-la-extensión)
2. [Compartir un grupo local](#2-compartir-un-grupo-local)
3. [Envío de cambios locales](#3-envío-de-cambios-locales)
4. [Recepción de cambios remotos](#4-recepción-de-cambios-remotos)
5. [Algoritmo de reconciliación](#5-algoritmo-de-reconciliación)
6. [Abrir un grupo sincronizado en este dispositivo](#6-abrir-un-grupo-sincronizado-en-este-dispositivo)
7. [Conflicto de nombre al abrir](#7-conflicto-de-nombre-al-abrir)
8. [Cerrar un grupo y desaparición de grupos](#8-cerrar-un-grupo-y-desaparición-de-grupos)
9. [Borrar un grupo en todos los dispositivos](#9-borrar-un-grupo-en-todos-los-dispositivos)
10. [Sincronizar ahora](#10-sincronizar-ahora)
11. [Re-enlace tras reiniciar Firefox](#11-re-enlace-tras-reiniciar-firefox)
12. [Títulos personalizados de pestaña](#12-títulos-personalizados-de-pestaña)
13. [Pestaña Nube: cuota y borrado total](#13-pestaña-nube-cuota-y-borrado-total)
14. [Errores de escritura](#14-errores-de-escritura)
15. [Modo debug y diagnóstico](#15-modo-debug-y-diagnóstico)

---

## 1. Arranque de la extensión

**Disparador:** Firefox carga el script de fondo (al instalar, al actualizar o al arrancar el navegador).

`src/background/index.ts:9-14`:

1. `registerLocalListeners()`: se suscribe a los eventos de pestañas, grupos y ventanas y rellena el mapa
   pestaña → grupo con las pestañas ya abiertas (`seedGroupIdTracking`, `localListeners.ts:247`).
2. `registerRemoteListener()`: se suscribe a `storage.onChanged` (`remoteListener.ts:85`).
3. `registerTabRenameMenu()`: crea el menú contextual, escucha los mensajes del content script y vuelve a aplicar los
   títulos personalizados a las pestañas abiertas (`tabRenameMenu.ts:110`).
4. Si el modo debug está activo, vuelca el estado (`logSyncState`).

Además, en `runtime.onStartup` (arranque del navegador) lanza el [re-enlace](#11-re-enlace-tras-reiniciar-firefox) a
los 0, 3, 10 y 30 segundos (`index.ts:26`, `index.ts:34-45`).

---

## 2. Compartir un grupo local

**Disparador:** botón **Compartir** en la sección "Grupos locales" del popup (`popup.ts:162`).

`shareGroup` (`src/lib/groupActions.ts:159`):

1. Genera un `syncId` nuevo con `crypto.randomUUID()`.
2. Lee el estado del grupo con `readLocalGroupState` (`localState.ts:6`): título, color, plegado y, por cada pestaña,
   URL, título, índice, título personalizado y contenedor.
3. Lo escribe en `storage.sync` con `writeSyncedGroup` (clave `group:<syncId>`).
4. Guarda el mapeo `localGroupId → syncId` (`setMapping`) y la instantánea (`setSnapshot`) en `storage.local`.

A partir de ahí el grupo aparece en "Grupos sincronizados (abiertos aquí)" y los demás dispositivos lo reciben como
"cerrado aquí" (flujo 4, caso sin mapeo).

```mermaid
sequenceDiagram
    actor U as Usuario
    participant P as Popup
    participant GA as groupActions.shareGroup
    participant LS as localState
    participant SS as storage.sync
    participant SL as storage.local
    U->>P: Compartir
    P->>GA: shareGroup(localGroupId)
    GA->>LS: readLocalGroupState(...)
    LS-->>GA: SyncedGroup
    GA->>SS: set group:syncId
    GA->>SL: localGroupMap[localGroupId] = syncId
    GA->>SL: groupSnapshots[syncId] = estado
```

---

## 3. Envío de cambios locales

**Disparador:** cualquier cambio en un grupo compartido: pestaña creada, navegada, movida o cerrada, pestaña que
entra o sale del grupo, grupo renombrado, recoloreado o plegado.

Eventos escuchados (`registerLocalListeners`, `localListeners.ts:275-309`):

| Evento                   | Acción                                                                  |
|--------------------------|-------------------------------------------------------------------------|
| `tabGroups.onCreated` / `onUpdated` | `scheduleSync(group.id)`                                     |
| `tabGroups.onRemoved`    | `handleGroupRemoved` (ver [flujo 8](#8-cerrar-un-grupo-y-desaparición-de-grupos)) |
| `windows.onRemoved`      | Recuerda la ventana cerrada durante 2 s                                 |
| `tabs.onCreated` / `onUpdated` / `onMoved` | `scheduleForTab`: sincroniza el grupo al que entra y del que sale la pestaña |
| `tabs.onRemoved`         | Sincroniza el grupo que la pestaña abandona. Si no se sabe cuál, todos los compartidos |

Como Firefox no informa del grupo anterior de una pestaña, `tabGroupTracking.ts` mantiene un mapa
`tabId → último groupId` para saber de qué grupo salió.

Pasos:

1. **Espera de 500 ms** (`scheduleSync`, `localListeners.ts:45`): cada evento reinicia el temporizador del grupo, así
   una ráfaga de cambios produce una sola escritura.
2. **Ejecución en serie** (`runSyncLocalGroup`, `:25`): si ya hay una sincronización en curso para ese grupo, se pide
   otra al terminar en lugar de solaparlas.
3. **`syncLocalGroup`** (`:58`):
   - Sin mapeo → el grupo no está compartido, no se hace nada.
   - Lee el estado local con `readLocalGroupState`.
   - Si es igual a la instantánea (`groupContentEqual`: título, color, plegado y pestañas), no escribe nada.
   - Si cambió, lo escribe con `pushSyncedGroup` y actualiza la instantánea.

Cada escritura lleva `updatedBy = deviceId` y `updatedAt = Date.now()`.

```mermaid
sequenceDiagram
    participant FF as Firefox (eventos)
    participant LL as localListeners
    participant LM as localGroupMap
    participant LS as localState
    participant SN as snapshot
    participant SS as storage.sync
    FF->>LL: tabs.onUpdated / tabGroups.onUpdated / ...
    LL->>LL: scheduleSync(groupId) (espera 500 ms)
    LL->>LM: getSyncIdForLocalGroup
    alt sin mapeo
        LM-->>LL: undefined → fin
    else compartido
        LL->>LS: readLocalGroupState
        LL->>SN: getSnapshot(syncId)
        alt igual a la instantánea
            LL-->>LL: fin (no escribe)
        else distinto
            LL->>SS: pushSyncedGroup(estado)
            LL->>SN: setSnapshot(estado)
        end
    end
```

---

## 4. Recepción de cambios remotos

**Disparador:** Firefox Sync entrega datos nuevos y Firefox lanza `storage.onChanged` con `areaName === 'sync'`.
También salta con las escrituras del propio dispositivo.

`handleChange` (`src/background/remoteListener.ts:11`), por cada clave `group:*` modificada:

| Caso                                     | Qué hace                                                                |
|------------------------------------------|-------------------------------------------------------------------------|
| `newValue` vacío (borrado remoto)        | Si el grupo está abierto aquí, quita el mapeo y la instantánea. Las pestañas siguen abiertas como grupo local normal |
| `newValue.updatedBy === deviceId`        | Es el eco de una escritura propia: se ignora                           |
| Sin mapeo local                          | El grupo existe en la nube pero no está abierto aquí: no se toca nada. El popup lo mostrará como "cerrado aquí" |
| Con mapeo local                          | `applyRemoteGroup` (flujo 5), después `setSnapshot` y `clearSyncError` |

Guardar la instantánea tras aplicar el cambio remoto es lo que evita un bucle: los eventos locales que provoca la
reconciliación dispararán `syncLocalGroup`, que verá que el estado coincide con la instantánea y no escribirá.

```mermaid
flowchart TD
    A["storage.onChanged (sync)"] --> B{"¿clave group:*?"}
    B -- no --> Z["ignorar"]
    B -- sí --> C{"¿newValue vacío?"}
    C -- sí --> D["borrar mapeo + instantánea<br/>(pestañas quedan como grupo local)"]
    C -- no --> E{"¿updatedBy == deviceId?"}
    E -- sí --> Z2["eco propio: ignorar"]
    E -- no --> F{"¿grupo abierto aquí?"}
    F -- no --> Z3["nada (aparece como 'cerrado aquí')"]
    F -- sí --> G["applyRemoteGroup"] --> H["setSnapshot + clearSyncError"]
```

---

## 5. Algoritmo de reconciliación

`applyRemoteGroup` (`src/lib/reconciler.ts:89`) deja un grupo local idéntico a un `SyncedGroup` remoto.

1. **Calcular acciones** (`computeReconcileActions`, `:25`, función pura y testeada):
   - Recorre las pestañas remotas en orden y empareja cada una con la primera pestaña local libre que tenga la misma URL
     y el mismo contenedor (por nombre).
   - Pestañas locales sin pareja → `removeTab`.
   - Pestañas remotas con pareja → `moveTab` a su posición. Sin pareja → `createTab`.
2. **Crear primero, cerrar después**: crea las pestañas nuevas (en su contenedor, con `createTabInContainer`) y las mete
   en el grupo antes de cerrar las sobrantes. Si cerrara primero y todas fueran obsoletas, el grupo quedaría vacío y
   Firefox lo destruiría a mitad de proceso.
3. **Reordenar**: mueve cada pestaña a `índice base + posición remota`.
4. **Títulos personalizados**: `applyRemoteCustomTitle` en cada pestaña.
5. **Propiedades del grupo**: título, color y plegado con `tabGroups.update`.

Ejemplo: local `[A, B, C]`, remoto `[C, A, D]` → cerrar `B`, crear `D`, mover `C` a 0, `A` a 1 y `D` a 2.

---

## 6. Abrir un grupo sincronizado en este dispositivo

**Disparador:** botón **Abrir** en "Grupos sincronizados (cerrados aquí)" (`popup.ts:273`).

1. `findLocalNameConflicts(title)` busca grupos locales no compartidos con el mismo nombre (sin distinguir mayúsculas ni
   espacios alrededor).
2. Sin conflicto → `openGroup` (`groupActions.ts:171`):
   - crea cada pestaña en la ventana actual y en su contenedor,
   - las agrupa con `tabs.group` y aplica título, color y plegado,
   - guarda el mapeo y la instantánea.
3. Con conflicto → [flujo 7](#7-conflicto-de-nombre-al-abrir).

---

## 7. Conflicto de nombre al abrir

**Disparador:** se intenta abrir un grupo sincronizado y ya existe un grupo local no compartido con el mismo nombre.

El popup muestra opciones (`renderConflictChoice`, `popup.ts:212`). Si hay varios grupos locales con ese nombre, primero
pide elegir uno. Después `runMergeChoice` (`src/popup/conflictChoice.ts`) ejecuta:

| Opción                  | Función                              | Resultado                                                     |
|-------------------------|--------------------------------------|---------------------------------------------------------------|
| Renombrar el local      | `renameLocalGroupToAvoidConflict` + `openGroup` | El local pasa a "Nombre (local)", "(local 2)"… y se abre el sincronizado como grupo nuevo |
| Conservar mis pestañas  | `adoptLocalOverSynced`               | El grupo local se enlaza al `syncId` y su contenido sobrescribe la nube |
| Conservar las de la nube| `adoptSyncedOverLocal`               | `applyRemoteGroup` deja el local igual que la nube (puede cerrar pestañas), luego se enlaza |
| Fusionar                | `mergeLocalAndSynced`                | Añade al final las pestañas remotas que no estén ya (`computeMergeAdditions`), se enlaza y sube el resultado |

Las tres últimas terminan en `linkAndPush` (`groupActions.ts:210`): releer el estado local, guardar el mapeo, escribir en
`storage.sync` y guardar la instantánea.

---

## 8. Cerrar un grupo y desaparición de grupos

Un grupo compartido puede desaparecer del navegador por cuatro motivos. `tabGroups.onRemoved` es el mismo evento en
todos, así que `handleGroupRemoved` (`localListeners.ts:127`) los distingue:

| Situación                                       | Cómo se detecta                                             | Efecto                                     |
|-------------------------------------------------|-------------------------------------------------------------|--------------------------------------------|
| **Cerrar** desde el popup                       | `closeGroup` dejó una marca en `storage.local` (`intentionalClose.ts`) | Quita mapeo e instantánea. Sigue en la nube, se puede reabrir |
| Se cerró la ventana o el navegador              | `windows.onRemoved` en los últimos 2 s                      | No toca nada: Firefox lo restaurará y el [re-enlace](#11-re-enlace-tras-reiniciar-firefox) lo recupera |
| Se cerró el grupo entero de golpe desde Firefox | Tenía más de 1 pestaña en la ráfaga de cierres (150 ms)    | Igual que Cerrar: se mantiene en la nube   |
| Se vació pestaña a pestaña                      | Tenía exactamente 1 pestaña justo antes                     | Se **borra de la nube** (`removeSyncedGroup`) en todos los dispositivos |

Si no se puede saber el tamaño previo (por ejemplo, el background acaba de reiniciarse), se elige conservar para no
perder datos.

```mermaid
flowchart TD
    A["tabGroups.onRemoved"] --> B{"¿mapeado?"}
    B -- no --> Z["nada"]
    B -- sí --> C{"¿marca de cierre intencionado?"}
    C -- sí --> K["quitar mapeo + instantánea<br/>(sigue en la nube)"]
    C -- no --> D{"¿su ventana se cerró hace menos de 2 s?"}
    D -- sí --> Z2["conservar todo (se re-enlaza al reiniciar)"]
    D -- no --> E{"¿tenía 1 sola pestaña antes de cerrarse?"}
    E -- no --> K
    E -- sí --> X["borrar group:id de storage.sync<br/>+ mapeo + instantánea"]
```

---

## 9. Borrar un grupo en todos los dispositivos

**Disparador:** botón **Borrar** en cualquiera de las secciones de grupos sincronizados.

`deleteGroupEverywhere` (`groupActions.ts:318`) elimina `group:<syncId>` de `storage.sync` y su error guardado. Cada
dispositivo recibe el borrado por `storage.onChanged` ([flujo 4](#4-recepción-de-cambios-remotos)) y, si lo tenía
abierto, desvincula el grupo sin cerrar sus pestañas. En el dispositivo que borra, el mapeo se limpia por esa misma vía.

---

## 10. Sincronizar ahora

**Disparador:** botón de sincronizar del popup (`popup.ts:406-421`).

`forceSyncNow` (`groupActions.ts:330`) lee todos los grupos de `storage.sync` y, para cada uno abierto aquí, ejecuta
`applyRemoteGroup` y guarda la instantánea. Es una recuperación manual por si el script de fondo estuvo suspendido y se
perdió algún `storage.onChanged`. Solo **trae** cambios de la nube, no sube los locales.

---

## 11. Re-enlace tras reiniciar Firefox

**Problema:** al restaurar la sesión, Firefox recrea los grupos de pestañas, a veces con ids nuevos. Entonces el mapa
`localGroupId → syncId` apuntaría a ids que ya no existen o que ahora pertenecen a otro grupo.

**Disparador:** `runtime.onStartup`, repetido a los 0, 3, 10 y 30 s porque la restauración puede tardar.

`relinkRestoredGroups` (`src/lib/relink.ts:23`), para cada mapeo guardado:

1. Si el grupo sincronizado ya no existe en la nube → borra el mapeo.
2. Si el id local existe y tiene el mismo título → el mapeo sigue siendo válido.
3. Si no, busca un grupo local restaurado con el mismo título (no reclamado aún) y elige el que comparta más URLs con
   la versión sincronizada. Lo enlaza y borra la instantánea para que la siguiente sincronización suba el estado real.
4. Si no hay candidato y el id viejo ya pertenece a otro grupo → borra el mapeo (si no, ese grupo ajeno sobrescribiría
   la nube). Si el id viejo no existe todavía → lo conserva para el siguiente intento.

Después `relinkAndPush` (`index.ts:28`) ejecuta `runSyncLocalGroup` en los grupos re-enlazados.

---

## 12. Títulos personalizados de pestaña

**Renombrar** (clic derecho en una pestaña → "Renombrar pestaña"):

```mermaid
sequenceDiagram
    actor U as Usuario
    participant M as tabRenameMenu (background)
    participant W as Ventana renameTab
    participant T as tabTitle
    participant Pg as Página web
    participant LL as localListeners
    U->>M: menú "Renombrar pestaña"
    M->>W: windows.create(renameTab/index.html?tabId&title)
    U->>W: escribe título y confirma
    W->>T: setCustomTitle (sessions.setTabValue)
    W->>Pg: applyCustomTitle (scripting.executeScript → installTitleOverride)
    W->>M: mensaje TAB_CUSTOM_TITLE_CHANGED
    M->>LL: scheduleSyncForTabId → flujo 3
```

- El menú solo se muestra si la pestaña admite scripts (`isTabRenamable`, `tabTitle.ts:47`): no sale en `about:`,
  `moz-extension:`, etc.
- `installTitleOverride` (`titleOverride.ts`) fija `document.title` y usa un `MutationObserver` para volver a fijarlo si
  la página lo cambia.
- **Al navegar o recargar**, el content script (`src/content/index.ts`) pide el título al background con el mensaje
  `sync-tab-groups/get-custom-title`. El background lo lee de `sessions.getTabValue` (`tabRenameMenu.ts:141-151`) y el
  script lo vuelve a aplicar.
- **Restablecer título** borra el valor y recarga la pestaña (`handleReset`, `tabRenameMenu.ts:58`).
- **Sincronización**: el título personalizado viaja en `SyncedTab.customTitle`. En destino lo aplica
  `applyRemoteCustomTitle` (`tabTitle.ts:80`) durante la reconciliación.

---

## 13. Pestaña Nube: cuota y borrado total

`src/popup/cloudPanel.ts` + `src/lib/cloudStorage.ts`:

- **Uso**: `storage.sync.getBytesInUse(null)` frente a la cuota de 100 KB (`SYNC_QUOTA_BYTES = 102400`). Avisa a partir
  del 80 %.
- **Restablecer datos de la nube** (con confirmación): `resetCloudData` borra mapeos, instantáneas y errores locales y
  después `storage.sync.clear()`. Los demás dispositivos reciben los borrados (flujo 4) y sus pestañas quedan como
  grupos locales normales.

---

## 14. Errores de escritura

`storage.sync` limita cada elemento a 8 KB (`SYNC_ITEM_QUOTA_BYTES`). Un grupo con muchas pestañas o URLs largas puede
superarlo.

- `writeSyncedGroup` (`syncErrors.ts:63`) convierte el rechazo en `SyncWriteError` con motivo `tooLarge` (si el JSON
  supera 8 KB) o `writeFailed`.
- `pushSyncedGroup` (`:78`) guarda ese motivo en `storage.local.syncErrors[syncId]`. El popup lo muestra bajo el grupo y
  se borra en la siguiente escritura o recepción correcta.

---

## 15. Modo debug y diagnóstico

- **Activar**: triple clic en el logo del popup (`popup.ts:386-403`). Se guarda en `storage.local.debugMode`. En
  instalaciones de desarrollo (`installType === 'development'`) el registro está siempre activo (`devMode.ts`).
- **Registro**: `devLog` escribe en la consola y guarda las últimas 400 entradas en `storage.local.debugLog`.
- **Volcado**: clic en la insignia "debug" → `buildDebugDump` (`diagnostics.ts:109`) reúne el estado completo (grupos,
  pestañas con URL, mapeos, instantáneas, log, versión de Firefox y user agent). Se copia **al portapapeles** y a la
  consola. No se envía a ningún sitio.
