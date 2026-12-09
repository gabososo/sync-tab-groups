# Arquitectura

## Contextos de ejecución

Una WebExtension corre en varios contextos aislados que no comparten memoria. Se comunican con mensajes
(`runtime.sendMessage`) o a través de `storage`.

| Contexto            | Punto de entrada               | Cuándo corre                                    | Responsabilidad                                                        |
|---------------------|--------------------------------|-------------------------------------------------|------------------------------------------------------------------------|
| Background          | `src/background/index.ts`      | Siempre (script de fondo, puede suspenderse)   | Escuchar eventos locales y remotos, re-enlazar grupos al arrancar, menú contextual |
| Popup               | `src/popup/popup.ts`           | Mientras el popup de la barra está abierto     | Mostrar grupos y ejecutar las acciones del usuario (compartir, abrir, cerrar, borrar, conflictos, nube) |
| Content script      | `src/content/index.ts`         | En cada página web (`<all_urls>`, `document_start`) | Pedir al background el título personalizado de la pestaña y fijarlo en `document.title` |
| Ventana de renombrar| `src/renameTab/renameTab.ts`   | Al elegir "Renombrar pestaña" en el menú        | Pedir el nuevo título y guardarlo                                      |

Importante: las acciones del popup (por ejemplo `shareGroup` u `openGroup`) se ejecutan **en el contexto del popup**,
llamando directamente a las funciones de `src/lib/`. No pasan por el background. Por eso algunos estados que ambos
contextos necesitan, como la marca de "cierre intencionado", viajan por `storage.local` (`src/lib/intentionalClose.ts`).

```mermaid
flowchart TB
    subgraph BG["Background (src/background)"]
        IDX["index.ts<br/>arranque + onStartup"]
        LL["localListeners.ts<br/>eventos locales → envío"]
        RL["remoteListener.ts<br/>storage.onChanged → recepción"]
        TRM["tabRenameMenu.ts<br/>menú contextual + mensajes"]
    end
    subgraph POP["Popup (src/popup)"]
        PP["popup.ts<br/>pestaña Grupos"]
        CP["cloudPanel.ts<br/>pestaña Nube"]
        CC["conflictChoice.ts"]
    end
    CS["Content script<br/>src/content/index.ts"]
    RT["Ventana renombrar<br/>src/renameTab"]
    LIB["src/lib/*<br/>lógica compartida"]
    ST[("storage.sync / storage.local")]

    IDX --> LL & RL & TRM
    LL & RL & TRM --> LIB
    PP & CP & CC --> LIB
    RT --> LIB
    LIB --> ST
    CS -- "GET_CUSTOM_TITLE" --> TRM
    RT -- "TAB_CUSTOM_TITLE_CHANGED" --> TRM
```

## Mapa de módulos (`src/lib/`)

| Módulo                 | Qué hace                                                                                       |
|------------------------|------------------------------------------------------------------------------------------------|
| `model.ts`             | Tipos `SyncedGroup`, `SyncedTab`, `SyncedContainer`; prefijo de clave `group:`; comparaciones   |
| `syncStorage.ts`       | Única puerta a `storage.sync` para grupos: leer todos, leer uno, escribir, borrar              |
| `syncErrors.ts`        | Envuelve la escritura en `storage.sync`, detecta errores (tamaño > 8 KB) y los guarda para el popup |
| `localState.ts`        | Lee un grupo local del navegador y lo convierte en un `SyncedGroup`                            |
| `reconciler.ts`        | Calcula y aplica las diferencias entre un grupo local y uno remoto                             |
| `groupActions.ts`      | Acciones de alto nivel del popup: compartir, abrir, cerrar, borrar, resolver conflictos, sincronizar ahora |
| `localGroupMap.ts`     | Mapa `localGroupId → syncId` en `storage.local`                                                |
| `snapshot.ts`          | Última versión sincronizada de cada grupo, para no reescribir si no hay cambios                |
| `deviceId.ts`          | UUID aleatorio del dispositivo, para ignorar el eco de las propias escrituras                  |
| `relink.ts`            | Tras reiniciar Firefox, vuelve a asociar los grupos restaurados (que cambian de id) con su `syncId` |
| `intentionalClose.ts`  | Marca "este grupo se cerró a propósito desde el popup"                                         |
| `tabGroupTracking.ts`  | Detecta a qué grupo entra o de cuál sale una pestaña                                           |
| `containers.ts`        | Traduce contenedores (Multi-Account Containers) a nombre/color/icono y los recrea en destino    |
| `tabTitle.ts`, `titleOverride.ts` | Títulos personalizados de pestaña (guardados con `sessions.setTabValue`) e inyección en la página |
| `cloudStorage.ts`      | Uso de cuota de `storage.sync` y borrado total de la nube                                      |
| `serialQueue.ts`       | Cola que ejecuta tareas asíncronas una tras otra (evita carreras en lecturas-escrituras)       |
| `devLog.ts`, `devMode.ts`, `diagnostics.ts` | Registro de depuración y volcado de estado (solo en modo debug)         |
| `i18n.ts`, `messages.ts` | Traducciones y nombres de los mensajes internos                                              |

## Permisos del manifest (`public/manifest.json`)

| Permiso                 | Para qué se usa                                                                            |
|-------------------------|--------------------------------------------------------------------------------------------|
| `tabs`                  | Leer URL, título e índice de las pestañas; crear, mover y cerrar pestañas                   |
| `tabGroups`             | Leer y modificar grupos (título, color, plegado) y escuchar sus eventos                    |
| `storage`               | `storage.sync` (datos compartidos) y `storage.local` (estado del dispositivo)              |
| `contextMenus`          | Entradas "Renombrar pestaña" y "Restablecer título" en el menú de pestaña                  |
| `sessions`              | Guardar el título personalizado asociado a la pestaña (`sessions.setTabValue`)             |
| `scripting` + `<all_urls>` | Inyectar `installTitleOverride` en la página para fijar el título personalizado          |
| `contextualIdentities`  | Leer y crear contenedores                                                                  |
| `cookies`               | No se llama a `browser.cookies`. En Firefox es necesario para trabajar con `cookieStoreId` (contenedores) |

El manifest declara `data_collection_permissions: ["none"]`: la extensión afirma no recoger datos.

## Compilación

- `vite.config.ts` genera cuatro bundles (`background`, `popup`, `content`, `renameTab`) en `dist/<nombre>/index.js` y
  copia `public/` (manifest, HTML, CSS, iconos, traducciones).
- El content script no puede importar nada (Firefox no lo carga como módulo ES), por eso `src/content/index.ts`
  duplica la función de `titleOverride.ts` y el nombre del mensaje de `messages.ts`.
- Única dependencia que entra en la extensión: `webextension-polyfill`. El resto (`vite`, `vitest`, `web-ext`,
  `typescript`, `archiver`) son herramientas de desarrollo.
- Scripts útiles (`package.json`): `bun run build`, `bun run test`, `bun run typecheck`, `bun run web-ext:run`
  (abre Firefox con la extensión cargada).
- CI (`.github/workflows/ci.yml`): typecheck y tests en cada PR y en `main`.
