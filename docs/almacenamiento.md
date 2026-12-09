# Almacenamiento y privacidad

## Modelo de datos (`src/lib/model.ts`)

```ts
interface SyncedGroup {
  id: string;          // syncId (UUID), también en la clave group:<id>
  title: string;
  color: string;       // color de tabGroups (blue, red, ...)
  collapsed: boolean;
  tabs: SyncedTab[];
  updatedAt: number;   // Date.now() de la última escritura
  updatedBy: string;   // deviceId del dispositivo que escribió
}

interface SyncedTab {
  url: string;
  title: string;
  index: number;                         // posición dentro del grupo
  customTitle?: string;                  // título puesto con "Renombrar pestaña"
  container?: SyncedContainer | null;    // null = sin contenedor; ausente = desconocido (versiones antiguas)
}

interface SyncedContainer { name: string; color: string; icon: string; }
```

Los contenedores se identifican **por nombre**: el `cookieStoreId` cambia en cada dispositivo y nunca se sincroniza
(`containers.ts`). En destino se busca un contenedor con ese nombre y, si no existe, se crea.

## `browser.storage.sync` (compartido entre dispositivos)

| Clave            | Valor          | Escrito por                                                               |
|------------------|----------------|---------------------------------------------------------------------------|
| `group:<syncId>` | `SyncedGroup`  | `shareGroup`, `syncLocalGroup`, `linkAndPush` (todas vía `syncStorage.setSyncedGroup`) |

Borrado por `deleteGroupEverywhere`, `handleGroupRemoved` (grupo vaciado) y `resetCloudData` (`clear()`).

Límites de Firefox: 100 KB en total y 8 KB por elemento. Requiere tener Firefox Sync activo con "Complementos" marcado.
Sin eso, los datos se quedan en el dispositivo.

## `browser.storage.local` (solo este dispositivo)

| Clave                      | Contenido                                            | Módulo                 |
|----------------------------|------------------------------------------------------|------------------------|
| `deviceId`                 | UUID aleatorio del dispositivo                        | `deviceId.ts`          |
| `localGroupMap`            | `{ "<localGroupId>": "<syncId>" }`                    | `localGroupMap.ts`     |
| `groupSnapshots`           | `{ "<syncId>": SyncedGroup }` último estado sincronizado | `snapshot.ts`       |
| `syncErrors`               | `{ "<syncId>": "tooLarge" \| "writeFailed" }`         | `syncErrors.ts`        |
| `intentionalCloseMarkers`  | ids de grupos cerrados a propósito desde el popup     | `intentionalClose.ts`  |
| `debugMode`                | `true` / `false`                                      | `devMode.ts`           |
| `debugLog`                 | Últimas 400 entradas del registro (solo en modo debug) | `devLog.ts`           |

Las escrituras de lectura-modificación-escritura (mapa, instantáneas, errores) pasan por una cola en serie
(`serialQueue.ts`) para que dos operaciones simultáneas no se pisen. Esa cola vive en memoria, así que solo ordena
las escrituras dentro de un mismo contexto: el popup y el background tienen colas independientes y, en teoría, una
escritura de cada uno sobre la misma clave podría solaparse y perder una actualización.

## Otros almacenes

- **Títulos personalizados**: `browser.sessions.setTabValue(tabId, 'customTitle', ...)`. Van ligados a la pestaña y
  sobreviven a la restauración de sesión.

## Privacidad: qué sale del dispositivo

- La extensión **no hace ninguna petición de red**: no hay `fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon` ni
  URLs externas en el código. Tampoco tiene analítica ni carga scripts remotos.
- Lo único que sale es lo que se escribe en `storage.sync`: título, color y estado de los **grupos compartidos** y, de
  sus pestañas, URL, título, título personalizado y nombre/color/icono del contenedor. Lo transporta Firefox Sync
  (servidores de Mozilla, cifrado de extremo a extremo con la cuenta del usuario).
- Los grupos que no se comparten nunca se escriben en `storage.sync`.
- El content script que se inyecta en todas las páginas solo pide su título personalizado y modifica `document.title`.
  No lee el contenido de la página.
- El volcado de depuración solo va al portapapeles y a la consola, y solo cuando el usuario lo pide.
- El manifest declara `data_collection_permissions: ["none"]`.
