import { assert } from "chai";
import { IoCKernel, ServiceContract, ServiceIdentifier, Options, resolveServiceId } from "../src";

describe("Dependency Injection without Graph", () => {

    const IServiceOptions = ServiceIdentifier<IServiceOptions>("IServiceOptions");
    interface IServiceOptions {
        readonly name: string;
        readonly count: number;
        readonly enabled: boolean;
    }

    @ServiceContract(IServiceOptions)
    class DefaultOptions implements IServiceOptions {
        readonly name: string = "bob";
        readonly count: number = 0;
        readonly enabled: boolean = false;
    }

    class CustomerService {
        constructor(
            @Options(IServiceOptions) readonly options: IServiceOptions
        ) { }
    }

    it("Should be auto registered in service collection", () => {
        const container = IoCKernel.create()
            .configure(services => {
                services.addSingleton(CustomerService);
                services.addSingleton(DefaultOptions);


                services.addInstance(IServiceOptions, { count: 22, enabled: true }, {});
            })
            .build();

        const serviceId = resolveServiceId(CustomerService);
        const result = container.services.get(serviceId, true);

        assert.isTrue(result.options.enabled, "result.options.enabled");
        assert.equal(result.options.count,  22, "result.options.count");
        assert.equal(result.options.name, "bob", "result.options.name");
    });

    it("Should allow child scope options to override parent scope while preserving intra-scope order", () => {
        const root = IoCKernel.create()
            .configure(services => {
                services.addSingleton(DefaultOptions);
                services.addInstance(IServiceOptions, { count: 10, enabled: true }, {});
            })
            .build();

        const child = root.createChildScope("child")
            .configure(services => {
                services.addScoped(CustomerService);
                services.addInstance(IServiceOptions, { count: 42, name: undefined as any }, {});
            })
            .build();

        const serviceId = resolveServiceId(CustomerService);
        const result = child.services.get(serviceId, true);

        assert.equal(result.options.name, "bob", "undefined in child should not overwrite parent value");
        assert.isTrue(result.options.enabled, "parent override should be preserved");
        assert.equal(result.options.count, 42, "child scope should override parent scope");
    });

    it("Should deep-merge nested plain objects across parent and child scopes without mutating sources", () => {
        interface INestedOptions {
            readonly outlets: Readonly<Record<string, string>>;
            readonly retry: { readonly count: number; readonly delayMs: number };
            readonly tags: ReadonlyArray<string>;
        }
        const INestedOptions = ServiceIdentifier<INestedOptions>("INestedOptions");

        class Consumer {
            constructor(@Options(INestedOptions) readonly options: INestedOptions) { }
        }

        const rootDefaults = {
            outlets: { main: "#main", sidebar: "#sidebar" },
            retry: { count: 3, delayMs: 100 },
            tags: ["base"]
        };

        const root = IoCKernel.create()
            .configure(services => {
                services.addInstance(INestedOptions, rootDefaults, {});
            })
            .build();

        const child = root.createChildScope("child")
            .configure(services => {
                services.addScoped(Consumer);
                services.addInstance(INestedOptions, {
                    outlets: { modal: "#modal" },
                    retry: { delayMs: 500 },
                    tags: ["override"]
                }, {});
            })
            .build();

        const consumer = child.services.get(resolveServiceId(Consumer), true);

        assert.deepEqual(consumer.options.outlets, {
            main: "#main",
            sidebar: "#sidebar",
            modal: "#modal"
        });
        assert.deepEqual(consumer.options.retry, { count: 3, delayMs: 500 });
        assert.deepEqual(consumer.options.tags, ["override"]);
        assert.deepEqual(rootDefaults.outlets, { main: "#main", sidebar: "#sidebar" }, "root source must not be mutated");
    });

    it("Should preserve class instances by reference inside nested options and return empty object when unregistered", () => {
        class CustomToken { readonly id = "tok-1"; }
        interface IComplexOptions {
            readonly token?: CustomToken;
            readonly nested?: { readonly token?: CustomToken; readonly flag?: boolean };
        }
        const IComplexOptions = ServiceIdentifier<IComplexOptions>("IComplexOptions");

        class Consumer {
            constructor(@Options(IComplexOptions) readonly options: IComplexOptions) { }
        }

        const emptyContainer = IoCKernel.create()
            .configure(services => { services.addSingleton(Consumer); })
            .build();
        assert.deepEqual(emptyContainer.services.get(resolveServiceId(Consumer), true).options, {});

        const tok = new CustomToken();
        const container = IoCKernel.create()
            .configure(services => {
                services.addSingleton(Consumer);
                services.addInstance(IComplexOptions, { token: tok, nested: { token: tok } }, {});
                services.addInstance(IComplexOptions, { nested: { flag: true } }, {});
            })
            .build();

        const resolved = container.services.get(resolveServiceId(Consumer), true).options;
        assert.strictEqual(resolved.token, tok);
        assert.strictEqual(resolved.nested?.token, tok);
        assert.isTrue(resolved.nested?.flag);
    });

});
