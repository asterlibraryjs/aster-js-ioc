# Logging & Configuration

`@aster-js/ioc` ships with three built-in core services that register directly on `ServiceCollection`:

- **Logging (`ILogger`, `@Logger`, `ILoggerSink`, `ConsoleLoggerSink`)** — Structured, scope-aware, bundler-safe logging with longest-prefix category filtering.
- **Runtime Configuration (`IConfiguration<T>`)** — Deep-cloned mutable application configuration with deep-merge updates and change events.
- **Clock (`IClock`)** — Injectable time source used by `DefaultLogger` for UTC timestamps.

---

## Logging (`ILogger`)

### 1. Registering Console Logging

Call `services.addConsoleLogger(...)` with either a `LogLevel` or a `ConsoleLoggerSinkOptions` object:

```ts
import { IoCKernel, LogLevel } from "@aster-js/ioc";

const kernel = IoCKernel.create()
    .configure(services => {
        services.addConsoleLogger({
            level: LogLevel.info,
            categoryLevels: {
                "my-app/http": LogLevel.debug,
                "my-app/http/retry": LogLevel.trace
            },
            includeEmptyProperties: false,
            useConsoleTrace: false
        });
    })
    .build();
```

Under the hood, `addConsoleLogger(levelOrOptions)` performs three registrations:
1. `services.addSystemClock()` (`tryAddSingleton(SystemClock)`) — registers `IClock` only if none is registered yet.
2. `services.addSingleton(ConsoleLoggerSink, { baseArgs: [levelOrOptions] })` — adds a `ConsoleLoggerSink` as an `ILoggerSink`.
3. `services.tryAddScoped(DefaultLogger)` — registers `DefaultLogger` as **scoped**, so each child `IIoCModule` automatically tags its `LogEvent.scope` with its own `module.path` (e.g. `"root"`, `"root/checkout"`).

> **Tip**: Register a custom `IClock` **before** calling `addConsoleLogger(...)` in tests so timestamps are deterministic.

---

### 2. Bundler-Safe Categorized Logging (`@Logger` & `forContext`)

Minifiers and bundlers mangle `class.name` / `this.constructor.name`, making class-name-derived logger categories unreadable in production. Use the `@Logger(...)` parameter decorator with an explicit string literal or `ServiceIdentifier`:

```ts
import { ServiceIdentifier, ServiceContract, Logger, ILogger } from "@aster-js/ioc";

export const IOrderService = ServiceIdentifier<IOrderService>({
    namespace: "shop",
    name: "IOrderService",
    unique: true
});
export interface IOrderService {
    submit(orderId: string): void;
}

@ServiceContract(IOrderService)
export class OrderService implements IOrderService {
    constructor(
        // Uses IOrderService.toString() => "shop/IOrderService"
        @Logger(IOrderService) private readonly _logger: ILogger
    ) { }

    submit(orderId: string): void {
        // Derive a nested sub-category => "shop/IOrderService:ord-42"
        const orderLog = this._logger.forContext?.(orderId) ?? this._logger;
        orderLog.info("Submitting order {OrderId}", orderId);
    }
}
```

#### `@Logger` Details
```ts
export function Logger(
    category: string | ServiceIdentifier,
    optional?: boolean
): ParameterDecorator;
```
- Accepts a non-empty string (trimmed) or any `ServiceIdentifier` (converted via `.toString()`, yielding `"namespace/name"`).
- Throws immediately at decoration time if the category trims to an empty string.
- Set `optional = true` (`@Logger("shop/Feature", true)`) to inject `undefined` when no `ILogger` is registered.
- **Test mock compatibility**: If a plain mock `ILogger` without `forContext` is registered, `@Logger` gracefully falls back to the mock instance without throwing.
- **Nested `forContext`**: Calling `logger.forContext("sub")` on an already-categorized `ContextLogger` joins categories with `:` (e.g. `"shop/Orders"` → `"shop/Orders:batch-1"`). Empty/whitespace sub-categories return `this`.

You can also inject an uncategorized scope logger directly via `@ILogger` (or `@Optional(ILogger)`).

---

### 3. Structured Message Templates & `LogLevel`

`LogLevel` is a standard runtime TypeScript `enum` (safe under `isolatedModules`):

| `LogLevel` | Value | `ILogger` Method | `ConsoleLoggerSink` Output |
| :--- | :---: | :--- | :--- |
| `LogLevel.trace` | `0` | `trace(template, ...params)` | `console.trace(...)` (or `console.debug("[TRACE] ...", ...)` when `useConsoleTrace: false`) |
| `LogLevel.debug` | `1` | `debug(template, ...params)` | `console.debug(...)` |
| `LogLevel.info` | `2` | `info(template, ...params)` | `console.info(...)` |
| `LogLevel.warn` | `3` | `warn(err, template, ...params)` | `console.warn(...)` |
| `LogLevel.error` | `4` | `error(err, template, ...params)` | `console.error(...)` |
| `LogLevel.critical` | `5` | `critical(err, template, ...params)` | `console.error(...)` |

