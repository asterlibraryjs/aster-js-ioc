# `@aster-js/ioc` — AI Agent Reference

> Stand-alone, exhaustive technical reference for AI coding agents consuming, extending, or maintaining `@aster-js/ioc` (v1.7.1).

## 1. Overview & Mental Model

`@aster-js/ioc` is a standalone TypeScript Dependency Injection / Inversion of Control container built on `@aster-js/core` (`Constructor`, `IDisposable`, `DisposableHost`, `Lazy`, `Tag`, `utils.deepAssign`), `@aster-js/async` (`AbortToken`, `Deferred`, `Delayed`), `@aster-js/collections` (`Lookup`, `HashMap`), `@aster-js/iterators` (`Iterables`, `TopologicalGraph`), `@aster-js/events` (`EventEmitter`, `IEvent`), and `@aster-js/decorators` (`Memoize`).

Core architectural invariants:
- **Decorator-Metadata Registry**: Parameter injection metadata is stored in a `WeakMap<Constructor, DependencyParameter[]>` inside `ServiceIdentifier.registry` (`ServiceRegistry`). Requires TypeScript `experimentalDecorators: true`.
- **Two-Stage Container Lifecycle**: `IoCKernel.create()` / `module.createChildScope(name)` configure a `ServiceCollection` and setup actions; `.build()` freezes a copy of the `ServiceCollection` into a `ServiceProvider` and returns `IIoCModule`; `await module.start()` runs setup actions and resolves `module.ready`.
- **Topological Dependency Graph**: `DependencyResolver.resolveDependencyGraph()` builds a `TopologicalGraph<ServiceEntry>` across the scope chain before `InstantiationService` constructs services bottom-up. Circular dependencies are broken explicitly with `{ delayed: true }`.
- **Lazy Proxy Factories**: All `*Factory` registrations and `addInstance(...)` registrations use `ServiceFactoryDescriptor`, wrapping their resolved value in an `@aster-js/core` `Lazy` proxy backed by `targetType`.
- **Hierarchical Scopes**: Every `IIoCModule` owns its `ServiceProvider` linked to `parent.services`. Resolution walks child-first (`ResolutionOrder.childFirst`) except `@Options`, which walks root-first (`ResolutionOrder.rootFirst`) so child scopes override parent defaults.

---

## 2. Service Identifiers, Contracts & Declaration Merging

### `ServiceIdentifier<T>`, `ServiceRegistry` & Tags (`src/service-registry/`)
```ts
export const ServiceIdentifierTag: ReadonlyTag<string | symbol | Constructor>;

export interface ServiceIdentifierOptions {
    readonly namespace?: string; // default: "local"
    readonly name: string;       // default: ""
    readonly unique?: boolean;   // default: false
}

export interface ServiceIdentifierDecorator {
    (...args: any[]): void;
}
export interface ServiceIdentifierImpl<T> {
    [Symbol.toPrimitive](): string;
    toString(): string;
}
export interface ServiceIdentifier<T = any> extends ServiceIdentifierDecorator, ServiceIdentifierImpl<T> { }

export function ServiceIdentifier<T>(
    nameOrOptions: string | Partial<ServiceIdentifierOptions>
): ServiceIdentifier<T>;

export namespace ServiceIdentifier {
    export const registry: ServiceRegistry;
    export function of<T = any>(ctor: Constructor<T>): ServiceIdentifier<T>;
    export function is<T = any>(target: any): target is ServiceIdentifier<T>;
}

export type DependencyParameterType = "optional" | "required" | "many" | "options";

export interface DependencyParameter {
    readonly serviceId: ServiceIdentifier;
    readonly index: number;
    readonly type: DependencyParameterType;
    readonly transform?: (service: any) => any;
}

export class ServiceRegistry {
    constructor(resolver: (ctor: Constructor) => ServiceIdentifier);
    dependencies(ctor: Constructor): Iterable<DependencyParameter>;
    get(tag: string | symbol | Constructor): ServiceIdentifier | null;
    resolve(ctor: Constructor): ServiceIdentifier;
    add(serviceId: ServiceIdentifier, options: ServiceIdentifierOptions): void;
    addDependency(serviceCtor: Constructor, serviceId: ServiceIdentifier, index: number, type: DependencyParameterType, transform?: (service: any) => any): void;
}
```
- **Declaration merging pattern** (recommended):
  ```ts
  export const IMyService = ServiceIdentifier<IMyService>({
      namespace: "@my-org/pkg",
      name: "IMyService",
      unique: true
  });
  export interface IMyService {
      execute(): Promise<void>;
  }
  ```
- **`toString()` / `[Symbol.toPrimitive]()`**: Always returns `"${namespace}/${name}"` (e.g., `"@my-org/pkg/IMyService"` or `"local/IMyService"`).
- **`unique: true` vs `unique: false`**:
  - `unique: true`: Uses the string `"namespace/name"` as the `ServiceIdentifierTag` hash key. Resolves across separate bundles/ESM+CJS copies. `ServiceRegistry.add()` **throws** `Service "<name>" already exists.` if another `ServiceIdentifier` claims the exact same `"namespace/name"`. **Always use `namespace` + `unique: true` in published libraries.**
  - `unique: false` *(default)*: Uses `Symbol("namespace/name")` as the key. Two declarations with the same name never collide, but separate bundle instances cannot resolve each other.
  - **Important**: `unique` controls token key identity ONLY — it does **not** restrict multiple registrations under the same `ServiceIdentifier` in `ServiceCollection`.
