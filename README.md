# `@aster-js/ioc`

Standalone, TypeScript-first Inversion of Control (IoC) and Dependency Injection container with hierarchical scopes, lazy factory proxies, lifecycle setup pipelines, structured logging, and reactive configuration — zero external framework lock-in.

## Key Features

- **Type-Safe `ServiceIdentifier` & `@ServiceContract`**: Leverage TypeScript declaration merging so a single symbol acts as both the interface type and the parameter injection decorator.
- **Hierarchical Containers & Scopes**: Create a root `IoCKernel` and nested child `IoCModule` scopes with `ServiceLifetime` (`transient`, `scoped`, `singleton`) and `ServiceScope` (`container`, `children`, `both`) visibility rules.
- **Expressive Injection Decorators**: `@IServiceId`, `@Inject`, `@InjectMany`, `@Optional`, `@Many`, `@Options` (root-to-child deep-merged options), and bundler-safe `@Logger`.
- **Lazy Factories & Circular Dependency Support**: Defer instantiation with `IServiceFactory` or `{ delayed: true }` proxies while preserving `instanceof` via `targetType`.
- **Async Startup & Teardown Lifecycle**: Chain `.configure()`, `.setup()`, `.setupMany()`, `.use()`, `.continueWithoutAwaiting()`, and `.catch()` on builders; dispose scopes cleanly via `[Symbol.dispose]()` (`IDisposable`).
- **Built-In Core Services**: Structured categorized logging (`ILogger`, `ConsoleLoggerSink`, `ILoggerSink`), mutable deep-merged configuration (`IConfiguration`), and testable time (`IClock`).

## Installation

```bash
npm install @aster-js/ioc
```

Enable experimental TypeScript parameter/class decorators in `tsconfig.json`:

```json
{
  "compilerOptions": {
    "experimentalDecorators": true
  }
}
```

## Quick Start

### 1. Define a Service Identifier and Implementation

Use TypeScript declaration merging to export the `ServiceIdentifier` value and `interface` type under the same name:

```ts
import { ServiceIdentifier, ServiceContract } from "@aster-js/ioc";

export const IHttpService = ServiceIdentifier<IHttpService>({
    namespace: "my-app",
    name: "IHttpService",
    unique: true
});

export interface IHttpService {
    get(url: string): Promise<string>;
}

@ServiceContract(IHttpService)
export class HttpService implements IHttpService {
    async get(url: string): Promise<string> {
        const res = await fetch(url);
        return res.text();
    }
}
```

`@ServiceContract(IHttpService)` links the class to its identifier so registration only needs `services.addSingleton(HttpService)` (without repeating the identifier).

### 2. Consume Dependencies with Injection Decorators

```ts
import { Logger, ILogger } from "@aster-js/ioc";
import { IHttpService } from "./http-service";

export class CustomerService {
    addresses: string[] = [];

    constructor(
        @IHttpService private readonly _http: IHttpService,
        @Logger("my-app/CustomerService") private readonly _logger: ILogger
    ) { }

    async loadAddresses(): Promise<void> {
        this._logger.info("Loading customer addresses");
        const raw = await this._http.get("/api/customers/addresses");
        this.addresses = JSON.parse(raw);
    }
}
```

### 3. Build, Start, and Dispose an `IoCKernel`

```ts
import { IDisposable } from "@aster-js/core";
import { IoCKernel, LogLevel } from "@aster-js/ioc";
import { HttpService } from "./http-service";
import { CustomerService } from "./customer-service";

const kernel = IoCKernel.create()
    .configure(services => {
        services
            .addConsoleLogger(LogLevel.info)
            .addSingleton(HttpService)
            .addSingleton(CustomerService);
    })
    .setup(CustomerService, svc => svc.loadAddresses())
    .build();

const started = await kernel.start();
if (!started) {
    // kernel.ready rejects with the setup error
    await kernel.ready;
}

// Create an isolated child scope inheriting parent singletons
const childScope = kernel.createChildScope("checkout")
    .configure(services => {
        // Child-only or overriding registrations
    })
    .build();

await childScope.start();

// Disposes child scopes, cached non-transient services, and abort tokens
IDisposable.safeDispose(kernel);
```

## Lifetimes & Scopes