Notice that `warn`, `error`, and `critical` (and generic `log`) take `err: unknown` as their first argument (pass `null` when there is no error object).

#### Template Placeholders
Placeholders match `/\{([\w]+)\}/gi` and bind positional `params` in order of first appearance:

```ts
logger.warn(null, "Retrying {Operation} (attempt {Attempt}/{Max}) for {Operation}", "sync", 2, 5, { extra: true });
// event.message => "Retrying sync (attempt 2/5) for sync"
// event.properties => {
//   Operation: "sync",
//   Attempt: 2,
//   Max: 5,
//   [LogEvent.template]: "Retrying {Operation} (attempt {Attempt}/{Max}) for {Operation}",
//   [LogEvent.extraValues]: [{ extra: true }]
// }
```

- Repeated `{SameName}` placeholders reuse the already-captured value without consuming another positional argument.
- Prototype property names (e.g., `{hasOwnProperty}`, `{toString}`) are handled safely via `Object.prototype.hasOwnProperty.call`.
- Extra arguments beyond the template placeholders are stored in `event.properties[LogEvent.extraValues]`.
- **Zero-cost short-circuiting**: `DefaultLogger` checks `isEnabled(logLevel, category)` before parsing templates or allocating `LogEvent`. For expensive argument computation, guard with `if (logger.isEnabled?.(LogLevel.debug))`.

---

### 4. `ConsoleLoggerSink` Category Filtering & Runtime Control

```ts
export interface ConsoleLoggerSinkOptions {
    /** Default minimum log level when no category rule matches. */
    readonly level: LogLevel;
    /** Optional longest-prefix category overrides (e.g. { "my-app/bus": LogLevel.warn }). */
    readonly categoryLevels?: Readonly<Record<string, LogLevel>>;
    /** When false, omits the properties arg from console calls if no template params or extraValues exist. Default: true. */
    readonly includeEmptyProperties?: boolean;
    /** When false, emits trace logs via console.debug with a "[TRACE]" prefix instead of console.trace. Default: true. */
    readonly useConsoleTrace?: boolean;
}
```

#### Longest-Prefix Category Matching
`ConsoleLoggerSink` picks the longest matching prefix from `categoryLevels` where the prefix either equals the category or is followed by a segment separator (`/`, `:`, or `.`):
- Prefix `"luna"` matches `"luna"`, `"luna/shell"`, `"luna:init"`, and `"luna.core"` — but does **not** match `"lunatic"`.
- Given `{ "luna": LogLevel.info, "luna/terminal": LogLevel.trace }`, category `"luna/terminal/Session"` resolves to `LogLevel.trace`.

#### Formatted Output
```text
[12:00:00.000] [root/checkout] [shop/IOrderService:ord-42] Submitting order ord-42
```

#### Adjusting Levels at Runtime
`ConsoleLoggerSink` exposes `setLevel(level)` and `setCategoryLevel(prefix, level | undefined)` for live diagnostics:

```ts
import { ConsoleLoggerSink, ILoggerSink, LogLevel } from "@aster-js/ioc";

const consoleSink = [...kernel.services.getAll(ILoggerSink)]
    .find((s): s is ConsoleLoggerSink => s instanceof ConsoleLoggerSink);

consoleSink?.setLevel(LogLevel.warn);
consoleSink?.setCategoryLevel("shop/IOrderService", LogLevel.debug);
consoleSink?.setCategoryLevel("shop/IOrderService", undefined); // Remove override
```

---

### 5. Custom `ILoggerSink` Implementations

`DefaultLogger` injects `@Many(ILoggerSink)`, so you can register any number of sinks alongside (or instead of) `ConsoleLoggerSink` (note that `ILoggerSink` is declared with `{ namespace: "local", unique: false }`, whereas `ILogger`, `IConfiguration`, and `IClock` use `{ namespace: "@aster-js/ioc", unique: true }`):

```ts
import { ServiceContract, ILoggerSink, LogEvent, LogLevel } from "@aster-js/ioc";

@ServiceContract(ILoggerSink)
export class TelemetryLoggerSink implements ILoggerSink {
    isEnabled(logLevel: LogLevel, _category?: string): boolean {
        return logLevel >= LogLevel.error;
    }

    log(event: LogEvent): void {
        // Forward structured event.scope, event.category, event.message, event.properties, event.err
    }
}

// Registration:
services
    .addConsoleLogger(LogLevel.info)
    .addSingleton(TelemetryLoggerSink);
```

---

## Runtime Configuration (`IConfiguration<T>`)

Use `IConfiguration<T>` when application settings are loaded at startup and may change dynamically at runtime.