- **`ServiceIdentifier.of(ctor)`**: Creates a `ServiceIdentifier<T>` keyed directly by the `ctor` reference (`namespace: "default"`, `name: ctor.name`). Calling `ServiceIdentifier.of(SameCtor)` twice throws because `SameCtor` is already registered in `ServiceIdentifier.registry`; use `resolveServiceId(ctor)` for idempotent lookup.
- **`resolveServiceId<T>(serviceIdOrCtor: ServiceIdentifier<T> | Constructor<T>): ServiceIdentifier<T>`**: Returns `serviceIdOrCtor` if it is already a `ServiceIdentifier`, otherwise returns the existing or newly created constructor-keyed token from `ServiceIdentifier.registry.resolve(ctor)`.

### `@ServiceContract(serviceId)` (`src/service-registry/service-contract.ts`)
```ts
export function ServiceContract<T>(serviceId: ServiceIdentifier<T>): (target: Constructor<T>) => void;

export namespace ServiceContract {
    export const Tag: ReadonlyTag<ServiceIdentifier>;
    export function resolve(ctor: Constructor): ServiceIdentifier;
}
```
- Tags a class constructor with its `ServiceIdentifier` and enforces at compile time that the class satisfies `T`.
- `ServiceContract.resolve(ctor)` returns the `@ServiceContract` tag if present, otherwise falls back to `ServiceIdentifier.registry.resolve(ctor)`.
- Used automatically by 1-arg `services.addSingleton(MyImpl)`, `addScoped(MyImpl)`, `addTransient(MyImpl)`, and 1-arg `addInstance(myInstance)`.

---

## 3. Registration, Lifetimes, Scopes & `ServiceOptions`

### `ServiceLifetime` & `ServiceScope` (`src/service-descriptors/scopes.ts`)
```ts
export enum ServiceLifetime {
    transient = 0, // New instance on every resolution; NOT cached or disposed by ServiceProvider
    scoped    = 1, // One instance per resolving ServiceProvider (cached & disposed by that scope)
    singleton = 2  // One instance in the declaring ServiceProvider (shared with descendants & disposed by declaring scope)
}

export enum ServiceScope {
    container = 0x1,                 // Visible ONLY in the declaring container
    children  = 0x2,                 // Visible ONLY in child scopes (NOT the declaring container)
    both      = container | children // Visible in declaring container AND child scopes (default)
}
```

#### Scope Visibility Matrix (`isAllowedScope(scope: ServiceScope, owned: boolean): boolean`)

| `ServiceScope` | Declaring Container (`owned = true`) | Child / Descendant Scope (`owned = false`) |
| :--- | :---: | :---: |
| `ServiceScope.both` *(default)* | Allowed | Allowed |
| `ServiceScope.container` | Allowed | Hidden (`undefined` / skipped) |
| `ServiceScope.children` | Hidden (`undefined` without falling back to ancestors / throws if `required: true`) | Allowed |

#### Lifetime × Hierarchy Resolution Semantics
- When a child scope resolves a descriptor declared in an ancestor:
  - **`singleton`**: `ServiceEntry.provider` is the **declaring ancestor's** `ServiceProvider`. The instance is created using the ancestor's dependency graph and cached/disposed in the ancestor.
  - **`scoped`**: `ServiceEntry.provider` is the **requesting child's** `ServiceProvider`. Each child scope gets its own cached instance (using the child's dependency graph, so child overrides of dependencies are picked up!) and disposes it when the child scope disposes.
  - **`transient`**: `ServiceEntry.provider` is the **declaring** `ServiceProvider`, and `onDidServiceInstantiated` does not cache it.

### `ServiceOptions`, `IServiceDescriptor` & `IServiceCollection` (`src/service-descriptors/`, `src/service-collection/`)
```ts
export interface ServiceOptions {
    /** Defer instantiation behind a Lazy proxy (breaks circular dependencies). Default: false */
    readonly delayed?: boolean;
    /** Positional constructor arguments prepended before injected DI parameters. Default: [] */
    readonly baseArgs?: any[];
    /** Visibility scope. Default: ServiceScope.both */
    readonly scope?: ServiceScope;
}

export interface IServiceDescriptor {
    readonly serviceId: ServiceIdentifier;
    readonly lifetime: ServiceLifetime;
    readonly scope: ServiceScope;
    readonly targetType: Constructor;
    readonly ctor: Constructor;
    readonly baseArgs: readonly any[];
    readonly delayed: boolean;
}

export class ServiceDescriptor implements IServiceDescriptor {
    constructor(serviceId: ServiceIdentifier, lifetime: ServiceLifetime, scope: ServiceScope, ctor: Constructor, baseArgs: readonly any[], delayed: boolean);
}

export class ServiceFactoryDescriptor implements IServiceDescriptor {
    constructor(serviceId: ServiceIdentifier, lifetime: ServiceLifetime, scope: ServiceScope, ctor: ServiceFactoryConstructor, baseArgs: readonly any[], delayed: boolean);
}

export interface IServiceCollection extends IDisposable, Iterable<IServiceDescriptor> {
    readonly size: number;
    has(serviceIdOrDescriptor: ServiceIdentifier | IServiceDescriptor): boolean;
    get(serviceId: ServiceIdentifier): Iterable<IServiceDescriptor>;
    add(desc: IServiceDescriptor): this;
    delete(desc: IServiceDescriptor): this;
}

export class ServiceCollection extends DisposableHost implements IServiceCollection {
    constructor(descriptors?: Iterable<IServiceDescriptor>);
    // Plus module-augmented add*/tryAdd*/addInstance/core-service helpers below
}
```
- `ServiceDescriptor` validates `baseArgs.length === firstInjectedParam.index` **at registration time** (when the class has any decorated dependencies) and throws `Not enough arguments provided for service binding ...` or `Too much arguments provided for service binding ...` if mismatched. `ServiceFactoryDescriptor` does not run `validateArgs()` and sets `targetType = ctor.targetType`.

