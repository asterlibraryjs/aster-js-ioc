# Service Provider & Accessor

`IServiceProvider` is a core service automatically registered in every container scope (`ServiceScope.container`). It resolves registered services and instantiates classes with dependency injection.

## Manual Service Retrieval

```ts
import { IServiceProvider } from "@aster-js/ioc";

class FooService {
    constructor(@IServiceProvider private readonly _serviceProvider: IServiceProvider) { }

    foo(): void {
        // Optional lookup: returns undefined if not registered
        const barServiceOrUndefined = this._serviceProvider.get(IBarService);

        // Required lookup: throws if not registered
        const barService = this._serviceProvider.get(IBarService, true);

        // Lazy iterable of all visible registrations across current scope & ancestors (child-first)
        const allBars = [...this._serviceProvider.getAll(IBarService)];

        // Restrict to registrations declared in the current scope only
        const ownBars = [...this._serviceProvider.getAll(IBarService, true)];
    }
}
```

> **Note**: `getAll(serviceId, currentScopeOnly?)` returns a lazy `Iterable<T>` (not an array). Its second parameter is `currentScopeOnly` (default `false`), **not** `required`.

## Custom Instantiation (`createInstance` & `resolve`)

### `createInstance(ctor, ...baseArgs)`

Instantiates an unregistered class while injecting all of its decorated dependencies from the current scope:

```ts
import { IServiceProvider } from "@aster-js/ioc";

class FooService {
    constructor(@IServiceProvider private readonly _serviceProvider: IServiceProvider) { }

    foo(): BarService {
        return this._serviceProvider.createInstance(BarService);
    }
}
```

If `BarService` takes non-injected leading arguments before its decorated parameters, pass them as `...baseArgs`:

```ts
class Bar {
    constructor(readonly index: number, @ILogger readonly logger: ILogger) { }
}

const bar = this._serviceProvider.createInstance(Bar, 0);
```

### `resolve(ctor)`

For repeated instantiation of the same class, `resolve(ctor)` returns a subclass `Constructor` bound to the current `IServiceProvider` (invoke it with `new`). If the class defines an `injectedCallback()` method, the generated subclass invokes it automatically right after `super(...)`:

```ts
import { IServiceProvider, ILogger } from "@aster-js/ioc";

class Bar {
    constructor(readonly index: number, @ILogger readonly logger: ILogger) { }
}

class FooService {
    constructor(@IServiceProvider private readonly _serviceProvider: IServiceProvider) { }

    *createBars(size: number): Iterable<Bar> {
        const BarCtor = this._serviceProvider.resolve(Bar);
        for (let i = 0; i < size; i++) {
            yield new BarCtor(i);
        }
    }
}
```

## Temporary Scoped Access (`IServiceAccessor` & `ServiceProxy`)

`IServiceAccessor` provides temporary access to services wrapped in revocable `ServiceProxy` objects via `get(serviceId, required?)` and `getMany(serviceId, currentScopeOnly?)`. When the accessor is disposed, every proxy it returned is revoked and throws a `TypeError` on subsequent property access. Use `isServiceProxy(proxy)` and `isServiceProxyFor(proxy, expectedSource)` to inspect `ServiceProxy` instances.

It is automatically supplied to `.use(async acc => ...)` setup callbacks and `IServiceFactory.create(id, acc => ...)` delegates:

```ts
const kernel = IoCKernel.create()
    .configure(services => services.addSingleton(IHttpService, HttpService))
    .use(async acc => {
        const http = acc.get(IHttpService, true);
        await http.get("/health");
        // Do NOT store `http` outside this callback — the proxy is revoked on completion
    })
    .build();
```

## Inspecting Identity & Module Hierarchy

- **`ServiceIdentity`**:
  - `ServiceIdentity.get(instance)` unwraps proxies and returns `{ uuid, desc, owner }` for container-created instances (throws if `instance` is not tagged with identity).
  - `ServiceIdentity.isProxy(instance)` reports whether an instance is wrapped in a `Lazy` or `ServiceProxy`.
  - `ServiceIdentity.fullName(instance)` reads the identity tag directly on `instance` (without unwrapping proxies) and returns the `ServiceIdentifier` string (`"namespace/name"`), or `undefined` if untagged.
- **Hierarchy lookup helpers** (accepting an `IIoCModule`):
  - `findRootService(serviceId, module)` — returns the highest ancestor's own instance of `serviceId` (including `module` itself if no higher ancestor registers it).
  - `firstParentService(serviceId, module)` — returns the nearest parent's own instance (excluding `module` itself).
  - `AllParentServices(serviceId, module, includeSelf)` — yields each scope's own instance walking up the tree without duplicates.
  - `getAllParents(module)` — yields `module` and every ancestor up to the root `IoCKernel`.
