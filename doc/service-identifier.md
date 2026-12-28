## ServiceIdentifier

A service identifier is an identifier used to register a service implementation in the module
and retrieve it from the `IServiceProvider` or during the injection.

## Declaring a `ServiceIdentifier`

```ts
export const IHttpClient = ServiceIdentifier("IHttpClient");
```

The declared identifier will miss a bit of typing
so we are going to leverage Typescript declaration merging
to declare the type of the service
and specifying the type in the generic argument of `ServiceIdentifier<T>`:

```ts
export const IHttpClient = ServiceIdentifier<IHttpClient>("IHttpClient");
export interface IHttpClient{
    get(url: string): Promise<unknown>;
    post(url: string, body: string): Promise<unknown>;
}
```

### Options

- `unique` *(default: `false`)*: Controls whether the service key is a globally shared string (`"namespace/name"`) or a private `Symbol`:
  - **`unique: true`**: Uses the string `"namespace/name"` as the key, making the service ID globally unique and resolvable across separate bundles/modules (the registry throws if two `ServiceIdentifier`s claim the same `"namespace/name"`). **Recommended for published libraries** together with `namespace`.
  - **`unique: false`**: Uses a private `Symbol("namespace/name")` so two declarations with the same name stay distinct and do not merge/collide. Avoid `unique: false` in shared libraries because separate bundle copies will generate different `Symbol` instances that cannot resolve each other.
- `namespace`: Prefix concatenated with `name` (`"namespace/name"`) to avoid naming conflicts across libraries. A recommended pattern is to create a custom `ServiceIdentifier` factory for your package:
```ts
import { ServiceIdentifier } from "@aster-js/ioc";

export function PackageServiceId<T>(name: string, unique: boolean = true): ServiceIdentifier<T> {
    return ServiceIdentifier<T>({ name, namespace: "my-package-name", unique });
}
```


## `ServiceIdentifier` for external libraries

To register an external library service that does not use aster ioc
but have the same behavior and functionalities as other services in your application,
you can declare a `ServiceIdentifier` this way:

```ts
export const WeatherApiClientId = ServiceIdentifier.of(WeatherApiClient);
```