### `ServiceCollection` Registration Methods
All methods return `this` / `ServiceCollection` for fluent chaining. `tryAdd*` skips registration if `this.has(serviceId)` is already `true` **in the current `ServiceCollection`** (it does not check parent scopes).

```ts
// Class registrations (src/service-descriptors/service-extensions.ts)
services.addService(lifetime, serviceId, ctor, options?);
services.addService(lifetime, ctor, options?);
services.addSingleton(serviceId, ctor, options?)    / addSingleton(ctor, options?)
services.tryAddSingleton(serviceId, ctor, options?) / tryAddSingleton(ctor, options?)
services.addScoped(serviceId, ctor, options?)       / addScoped(ctor, options?)
services.tryAddScoped(serviceId, ctor, options?)    / tryAddScoped(ctor, options?)
services.addTransient(serviceId, ctor, options?)    / addTransient(ctor, options?)
services.tryAddTransient(serviceId, ctor, options?) / tryAddTransient(ctor, options?)

// Factory registrations (src/service-descriptors/factory-extensions.ts)
services.addServiceFactory(lifetime, serviceId, factoryCtor, options?);
services.addServiceFactory(lifetime, factoryCtor, options?); // requires @ServiceFactory(id)
services.addSingletonFactory(...) / tryAddSingletonFactory(...)
services.addScopedFactory(...)    / tryAddScopedFactory(...)
services.addTransientFactory(...) / tryAddTransientFactory(...)

// Pre-existing instance registration (src/service-descriptors/instance-extensions.ts)
// Always registered as ServiceLifetime.singleton via ServiceFactoryDescriptor (Lazy proxy)
services.addInstance(serviceId, instance, options?: Omit<ServiceOptions, "baseArgs">);
services.addInstance(instance, options?: Omit<ServiceOptions, "baseArgs">); // infers ID via ServiceContract.resolve(instance.constructor)

// Core service extensions (src/core-services/index.ts)
services.addConsoleLogger(levelOrOptions: LogLevel | ConsoleLoggerSinkOptions);
services.addSystemClock();
services.addConfiguration<T>(config: T);
```
- `ServiceCollection` uses an `@aster-js/collections` `Lookup` keyed by `ServiceIdentifierTag.get`, so **multiple descriptors** can be registered under the same `ServiceIdentifier` (consumed by `@Many`, `@Options`, `getAll`, and `setupMany`). Single-service resolution (`get` / `@Token`) returns the **first** descriptor in the nearest scope (child-first).

---

## 4. Injection Decorators

```ts
// Direct ServiceIdentifier decorator (required)
constructor(@IMyService svc: IMyService)

// Explicit parameter decorators (src/service-registry/service-decorators.ts)
export function Optional(serviceId: ServiceIdentifier): ParameterDecorator;
export function Many(serviceId: ServiceIdentifier): ParameterDecorator;
export function Options(serviceId: ServiceIdentifier): ParameterDecorator;
export function Inject(type: Constructor, optional?: boolean): ParameterDecorator;
export function InjectMany(type: Constructor): ParameterDecorator;

// Bundler-safe categorized logger decorator (src/core-services/ilogger.ts)
export function Logger(category: string | ServiceIdentifier, optional?: boolean): ParameterDecorator;
```

| Decorator | Dependency Type | Resolution Order | Missing Behavior | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `@IMyService` | `"required"` | `childFirst` | Throws `No service named "..." registered` | First descriptor in nearest visible scope |
| `@Optional(IMyService)` | `"optional"` | `childFirst` | Injects `undefined` | Same resolution as `@IMyService` |
| `@Many(IPlugin)` | `"many"` | `childFirst` | Injects `[]` | Array of all visible descriptors across scope chain |
| `@Options(IMyOptions)` | `"options"` | `rootFirst` | Injects `{}` | Deep-merges via `utils.deepAssign({}, ...instances)`; child overrides parent; `undefined` properties do not overwrite; class instances preserved by reference; sources not mutated |
| `@Inject(MyClass, optional?)` | `"required"` / `"optional"` | `childFirst` | Throws (or `undefined` if `optional: true`) | Uses `ServiceIdentifier.registry.resolve(MyClass)` — **NOT** `@ServiceContract`! |
| `@InjectMany(MyClass)` | `"many"` | `childFirst` | Injects `[]` | Same constructor-keyed lookup as `@Inject` |
| `@Logger(category, optional?)` | `"required"` / `"optional"` | `childFirst` | Throws (or `undefined` if `optional: true`) | Injects `ILogger` transformed via `logger?.forContext ? logger.forContext(name) : logger`; throws synchronously at decoration time if `category` trims to `""` |

### Strict Constructor Parameter Ordering Rule
`ServiceRegistry.dependencies(ctor)` enforces that **all non-injected (`baseArgs`) parameters come first**, followed by **contiguous decorated parameters with no gaps**. Placing an undecorated parameter after or between decorated parameters throws:
> `Invalid parameter order in constructor of <ClassName> at index <N>.Dynamic parameters must be first in the constructor.`

Recommended Aster.js DI constructor parameter order:
1. Non-service (`baseArgs`) parameters
2. `@Options(...)` parameters
3. Important / domain services
4. IoC container services (`@IServiceProvider`, `@IIoCModule`)
5. `@Logger(...)` / `@ILogger` last

---

## 5. Container Hierarchy, Builders & Setup Lifecycle

