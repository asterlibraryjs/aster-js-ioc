# Service Identifier

A `ServiceIdentifier<T>` is a typed token used to register a service implementation in a `ServiceCollection`, inject it as a constructor parameter decorator, and retrieve it from an `IServiceProvider`.

## Declaring a `ServiceIdentifier`

Leverage TypeScript declaration merging so the runtime token (`const`) and compile-time contract (`interface` or `type`) share the exact same name:

```ts
import { ServiceIdentifier } from "@aster-js/ioc";

export const IHttpClient = ServiceIdentifier<IHttpClient>("IHttpClient");
export interface IHttpClient {
    get(url: string): Promise<unknown>;
    post(url: string, body: string): Promise<unknown>;
}
```

When passed only a string, defaults are `{ namespace: "local", name: "IHttpClient", unique: false }`.

## `ServiceIdentifierOptions`

```ts
export interface ServiceIdentifierOptions {
    readonly namespace?: string; // default: "local"
    readonly name: string;       // default: "" when omitted in Partial<ServiceIdentifierOptions>
    readonly unique?: boolean;   // default: false
}

export function ServiceIdentifier<T>(
    nameOrOptions: string | Partial<ServiceIdentifierOptions>
): ServiceIdentifier<T>;
```

- **`unique`** *(default: `false`)*: Controls whether the internal registry key is a globally shared string (`"namespace/name"`) or a private `Symbol`:
  - **`unique: true`**: Uses the string `"namespace/name"` as the key, making the service ID resolvable across separate bundles/modules. `ServiceIdentifier.registry` throws if two declarations claim the exact same `"namespace/name"`. **Recommended for published libraries** together with `namespace`.
  - **`unique: false`**: Uses a private `Symbol("namespace/name")` so two declarations with the same name stay distinct and do not collide. Avoid `unique: false` in shared libraries because separate bundle copies will generate different `Symbol` instances that cannot resolve each other.
  - **Note**: `unique` only governs token key identity — it does **not** restrict registering multiple implementations under the same token (for `@Many`, `@Options`, or `getAll`).
- **`namespace`**: Prefix combined with `name` (`"${namespace}/${name}"`, returned by `toString()` and `[Symbol.toPrimitive]()`) to avoid naming collisions across libraries.

A recommended pattern for packages is a small helper factory:

```ts
import { ServiceIdentifier } from "@aster-js/ioc";

export function PackageServiceId<T>(name: string, unique: boolean = true): ServiceIdentifier<T> {
    return ServiceIdentifier<T>({ name, namespace: "@my-org/my-package", unique });
}
```

## `ServiceIdentifier` for External Classes

To register an external class that does not use `@aster-js/ioc` decorators while still giving it a named `ServiceIdentifier` decorator:

```ts
import { ServiceIdentifier } from "@aster-js/ioc";

export const WeatherApiClientId = ServiceIdentifier.of(WeatherApiClient);
```

- `ServiceIdentifier.of(Ctor)` creates a constructor-keyed token with `{ namespace: "default", name: Ctor.name }` (keyed by the `Ctor` reference rather than a string or `Symbol`).
- Calling `ServiceIdentifier.of(SameCtor)` more than once throws because the constructor is already registered; use `resolveServiceId(Ctor)` when you need idempotent lookup.
- Use `ServiceIdentifier.is(value)` as a runtime type guard, `ServiceIdentifierTag` (read-only tag) to inspect the underlying registry key (`string | symbol | Constructor`), and `ServiceIdentifier.registry` (`ServiceRegistry`) to inspect registered tokens and parameter dependencies.