```ts
import { DisposableHost } from "@aster-js/core";
import { IoCKernel, IConfiguration } from "@aster-js/ioc";

export interface AppConfig {
    readonly environment: string;
    readonly api: {
        readonly baseUrl: string;
        readonly timeoutMs: number;
    };
}

export class ApiSettingsWatcher extends DisposableHost {
    constructor(@IConfiguration private readonly _config: IConfiguration<AppConfig>) {
        super();
        this.registerForDispose(
            this._config.onDidUpdated((key, newValue) => {
                console.log("Config changed:", key, newValue);
            })
        );
    }

    get baseUrl(): string {
        return this._config.values.api.baseUrl;
    }
}

const kernel = IoCKernel.create()
    .configure(services => {
        services
            .addConfiguration<AppConfig>({
                environment: "development",
                api: { baseUrl: "http://localhost:3000", timeoutMs: 5000 }
            })
            .addScoped(ApiSettingsWatcher);
    })
    .build();

const config = kernel.services.get(IConfiguration, true) as IConfiguration<AppConfig>;

// Top-level update:
config.update({ environment: "production" });

// Nested plain objects are deep-merged at runtime without mutating the patch object
// (note: `update` is typed as shallow `Partial<T>` in TypeScript):
config.update({ api: { baseUrl: "http://localhost:3000", timeoutMs: 10000 } });
// Emits onDidUpdated("api", { baseUrl: "http://localhost:3000", timeoutMs: 10000 })
```

### `IConfiguration<T>` Guarantees
- Initial values are deep-cloned via `structuredClone(config)` so external mutations do not corrupt stored configuration.
- `update(partial)` deep-merges nested plain objects via `utils.deepAssign` without mutating `partial`.
- `onDidUpdated` fires once per top-level key present in `partial` whose value is `!== undefined`, passing `(key, mergedTopLevelValue)`.
- `Configuration` extends `DisposableHost` and disposes its internal `EventEmitter` when the owning container disposes.

---

## Static Layered Options (`@Options`) vs. `IConfiguration<T>`

`@aster-js/ioc` provides two complementary configuration patterns:

| Feature | `@Options(IMyOptions)` | `@IConfiguration` (`IConfiguration<T>`) |
| :--- | :--- | :--- |
| **Use case** | Library/module defaults overridden by consumers or child scopes | Application-wide settings that may change at runtime |
| **Registration** | Multiple `services.addInstance(IMyOptions, partial)` calls across root & child scopes | Single `services.addConfiguration(initialConfig)` |
| **Resolution** | Deep-merged in `ResolutionOrder.rootFirst` order at injection time | Singleton instance with `values`, `update()`, and `onDidUpdated` |
| **Missing registration** | Injects `{}` (never throws) | Throws unless `@Optional(IConfiguration)` is used |

### Example: Layered `@Options`

```ts
import { ServiceIdentifier, Options, IoCKernel } from "@aster-js/ioc";

export const IHttpOptions = ServiceIdentifier<IHttpOptions>({
    namespace: "my-lib",
    name: "IHttpOptions",
    unique: true
});

export interface IHttpOptions {
    readonly baseUrl: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly retry: { readonly count: number; readonly delayMs: number };
}

export class HttpClient {
    constructor(@Options(IHttpOptions) readonly options: IHttpOptions) { }
}

const root = IoCKernel.create()
    .configure(services => {
        services.addInstance(IHttpOptions, {
            baseUrl: "/api",
            headers: { Accept: "application/json" },
            retry: { count: 3, delayMs: 100 }
        });
    })
    .build();

const child = root.createChildScope("admin")
    .configure(services => {
        services.addScoped(HttpClient);
        services.addInstance(IHttpOptions, {
            headers: { "X-Role": "admin" },
            retry: { delayMs: 500 }
        });
    })
    .build();

// Merged options in child:
// {
//   baseUrl: "/api",
//   headers: { Accept: "application/json", "X-Role": "admin" },
//   retry: { count: 3, delayMs: 500 }
// }
```

- Nested plain objects are deep-merged without mutating source objects.
- Arrays are replaced by the overriding value.
- Class instances inside options are preserved by reference.
- `undefined` properties in a child override do **not** erase parent values.

---

## Clock (`IClock`)

`IClock` provides an injectable time source (`now(): Date` and `utcNow(): Date`) used by `DefaultLogger` for `LogEvent.time`:

```ts
import { IoCKernel, IClock, LogLevel } from "@aster-js/ioc";

class FixedClock implements IClock {
    now(): Date { return new Date(2025, 0, 1, 12, 0, 0, 0); }
    utcNow(): Date { return new Date(2025, 0, 1, 12, 0, 0, 0); }
}

const kernel = IoCKernel.create()
    .configure(services => {
        // Register custom IClock before addConsoleLogger() so tryAddSingleton(SystemClock) preserves it
        services
            .addSingleton(IClock, FixedClock)
            .addConsoleLogger(LogLevel.info);
    })
    .build();
```

Call `services.addSystemClock()` to register the built-in system clock directly (uses `tryAddSingleton`, so any earlier `IClock` registration wins).