### `IIoCModule`, `IoCContainer`, `IoCKernel` & `IoCModule` (`src/ioc-module/`)
```ts
export const IIoCModule = ServiceIdentifier<IIoCModule>({
    namespace: "@aster-js/ioc", name: "IIoCModule", unique: true
});

export enum IoCModuleSetupResultBehavior { continue = 0, stop = 1 }
export enum IoCModuleSetupExecBehavior { blocking = 0, asynchronous = 1 }

export interface IIoCModuleSetupAction {
    readonly execBehavior: IoCModuleSetupExecBehavior;
    exec(provider: IServiceProvider, token?: AbortToken): Promise<IoCModuleSetupResultBehavior>;
}

export type IoCModuleFactory = (
    name: string,
    provider: ServiceProvider,
    setupCallbacks: Iterable<IIoCModuleSetupAction>,
    parent: IIoCModule
) => IIoCModule;

export interface IIoCModule extends IDisposable, AsyncIterable<IIoCModule> {
    readonly name: string;               // "root" for IoCKernel; unique per parent
    readonly path: string;               // Memoized slash-joined path: "root", "root/child", ...
    readonly parent?: IIoCModule;        // undefined on IoCKernel; always set on IoCModule
    readonly running: boolean;           // true after start() until abortToken is aborted/disposed
    readonly ready: PromiseLike<this>;   // resolves with `this` when start() succeeds; rejects on uncaught setup error
    readonly abortToken: AbortToken;     // AbortToken.none before start(); read-only AbortToken after start()
    readonly services: ServiceProvider;
    createChildScope(name: string): IIoCContainerBuilder; // throws `Duplicate child scope "<name>"` if duplicate
    start(): Promise<boolean>;
}
```
- `abstract class IoCContainer extends DisposableHost implements IIoCModule` is the shared base for `IoCKernel` and `IoCModule` (also exposes `get logger(): ILogger | undefined`).
- `abstract class IoCContainerBuilder extends DisposableHost implements IIoCContainerBuilder` is the shared base for `IoCKernelBuilder` and `IoCModuleBuilder`.
- `IoCKernel.create(): IoCKernelBuilder` creates the root builder with `name = "root"`.
- `IoCKernelBuilder.configureDefaultServices()` automatically registers `ServiceAccessor` as transient (`IServiceAccessor`).
- `IoCContainerBuilder.build()` clones `this._services` into a fresh `ServiceCollection`, constructs `ServiceProvider`, creates the `IIoCModule`, and registers `services.addInstance(IIoCModule, module)`.
- `IoCModule.factory(...)` constructs child `IoCModule` instances bound to `parent`.
- Exported setup action classes: `abstract class SafeIoCModuleSetupAction`, `IoCModuleCallbackSetupAction`, `IoCModuleServiceSetupAction<T>`, and `IoCModuleManyServiceSetupAction<T>`.
- Iterating `for await (const child of module)` yields each created child `IIoCModule` once its builder's `.build()` completes (`Delayed<IIoCModule>`).

### `IIoCContainerBuilder` & `ISetupIoCContainerBuilder`
```ts
export type ServiceSetupDelegate<T = any> = (svc: T, token?: AbortToken) => any;
export type IoCModuleConfigureDelegate = (services: ServiceCollection) => void;
export type IoCModuleSetupDelegate = (serviceAccessor: IServiceAccessor, token?: AbortToken) => Promise<void>;

export interface IIoCContainerBuilder {
    configure(action: IoCModuleConfigureDelegate): IIoCContainerBuilder;
    use(action: IoCModuleSetupDelegate): ISetupIoCContainerBuilder;
    setup<T>(serviceId: ServiceIdentifier<T>, action: ServiceSetupDelegate<T>, required?: boolean): ISetupIoCContainerBuilder;
    setup<T>(ctor: Constructor<T>, action: ServiceSetupDelegate<T>, required?: boolean): ISetupIoCContainerBuilder;
    setupMany<T>(serviceId: ServiceIdentifier<T>, action: ServiceSetupDelegate<T>, currentScopeOnly?: boolean): ISetupIoCContainerBuilder;
    setupMany<T>(ctor: Constructor<T>, action: ServiceSetupDelegate<T>, currentScopeOnly?: boolean): ISetupIoCContainerBuilder;
    build(): IIoCModule;
}

export interface ISetupIoCContainerBuilder extends IIoCContainerBuilder {
    continueWithoutAwaiting(): IIoCContainerBuilder;
    catch(errorHandler: SetupErrorHandlerDelegate): IIoCContainerBuilder;
}
```
- **Defaults & Builder Behavior**:
  - `setup(idOrCtor, action, required = true)`: resolves a single service via `resolveServiceId(idOrCtor)` (constructor-keyed token, **not** `@ServiceContract`); if `required = false` and service is missing, action is skipped.
  - `setupMany(idOrCtor, action, currentScopeOnly = true)`: resolves `[...provider.getAll(serviceId, currentScopeOnly)]` via `resolveServiceId(idOrCtor)` and runs `action` across all instances concurrently with `Promise.all`. **Note**: defaults to `currentScopeOnly = true`!
  - `use(action)`: retrieves a transient `IServiceAccessor`, invokes `await action(acc, token)`, and disposes `acc` in `finally` (revoking all returned `ServiceProxy` objects).
  - **Modifier chaining limit**: Both `.continueWithoutAwaiting()` and `.catch(...)` return `IIoCContainerBuilder` (not `ISetupIoCContainerBuilder`), so you cannot chain `.continueWithoutAwaiting().catch(...)` or `.catch(...).continueWithoutAwaiting()` on the same setup action.