| `ServiceLifetime` | Registration Methods | Instantiation Behavior |
| :--- | :--- | :--- |
| `ServiceLifetime.singleton` | `addSingleton` / `tryAddSingleton` / `addSingletonFactory` / `tryAddSingletonFactory` / `addInstance` | One instance created in the declaring container and shared across all descendants (when visible). |
| `ServiceLifetime.scoped` | `addScoped` / `tryAddScoped` / `addScopedFactory` / `tryAddScopedFactory` | One instance per `IoCModule` scope that resolves it; disposed when that scope disposes. |
| `ServiceLifetime.transient` | `addTransient` / `tryAddTransient` / `addTransientFactory` / `tryAddTransientFactory` | Fresh instance on every resolution; not cached or disposed by the container. |

*(Generic `addService(lifetime, ...)` and `addServiceFactory(lifetime, ...)` helpers are also available.)*

| `ServiceScope` | Visibility |
| :--- | :--- |
| `ServiceScope.both` *(default)* | Accessible in the declaring container and all child scopes. |
| `ServiceScope.container` | Accessible **only** in the declaring container. |
| `ServiceScope.children` | Accessible **only** in child scopes (cannot be resolved in the declaring container). |

## Injection Decorators

| Decorator | Purpose |
| :--- | :--- |
| `@IMyService` | Required dependency identified by a `ServiceIdentifier`. Throws if unregistered. |
| `@Optional(IMyService)` | Optional dependency; injects `undefined` when unregistered. |
| `@Many(IPlugin)` | Injects an array (`IPlugin[]`) of all matching registrations (child-first); `[]` when none exist. |
| `@Options(IMyOptions)` | Deep-merges all registered option fragments from root to child into a single plain object (`{}` if none). |
| `@Inject(MyClass, optional?)` | Injects an anonymous class registered without a `@ServiceContract`. |
| `@InjectMany(MyClass)` | Injects all registrations for an anonymous class constructor. |
| `@Logger(category, optional?)` | Injects a bundler/minifier-safe categorized `ILogger` bound to an explicit string or `ServiceIdentifier`. |

## Built-In Core Services

Register built-in services directly on `ServiceCollection`:

```ts
services
    .addConsoleLogger({
        level: LogLevel.info,
        categoryLevels: { "my-app/http": LogLevel.debug },
        includeEmptyProperties: false
    })
    .addConfiguration({ apiUrl: "https://api.example.com", timeoutMs: 5000 })
    .addSystemClock();
```

- **`ILogger` / `ILoggerSink` / `ConsoleLoggerSink`**: Scoped structured logger with `{Param}` templates, longest-prefix category filtering, and runtime level adjustments.
- **`IConfiguration<T>`**: Deep-cloned initial config with deep-merging `update(partial)` and `onDidUpdated` change events.
- **`IClock`**: Injectable clock (`now()`, `utcNow()`) for deterministic testing.

## AI-Ready Documentation

- **[`llms.txt`](./llms.txt)** — Concise LLM index & quick-start entry point.
- **[`AGENTS.md`](./AGENTS.md)** — Complete, self-contained AI coding-agent technical reference (every exported symbol, exact TypeScript signatures, lifetime/scope rules, decorators, setup lifecycle, disposal semantics, and pitfalls).

## Documentation Guides

| Guide | Topics Covered |
| :--- | :--- |
| [`doc/service-identifier.md`](./doc/service-identifier.md) | `ServiceIdentifier`, declaration merging, `unique` vs `Symbol` keys, `namespace` factories, `ServiceIdentifier.of` |
| [`doc/injection-methods.md`](./doc/injection-methods.md) | Implicit (`@ServiceContract`), explicit, and anonymous bindings; all injection decorators (`@Optional`, `@Many`, `@Options`, `@Inject`, `@InjectMany`, `@Logger`) |
| [`doc/factory.md`](./doc/factory.md) | `IServiceFactory.create`, `@ServiceFactory` classes, `targetType`, lazy proxies, and disposal rules |
| [`doc/provider.md`](./doc/provider.md) | `IServiceProvider`, `createInstance`, `resolve`, `IServiceAccessor` revocable proxies, `ServiceIdentity`, and hierarchy utilities |
| [`doc/logging-and-configuration.md`](./doc/logging-and-configuration.md) | `ILogger`, `@Logger`, `forContext`, `LogLevel`, category filtering, custom `ILoggerSink`, `IConfiguration`, and `@Options` |

## Commands

```bash
npm run build      # Compile ESM (lib/esm/) and CJS (lib/cjs/) TypeScript outputs
npm test           # Compile tests, bundle with Rollup, run Karma (Chrome)
npm run test:node  # Compile tests, bundle with Rollup, run Mocha in Node.js
npm run debug      # Run Karma in interactive debug mode
```
