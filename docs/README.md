# Documentación técnica de Sync Tab Groups

Esta carpeta explica cómo funciona la extensión por dentro, para poder seguir cada flujo de trabajo desde el clic del
usuario (o el evento del navegador) hasta el código que lo resuelve.

| Documento                                  | Qué explica                                                                 |
|--------------------------------------------|-----------------------------------------------------------------------------|
| [arquitectura.md](arquitectura.md)         | Contextos de ejecución, mapa de módulos, permisos del manifest y compilación |
| [flujos.md](flujos.md)                     | Cada flujo de trabajo paso a paso, con diagramas y referencias al código     |
| [almacenamiento.md](almacenamiento.md)     | Modelo de datos, claves de `storage.sync` y `storage.local`, privacidad      |

## Resumen en un minuto

- Es una extensión de Firefox (Manifest V3, Firefox 140 o superior) escrita en TypeScript y compilada con Vite.
- Un grupo de pestañas "compartido" se guarda como un objeto JSON en `browser.storage.sync` con la clave
  `group:<syncId>`. Firefox Sync replica ese almacenamiento entre los dispositivos de la misma cuenta de Mozilla.
  La extensión no tiene servidor propio ni hace peticiones de red.
- Cada dispositivo guarda en `browser.storage.local` (no sincronizado) qué grupo local corresponde a cada `syncId`, una
  instantánea del último estado sincronizado y un identificador aleatorio del dispositivo.
- **Envío:** los eventos de pestañas y grupos programan, con 500 ms de espera, una lectura del grupo local. Si difiere
  de la instantánea, se escribe en `storage.sync`.
- **Recepción:** `storage.onChanged` (área `sync`) avisa de los cambios de otros dispositivos. El *reconciliador* deja el
  grupo local igual que el remoto: crea, cierra y reordena pestañas y aplica título, color y estado plegado.

```mermaid
flowchart LR
    subgraph A["Dispositivo A"]
        EA["Eventos tabs / tabGroups"] --> LA["localListeners.ts"]
        LA -->|"set group:id"| SA[("storage.sync")]
    end
    SA <-->|"Firefox Sync<br/>(cuenta de Mozilla)"| SB
    subgraph B["Dispositivo B"]
        SB[("storage.sync")] -->|"storage.onChanged"| RB["remoteListener.ts"]
        RB --> CB["reconciler.ts<br/>applyRemoteGroup"]
        CB --> TB["Pestañas y grupo local"]
    end
```

Las referencias del tipo `archivo.ts:línea` corresponden a la versión 0.7.0 (commit `eb5f6fc`). Si el código cambia,
los nombres de función citados siguen siendo la referencia más estable.