- **Execution semantics in `start()`**:
  1. If `start()` was already called, returns `false` immediately.
  2. Creates `AbortableToken` and drains `_setups` in registration order.
  3. Blocking setup actions (default) are `await`ed sequentially; if one returns `IoCModuleSetupResultBehavior.stop`, remaining setups are skipped (any already-started async tasks are still awaited) and `start()` succeeds.
  4. Asynchronous setup actions (`.continueWithoutAwaiting()`) are started without blocking the loop and all awaited together at the end via `Promise.allSettled`. If any reject, each is logged as `critical` and an `AggregateError` is thrown.
  5. On success: logs info (`"Application successfully started."`), resolves `this.ready` with `this`, returns `true`.
  6. On uncaught error: logs `critical`, **rejects `this.ready`**, aborts `this._token` with `err`, and **returns `false`** (does NOT reject the `start()` promise itself).

### Error Handling (`.catch(...)` & `SetupErrorHandlerResult`)
```ts
export type SetupErrorHandlerDelegate =
    (err: any, provider: IServiceProvider) => SetupErrorHandlerResult | boolean | void;

export enum SetupErrorHandlerResult {
    stop = 0,
    continue = 1,
    throw = 2
}
```
- No `.catch()` attached → error is rethrown (fails startup).
- Handler returns `undefined` (`void`), `true`, or `SetupErrorHandlerResult.continue` → error swallowed, subsequent setups continue.
- Handler returns `false` or `SetupErrorHandlerResult.stop` → halts remaining blocking setup actions cleanly without failing startup.
- Handler returns `SetupErrorHandlerResult.throw` → rethrows error (fails startup).
- Any other return value → throws `Error("Invalid result")`.

### Hierarchy Lookup Utilities (`src/ioc-module/ioc-module-utils.ts`)
```ts
export function findRootService<T>(serviceId: ServiceIdentifier<T>, module: IIoCModule): T | undefined;
export function firstParentService<T>(serviceId: ServiceIdentifier<T>, module: IIoCModule): T | undefined;
export function* AllParentServices<T>(serviceId: ServiceIdentifier<T>, module: IIoCModule, includeSelf: boolean): Generator<T>;
export function* getAllParents(module: IIoCModule): Generator<IIoCModule>;
```
- `AllParentServices` queries each ancestor's `parent.services.get(serviceId, false, true)` (`currentScopeOnly = true`) so each scope's own binding is yielded at most once without duplicates.

---

## 6. Service Retrieval, Instantiation, Factories & Proxies

### `IServiceProvider` & `ServiceProvider` (`src/service-provider/`)
```ts
export const IServiceProvider = ServiceIdentifier<IServiceProvider>({
    namespace: "@aster-js/ioc", name: "IServiceProvider", unique: true
});

export interface IServiceProvider {
    parent(): IServiceProvider | undefined;
    getOwnDescriptors(serviceId: ServiceIdentifier): Iterable<IServiceDescriptor>;
    getOwnInstance(desc: IServiceDescriptor): any;
    createInstance<T>(ctor: Constructor<T>, ...baseArgs: ReadonlyArray<any>): T;
    resolve(ctor: Constructor): Constructor;
    get<T>(serviceId: ServiceIdentifier<T>, required: true): T;
    get<T>(serviceId: ServiceIdentifier<T> | IServiceDescriptor, required?: boolean): T | undefined;
    getAll<T>(serviceId: ServiceIdentifier<T>, currentScopeOnly?: boolean): Iterable<T>;
}
export enum ResolutionOrder {
    childFirst = 0,
    rootFirst = 1
}

export class InstantiationError extends Error {
    constructor(serviceId: ServiceIdentifier, err: Error);
}
```
- Concrete `ServiceProvider` also exposes `get size(): number` (`Math.max(_services.size, _instances.size)`), `static create(services: IServiceCollection, parent?: ServiceProvider): ServiceProvider`, and a 3rd `currentScopeOnly = false` parameter on `get(idOrDesc, required?, currentScopeOnly?)`.
- `get(id, true)` throws `No binding found for "<id>" from current scope.` when missing, or `Attempting to create an instance of service scoped to children only: "<desc>".` when an owned descriptor is scoped to `ServiceScope.children`.
- `getAll(serviceId, currentScopeOnly = false)` returns a **lazy `Iterable<T>`** (spread `[...services.getAll(id)]` for an array).
- `createInstance(ctor, ...baseArgs)` instantiates an unregistered class, resolving decorated dependencies from the current scope. When decorated dependencies exist, `baseArgs.length` must equal the first injected parameter's index (otherwise throws `Invalid base arguments, expected <N> arguments, provided <M>`).
- `resolve(ctor)` returns a subclass `Constructor` whose `new Wrapped(...baseArgs)` injects dependencies automatically and invokes `this.injectedCallback?.()` if defined.
- Every `ServiceProvider` auto-registers `IServiceProvider` (plus internal `IDependencyResolver` and `IInstantiationService`) with `ServiceScope.container` so every scope receives its own provider.
- Constructor exceptions thrown during service instantiation are wrapped in `InstantiationError(serviceId, err)` with `{ cause: err }`.

### `IServiceFactory` & `@ServiceFactory` (`src/service-registry/service-factory.ts`)
```ts
export const ServiceFactoryTag: ReadonlyTag<ServiceIdentifier>;

export interface IServiceFactory<T = any> {
    create(): T;
}
export type ServiceFactoryDelegate<T> = (acc: IServiceAccessor) => T;
export interface ServiceFactoryConstructor<T = any> extends Constructor<IServiceFactory<T>> {
    readonly targetType: Constructor<T>;
}
export const ServiceFactory: <T>(serviceId: ServiceIdentifier<T>) => (target: ServiceFactoryConstructor<T>) => void;

export namespace IServiceFactory {
    export function create<T>(
        serviceId: ServiceIdentifier<T>,
        callback: ServiceFactoryDelegate<T>,
        targetType?: Constructor<T>
    ): ServiceFactoryConstructor<T>;
}
```
- `ServiceFactoryDescriptor` always wraps instantiation in an `@aster-js/core` `Lazy` proxy using `targetType` as prototype target (so `instanceof TargetClass` works even before `create()` runs).
- `factory.create()` runs on first property/method access on the proxy, **cannot return a `Promise`** (throws `ServiceFactory cannot return async results`), and the factory instance is **always disposed in `finally`** (even if `create()` throws).

