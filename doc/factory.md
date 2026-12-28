# Service Factory

Service factories provide a way to defer and customize service instantiation when a class requires custom construction logic or non-DI arguments resolved at runtime.

All `*Factory` registrations (`addSingletonFactory`, `addScopedFactory`, `addTransientFactory`, and their `tryAdd*Factory` variants) wrap the returned service in a lazy proxy so `create()` is not called until the service is first accessed.

## Delegate Factory (`IServiceFactory.create`)

### Step 1: Declare the Service Contract

```ts
import { ServiceIdentifier } from "@aster-js/ioc";

export const ICustomerService = ServiceIdentifier<ICustomerService>("ICustomerService");

export interface ICustomerService {
    getCustomer(id: string): Promise<Customer>;
}
```

### Step 2: Declare the Service Implementation

```ts
import { ICustomerService } from "./icustomer-service";

export class CustomerService implements ICustomerService {
    constructor(private readonly _baseAddress: string) { }

    getCustomer(id: string): Promise<Customer> {
        return fetch(`${this._baseAddress}/customers/${id}`).then(x => x.json());
    }
}
```

### Step 3: Register the Factory

```ts
import { IoCKernel, IServiceFactory, IConfiguration } from "@aster-js/ioc";
import { ICustomerService } from "./icustomer-service";
import { CustomerService } from "./customer-service";

type AppConfig = { readonly API_URL: string };

const kernel = IoCKernel.create()
    .configure(services => {
        services
            .addConfiguration<AppConfig>({ API_URL: "" })
            .addSingletonFactory(
                IServiceFactory.create(
                    ICustomerService,
                    acc => {
                        const config = acc.get(IConfiguration, true) as IConfiguration<AppConfig>;
                        return new CustomerService(config.values.API_URL);
                    },
                    // Providing targetType lets instanceof work before lazy materialization
                    CustomerService
                )
            );
    })
    .setup(IConfiguration, cfg => cfg.update({ API_URL: "https://my-api.com/v1" }))
    .build();

await kernel.start();

const svc = kernel.services.get(ICustomerService, true);
```

> **Note**: Inside `IServiceFactory.create(id, acc => ...)`, the factory injects `@Optional(IServiceAccessor)` (`acc`), which is registered automatically as transient by `IoCKernel`. `acc` returns revocable `ServiceProxy` instances and is automatically disposed once `create()` finishes. Do not capture `acc` or keep proxies obtained from `acc` beyond `create()`. (If using a standalone `ServiceProvider.create(...)` without `IoCKernel`, register `ServiceAccessor` explicitly if your factory delegate uses `acc`.)

## Dedicated Factory Class (`@ServiceFactory`)

When factory logic grows or needs multiple injected dependencies, use a dedicated class decorated with `@ServiceFactory`:

```ts
import { IServiceFactory, ServiceFactory, IConfiguration } from "@aster-js/ioc";
import { ICustomerService } from "./icustomer-service";
import { CustomerService } from "./customer-service";

type AppConfig = { readonly API_URL: string };

@ServiceFactory(ICustomerService)
export class CustomerServiceFactory implements IServiceFactory<ICustomerService> {
    static readonly targetType = CustomerService;

    constructor(@IConfiguration private readonly _config: IConfiguration<AppConfig>) { }

    create(): ICustomerService {
        return new CustomerService(this._config.values.API_URL);
    }
}
```

Registration then needs only the factory class (or an explicit `ServiceIdentifier` if `@ServiceFactory` is omitted):

```ts
import { IoCKernel, IConfiguration } from "@aster-js/ioc";
import { ICustomerService } from "./icustomer-service";
import { CustomerServiceFactory } from "./customer-service-factory";

const kernel = IoCKernel.create()
    .configure(services => {
        services
            .addConfiguration({ API_URL: "" })
            .addSingletonFactory(CustomerServiceFactory);
    })
    .setup(IConfiguration, cfg => cfg.update({ API_URL: "https://my-api.com/v1" }))
    .build();

await kernel.start();

const svc = kernel.services.get(ICustomerService, true);
```

## Important Rules

- **Synchronous only**: `IServiceFactory.create()` cannot return a `Promise` — doing so throws an error. Perform asynchronous initialization in `.setup()` or `.use()` hooks on the container builder.
- **Automatic factory disposal**: After `create()` completes (or throws), the factory instance is immediately disposed via `IDisposable.safeDispose(factory)`.
- **Provide `static readonly targetType`**: Setting `targetType` ensures `instanceof` checks match the target class even before the lazy proxy triggers `create()`.
- **Factory options & `addInstance`**: All `*Factory` registration helpers (`addServiceFactory`, `addSingletonFactory`, `addScopedFactory`, `addTransientFactory`, and `tryAdd*Factory`) accept `ServiceOptions` (`delayed`, `scope`, and `baseArgs` passed to the factory class constructor). `services.addInstance(...)` also uses `ServiceFactoryDescriptor` under the hood as `ServiceLifetime.singleton` (returning a `Lazy` proxy on first retrieval); pass an explicit `ServiceIdentifier` whenever registering `null`, `undefined`, primitives, or plain/null-prototype objects.
