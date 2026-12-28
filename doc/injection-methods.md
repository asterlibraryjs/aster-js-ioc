# Service Bindings & Injection Methods

1. [Implicit Binding (`@ServiceContract`)](#implicit-binding-servicecontract)
2. [Explicit Binding](#explicit-binding)
3. [Anonymous Services (`@Inject`)](#anonymous-services-inject)
4. [Parameter Injection Decorators](#parameter-injection-decorators)
5. [Constructor Parameter Ordering](#constructor-parameter-ordering)

---

## Implicit Binding (`@ServiceContract`)

Decorating an implementation class with `@ServiceContract(ServiceId)` links it to its `ServiceIdentifier` and enforces at compile time that the class implements the contract. Registration then requires only the implementation class:

```ts
import { IoCKernel, ServiceIdentifier, ServiceContract } from "@aster-js/ioc";

// Service Identifier
export const ICustomerService = ServiceIdentifier<ICustomerService>("ICustomerService");
export interface ICustomerService {
    getCustomer(id: string): Promise<Customer>;
}

// Implementation
@ServiceContract(ICustomerService)
export class CustomerService implements ICustomerService {
    getCustomer(id: string): Promise<Customer> {
        return fetch(`/customers/${id}`).then(x => x.json());
    }
}

// Registration
const { services } = IoCKernel.create()
    .configure(services => services.addSingleton(CustomerService))
    .build();
```

---

## Explicit Binding

You can also bind a `ServiceIdentifier` to a class explicitly during registration without decorating the class with `@ServiceContract`:

```ts
const { services } = IoCKernel.create()
    .configure(services => services.addSingleton(ICustomerService, CustomerService))
    .build();
```

---

## Anonymous Services (`@Inject`)

Services do not have to declare a `ServiceIdentifier`. Registering an undecorated class automatically binds it under a constructor-keyed token:

```ts
const { services } = IoCKernel.create()
    .configure(services => {
        services
            .addSingleton(CustomerService)
            .addSingleton(GeneratedHttpClient);
    })
    .build();
```

Inject an anonymous service using `@Inject(Ctor)` (or `@Inject(Ctor, true)` for optional injection):

```ts
import { ServiceContract, Inject } from "@aster-js/ioc";

@ServiceContract(ICustomerService)
export class CustomerService implements ICustomerService {
    // @Inject resolves the constructor-keyed ServiceIdentifier for GeneratedHttpClient
    constructor(@Inject(GeneratedHttpClient) private readonly _httpClient: GeneratedHttpClient) { }

    getCustomer(id: string): Promise<Customer> {
        return this._httpClient.getCustomer(id);
    }
}
```

> **Important**: `@Inject(MyClass)`, `@InjectMany(MyClass)`, `resolveServiceId(MyClass)`, `.setup(MyClass, ...)`, and `.setupMany(MyClass, ...)` all look up the constructor-keyed token (`ServiceIdentifier.registry.resolve(MyClass)`), **not** `@ServiceContract`. If a class has `@ServiceContract(IMyService)`, inject and set it up via `IMyService` (`@IMyService`, `.setup(IMyService, ...)`), not `MyClass`.

To retrieve an anonymous service manually from `IServiceProvider`, resolve its identifier with `resolveServiceId`:

```ts
import { resolveServiceId } from "@aster-js/ioc";

const clientServiceId = resolveServiceId(GeneratedHttpClient);
const httpClient = services.get(clientServiceId, true);
```

Alternatively, create a reusable `ServiceIdentifier` once with `ServiceIdentifier.of`:

```ts
import { ServiceIdentifier, ServiceContract } from "@aster-js/ioc";

const GeneratedHttpClientId = ServiceIdentifier.of(GeneratedHttpClient);

const { services } = IoCKernel.create()
    .configure(services => {
        services
            .addSingleton(CustomerService)
            .addSingleton(GeneratedHttpClientId, GeneratedHttpClient);
    })
    .build();

// Manual retrieval
const httpClient = services.get(GeneratedHttpClientId, true);

// Decorator injection
@ServiceContract(ICustomerService)
export class CustomerService implements ICustomerService {
    constructor(@GeneratedHttpClientId private readonly _httpClient: GeneratedHttpClient) { }

    getCustomer(id: string): Promise<Customer> {
        return this._httpClient.getCustomer(id);
    }
}
```

---

## Parameter Injection Decorators

| Decorator | Signature | Behavior |
| :--- | :--- | :--- |
| `@IMyService` | Direct `ServiceIdentifier` | Required dependency; throws if unregistered. |
| `@Optional` | `@Optional(serviceId)` | Injects `undefined` if unregistered. |
| `@Many` | `@Many(serviceId)` | Injects `T[]` of all visible registrations (child-first); `[]` if none. |
| `@Options` | `@Options(serviceId)` | Deep-merges all visible registrations root-first into one object (`{}` if none). |
| `@Inject` | `@Inject(ctor, optional?)` | Injects an anonymous class registered without `@ServiceContract`. |
| `@InjectMany` | `@InjectMany(ctor)` | Injects `T[]` for an anonymous class constructor. |
| `@Logger` | `@Logger(category, optional?)` | Injects a bundler-safe categorized `ILogger` (`category` is a string or `ServiceIdentifier`). |

```ts
import { Optional, Many, Options, Logger, ILogger } from "@aster-js/ioc";

export class OrderProcessor {
    constructor(
        @Options(IOrderOptions) private readonly _options: IOrderOptions,
        @Many(IOrderValidator) private readonly _validators: IOrderValidator[],
        @Optional(IMetricsClient) private readonly _metrics: IMetricsClient | undefined,
        @Logger("shop/OrderProcessor") private readonly _logger: ILogger
    ) { }
}
```

---

## Constructor Parameter Ordering

All non-injected (`baseArgs`) constructor parameters **must come first**, followed by contiguous decorated DI parameters with no gaps:

```ts
// ✅ Valid: dynamic argument first, then contiguous injected services
class Worker {
    constructor(
        readonly workerId: string,
        @IHttpService private readonly _http: IHttpService,
        @Logger("app/Worker") private readonly _logger: ILogger
    ) { }
}

// Registered with baseArgs:
services.addScoped(Worker, { baseArgs: ["worker-1"] });

// Or instantiated ad-hoc:
const worker = services.createInstance(Worker, "worker-1");
```

Placing a non-decorated parameter after or between decorated parameters throws an error at resolution time. In addition, `baseArgs.length` must exactly match the index of the first decorated parameter — `ServiceDescriptor` validates this immediately at registration time, and `createInstance(...)` / `resolve(...)` validate it at instantiation time.