### `IServiceAccessor`, `ServiceAccessor`, `ServiceProxy` & `ServiceIdentity`
```ts
export const IServiceAccessor = ServiceIdentifier<IServiceAccessor>({
    namespace: "@aster-js/ioc", name: "IServiceAccessor", unique: true
});

export interface IServiceAccessor extends IDisposable {
    get<T>(serviceId: ServiceIdentifier<T>, required: true): T;
    get<T>(serviceId: ServiceIdentifier<T>, required?: boolean): T | undefined;
    getMany<T>(serviceId: ServiceIdentifier<T>, currentScopeOnly?: boolean): Iterable<T>;
}

export class ServiceAccessor extends DisposableHost implements IServiceAccessor { /* @ServiceContract(IServiceAccessor) */ }
export class ServiceProxy<T = any> extends DisposableHost implements ProxyHandler<any> {
    readonly proxy: T;
    constructor(service: T);
}
export function isServiceProxy(proxy: any): boolean;
export function isServiceProxyFor(proxy: any, expectedSource: any): boolean;

export function setIdentity(target: any, desc: IServiceDescriptor, owner: IServiceProvider): void;
export type ServiceIdentity = { readonly uuid: number; readonly desc: IServiceDescriptor; readonly owner: IServiceProvider; };
```
- `ServiceAccessor` wraps every returned service in a revocable `ServiceProxy<T>` (`Proxy.revocable`). Disposing the accessor revokes all proxies; subsequent accesses throw `TypeError`.
- `ServiceIdentity`:
  - `ServiceIdentity.get(svc): ServiceIdentity | undefined` — unwraps proxies and returns `{ uuid, desc, owner }` (throws `Error("Service instance is not tagged with identity")` if `svc` was not tagged by the container).
  - `ServiceIdentity.isProxy(svc): boolean` — returns `true` when `svc` is wrapped in a `Lazy` or `ServiceProxy`.
  - `ServiceIdentity.fullName(svc): string | undefined` — reads the tag directly on `svc` (without unwrapping proxies) and returns `${desc.serviceId}`, or `undefined` if untagged (does not throw).
  - `setIdentity(target, desc, owner)` — attaches identity metadata to object/function targets (no-ops safely on `null`, `undefined`, or primitives).

---

## 7. Built-In Core Services

### Logging (`src/core-services/ilogger.ts`)
```ts
export const ILogger = ServiceIdentifier<ILogger>({ namespace: "@aster-js/ioc", name: "ILogger", unique: true });
export const ILoggerSink = ServiceIdentifier<ILoggerSink>("ILoggerSink"); // namespace: "local", unique: false

export enum LogLevel { // runtime enum (safe under isolatedModules)
    trace = 0, debug = 1, info = 2, warn = 3, error = 4, critical = 5
}

export interface ILogger {
    readonly category?: string;
    log(logLevel: LogLevel, err: unknown, templateMessage: string, ...params: any[]): void;
    trace(templateMessage: string, ...params: any[]): void;
    debug(templateMessage: string, ...params: any[]): void;
    info(templateMessage: string, ...params: any[]): void;
    warn(err: unknown, templateMessage: string, ...params: any[]): void;
    error(err: unknown, templateMessage: string, ...params: any[]): void;
    critical(err: unknown, templateMessage: string, ...params: any[]): void;
    isEnabled?(logLevel: LogLevel): boolean;
    forContext?(category: string): ILogger;
}

export type LogEvent = {
    readonly scope: string;     // IIoCModule.path (e.g. "root" or "root/child")
    readonly category?: string; // omitted if uncategorized
    readonly logLevel: LogLevel;
    readonly message: string;
    readonly properties: Record<string | typeof LogEvent.extraValues | typeof LogEvent.template, any>;
    readonly time: Date;        // IClock.utcNow()
    readonly err?: unknown;
};
export namespace LogEvent {
    export const extraValues: unique symbol;
    export const template: unique symbol;
}

export interface ILoggerSink {
    log(event: LogEvent): void;
    isEnabled(logLevel: LogLevel, category?: string): boolean;
}

export interface ConsoleLoggerSinkOptions {
    readonly level: LogLevel;
    readonly categoryLevels?: Readonly<Record<string, LogLevel>>;
    readonly includeEmptyProperties?: boolean; // default: true
    readonly useConsoleTrace?: boolean;        // default: true
}

export class DefaultLogger implements ILogger {
    constructor(@IIoCModule iocModule: IIoCModule, @IClock clock: IClock, @Many(ILoggerSink) sinks: ILoggerSink[]);
    isEnabled(logLevel: LogLevel, category?: string): boolean;
    forContext(category: string): ILogger;
    // plus log/trace/debug/info/warn/error/critical
}

export class ConsoleLoggerSink implements ILoggerSink {
    constructor(levelOrOptions: LogLevel | ConsoleLoggerSinkOptions);
    setLevel(level: LogLevel): void;
    setCategoryLevel(prefix: string, level: LogLevel | undefined): void;
    log(event: LogEvent): void;
    isEnabled(logLevel: LogLevel, category?: string): boolean;
}
```
- **`services.addConsoleLogger(levelOrOptions)`** registers:
  1. `addSystemClock()` (`tryAddSingleton(SystemClock)` — `SystemClock` is internal and not directly exported)
  2. `addSingleton(ConsoleLoggerSink, { baseArgs: [levelOrOptions] })`
  3. `tryAddScoped(DefaultLogger)` (scoped so `event.scope` reflects each child `IIoCModule.path`)
- **Bundler-safe categories**: Use `@Logger(IMyService)` or `@Logger("pkg/Feature")` (optional 2nd arg: `optional?: boolean`) or `logger.forContext?.("sub")`. Chaining `forContext` on a `ContextLogger` joins with `:` (`"a:b"`). Plain test mocks lacking `forContext` fall back cleanly to the mock instance.
- **Template interpolation**: `{Key}` placeholders (matching `/\{([\w]+)\}/gi`) consume positional `params` in order of first appearance; repeated `{Key}` reuses the captured value without consuming another arg; unconsumed params are stored in `properties[LogEvent.extraValues]`; raw template is in `properties[LogEvent.template]`. Short-circuits completely when `!this.isEnabled(logLevel, category)`.
- **`ConsoleLoggerSink` category filtering**: Longest-prefix match on exact equality or segment boundary (`/`, `:`, `.`). Supports runtime updates via `setLevel(level)` and `setCategoryLevel(prefix, level | undefined)`.

### Configuration (`src/core-services/iconfiguration.ts`)
```ts
export const IConfiguration = ServiceIdentifier<IConfiguration>({
    namespace: "@aster-js/ioc", name: "IConfiguration", unique: true
});

export interface IConfiguration<T = unknown> extends IDisposable {
    readonly values: Readonly<T>;
    readonly onDidUpdated: IEvent<[key: keyof T, newValue: any]>;
    update(config: Partial<T>): void;
}
```
- `services.addConfiguration<T>(config)` registers the internal `Configuration` class (not directly exported) as singleton.
- Initial `config` is deep-cloned via `structuredClone(config)`.
- `update(partial)` is typed as shallow `Partial<T>` in TypeScript, deep-merges nested plain objects at runtime via `utils.deepAssign` without mutating `partial`, and emits `onDidUpdated(key, values[key])` for each top-level key in `partial` whose value is `!== undefined`.

### Clock (`src/core-services/iclock.ts`)
```ts
export const IClock = ServiceIdentifier<IClock>({ namespace: "@aster-js/ioc", name: "IClock", unique: true });
export interface IClock {
    now(): Date;
    utcNow(): Date;
}
```
- `services.addSystemClock()` calls `tryAddSingleton(SystemClock)`. Register a custom `IClock` before `addConsoleLogger(...)` to override timestamps in tests.

---

## 8. Disposal Semantics

When `IDisposable.safeDispose(module)` (or `module[Symbol.dispose]()`) runs on an `IIoCModule`:
1. All child `IIoCModule`s (`Delayed<IIoCModule>` entries in `_children`) are disposed recursively.
2. `module.services` (`ServiceProvider`) is disposed:
   - Unsubscribes from `IInstantiationService.onDidServiceInstantiated`.
   - Snapshots and clears `_instances`, then calls `IDisposable.safeDisposeAll(...)` on all cached singleton/scoped instances (excluding `this`).
   - Disposes `_services` (`ServiceCollection`).
3. `this._token` (`AbortableToken`) is disposed (marking `module.running === false`).
4. **Transient instances are NEVER tracked or disposed by `ServiceProvider`**. Consumers own disposal of transient `IDisposable` objects.

---

## 9. Common Pitfalls & Anti-Patterns

1. **Do NOT use `@Inject(MyClass)`, `@InjectMany(MyClass)`, `resolveServiceId(MyClass)`, `.setup(MyClass, ...)`, or `.setupMany(MyClass, ...)` for classes decorated with `@ServiceContract(IMyService)`**:
   - `services.addSingleton(MyClass)` binds under `IMyService` (via `ServiceContract.resolve`), whereas `@Inject` / `resolveServiceId` / `.setup(MyClass)` look up `ServiceIdentifier.registry.resolve(MyClass)` (the constructor-keyed token). Always pass `IMyService` (`@IMyService`, `.setup(IMyService, ...)`) when `@ServiceContract` is present; pass `MyClass` only for anonymous classes without `@ServiceContract`.
2. **Do NOT put non-injected parameters after or between decorated DI parameters**:
   - `constructor(@ILogger logger: ILogger, id: string)` throws at resolution time. Always place dynamic / `baseArgs` parameters first, followed by contiguous decorated parameters.
3. **Do NOT use `@Optional(IMyOptions)` or `@IMyOptions` for layered option tokens**:
   - Single-service lookup returns only the first matching descriptor (child-first) without merging. Always use `@Options(IMyOptions)` so root-to-child partial registrations deep-merge cleanly.
4. **Do NOT assume `unique: true` prevents multiple registrations**:
   - `unique: true` only selects a shared string key (`"namespace/name"`) instead of a `Symbol` so cross-bundle resolution works. `ServiceCollection` still allows multiple registrations per token (`add*`); use `tryAdd*` to avoid duplicate registration in the same scope.
5. **Do NOT forget that `await module.start()` returns `boolean` and does NOT throw on setup failure**:
   - Uncaught setup errors reject `module.ready` and make `start()` return `false`. Check the return value or `await module.ready` so startup errors are never silently dropped (and to prevent unhandled rejections on `module.ready`).
6. **Do NOT assume `setupMany()` includes parent scopes by default**:
   - `setupMany(Token, fn)` defaults to `currentScopeOnly = true`, whereas `@Many(Token)` and `services.getAll(Token)` default to including parent scopes (`currentScopeOnly = false`). Pass `false` explicitly if parent services should be included.
7. **Do NOT treat `services.getAll(Token)` as an array**:
   - `getAll()` returns a lazy `Iterable<T>`. Spread `[...services.getAll(Token)]` or iterate with `for..of`.
8. **Do NOT call `services.resolve(MyClass)(...args)` without `new`**:
   - `resolve(ctor)` returns a subclass `Constructor` — invoke it with `new ResolvedCtor(...baseArgs)`.
9. **Do NOT return a `Promise` from `IServiceFactory.create()`**:
   - Factories must be synchronous; async initialization belongs in `.setup()` / `.use()` hooks.
10. **Do NOT leak proxies from `IServiceAccessor` (`.use()` or `IServiceFactory.create()`)**:
    - `IServiceAccessor` is disposed when the callback/factory finishes, revoking all `ServiceProxy` objects it returned.
11. **Do NOT use `this.constructor.name` for logger categories**:
    - Minifiers mangle class names. Always use `@Logger(IServiceId)` or `@Logger("namespace/Feature")`.
12. **Do NOT pass `null`/`undefined` or plain objects to 1-arg `addInstance(value)`**:
    - `addInstance(null)` throws; `addInstance({ a: 1 })` registers under `Object`'s constructor token. Always pass an explicit `ServiceIdentifier` (`addInstance(IToken, value)`).
13. **Do NOT chain `.continueWithoutAwaiting()` and `.catch(...)` on the same setup action**:
    - Both methods on `ISetupIoCContainerBuilder` return `IIoCContainerBuilder` (not `ISetupIoCContainerBuilder`), so only one modifier can be attached per `.use()` / `.setup()` / `.setupMany()` call.

---

## 10. Complete Public Export Index (`src/index.ts`)

| Sub-module | Exported Symbols |
| :--- | :--- |
| `service-collection` | `IServiceCollection`, `ServiceCollection` |
| `service-descriptors` | `ServiceOptions`, `IServiceDescriptor`, `ServiceDescriptor`, `ServiceFactoryDescriptor`, `ServiceLifetime`, `ServiceScope` *(plus `ServiceCollection` prototype/interface extensions: `addService`, `addScoped`, `tryAddScoped`, `addSingleton`, `tryAddSingleton`, `addTransient`, `tryAddTransient`, `addServiceFactory`, `addScopedFactory`, `tryAddScopedFactory`, `addSingletonFactory`, `tryAddSingletonFactory`, `addTransientFactory`, `tryAddTransientFactory`, `addInstance`)* |
| `service-provider` | `IServiceAccessor`, `IServiceProvider`, `ServiceAccessor`, `ServiceProvider`, `ServiceProxy`, `isServiceProxy`, `isServiceProxyFor`, `InstantiationError`, `ServiceIdentity`, `setIdentity`, `ResolutionOrder` |
| `service-registry` | `isAllowedScope`, `resolveServiceId`, `ServiceContract`, `ServiceFactoryTag`, `IServiceFactory`, `ServiceFactoryDelegate`, `ServiceFactoryConstructor`, `ServiceFactory`, `ServiceIdentifierTag`, `ServiceIdentifierOptions`, `ServiceIdentifier`, `ServiceIdentifierDecorator`, `ServiceIdentifierImpl`, `DependencyParameterType`, `DependencyParameter`, `ServiceRegistry`, `Optional`, `Many`, `Options`, `Inject`, `InjectMany` |
| `ioc-module` | `IIoCModule`, `IoCModuleSetupResultBehavior`, `IoCModuleSetupExecBehavior`, `IIoCModuleSetupAction`, `SetupErrorHandlerDelegate`, `SetupErrorHandlerResult`, `SafeIoCModuleSetupAction`, `IoCModuleCallbackSetupAction`, `IoCModuleServiceSetupAction`, `IoCModuleManyServiceSetupAction`, `ServiceSetupDelegate`, `IoCModuleConfigureDelegate`, `IoCModuleSetupDelegate`, `IIoCContainerBuilder`, `ISetupIoCContainerBuilder`, `IoCContainerBuilder`, `IoCModuleFactory`, `IoCModule`, `IoCKernel`, `IoCKernelBuilder`, `IoCContainer`, `IoCModuleBuilder`, `findRootService`, `firstParentService`, `AllParentServices`, `getAllParents` |
| `core-services` | `DefaultLogger`, `ConsoleLoggerSink`, `ConsoleLoggerSinkOptions`, `ILogger`, `ILoggerSink`, `Logger`, `LogEvent`, `LogLevel`, `IConfiguration`, `IClock` *(plus `ServiceCollection` prototype/interface extensions: `addConsoleLogger`, `addSystemClock`, `addConfiguration`)* |

*(Internal-only, **not** exported from `@aster-js/ioc`: `SystemClock`, `Configuration`, `LogEventPropertyKey`, `IDependencyResolver`, `DependencyResolver`, `IInstantiationService`, `InstantiationService`, `InstantiationContext`, `ServiceEntry`, `SetupIoCContainerBuilder`.)*

---

## 11. Commands & Detailed Guides

```bash
npm run build      # Compile ESM (lib/esm/) and CJS (lib/cjs/) TypeScript outputs
npm test           # Compile tests, bundle via Rollup, run Karma
npm run test:node  # Compile tests, bundle via Rollup, run Mocha in Node.js
npm run debug      # Run Karma in interactive debug mode
```

For deep-dive guides with full examples, see:
- [`doc/service-identifier.md`](./doc/service-identifier.md)
- [`doc/injection-methods.md`](./doc/injection-methods.md)
- [`doc/factory.md`](./doc/factory.md)
- [`doc/provider.md`](./doc/provider.md)
- [`doc/logging-and-configuration.md`](./doc/logging-and-configuration.md)
