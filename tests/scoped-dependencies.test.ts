import { assert } from "chai";
import { IoCKernel, ServiceContract, ServiceIdentifier, ServiceScope } from "../src";
import { BasicCustomerService, ICustomerService, HttpService } from "./service.mocks";

describe("Scopes", () => {

    it("Should reuse the same instance in each child scope", async () => {
        const kernel = IoCKernel.create()
            .configure(services => {
                services
                    .addSingleton(BasicCustomerService)
                    .addSingleton(HttpService);
            })
            .build();

        const child1 = kernel.createChildScope("child1").build();
        const child2 = kernel.createChildScope("child2").build();

        const kernelResult = kernel.services.get(ICustomerService, true);
        const result1 = child1.services.get(ICustomerService, true);
        const result2 = child2.services.get(ICustomerService, true);

        assert.instanceOf(kernelResult, BasicCustomerService);
        assert.instanceOf(result1, BasicCustomerService);
        assert.instanceOf(result2, BasicCustomerService);
        assert.equal(kernelResult, result1);
        assert.equal(result1, result2);
    });

    it("Should create a new instance of a service in each scope", async () => {
        const kernel = IoCKernel.create()
            .configure(services => {
                services
                    .addScoped(BasicCustomerService)
                    .addSingleton(HttpService);
            })
            .build();

        const child1 = kernel.createChildScope("child1").build();
        const child2 = kernel.createChildScope("child2").build();

        const result1 = child1.services.get(ICustomerService, true);
        const result2 = child2.services.get(ICustomerService, true);

        assert.instanceOf(result1, BasicCustomerService);
        assert.instanceOf(result2, BasicCustomerService);
        assert.notEqual(result1, result2);
    });

    it("Should not be able to get instance in a child when scope is limited to container", async () => {
        const kernel = IoCKernel.create()
            .configure(services => {
                services
                    .addScoped(BasicCustomerService, { scope: ServiceScope.container })
                    .addSingleton(HttpService);
            })
            .build();

        const child = kernel.createChildScope("child1").build();

        const kernelSvc = kernel.services.get(ICustomerService, false);
        const childSvc = child.services.get(ICustomerService, false);

        assert.isUndefined(childSvc);
        assert.instanceOf(kernelSvc, BasicCustomerService);
    });

    it("Should not be able to get instance in container when scope is limited to children", async () => {
        const kernel = IoCKernel.create()
            .configure(services => {
                services
                    .addScoped(BasicCustomerService, { scope: ServiceScope.children })
                    .addSingleton(HttpService);
            })
            .build();

        const child = kernel.createChildScope("child1").build();

        const kernelSvc = kernel.services.get(ICustomerService, false);
        const childSvc = child.services.get(ICustomerService, false);

        assert.isUndefined(kernelSvc);
        assert.instanceOf(childSvc, BasicCustomerService);
    });

    it("Should return parent and child services from getAll() respecting ServiceScope and currentScopeOnly", () => {
        const IPlugin = ServiceIdentifier<{ readonly name: string }>("IPlugin");
        class ParentChildrenOnlyPlugin { readonly name = "parent-children-only"; }

        const kernel = IoCKernel.create()
            .configure(services => {
                services.addInstance(IPlugin, { name: "parent-both" }, { scope: ServiceScope.both });
                services.addScoped(IPlugin, ParentChildrenOnlyPlugin, { scope: ServiceScope.children });
                services.addInstance(IPlugin, { name: "parent-container-only" }, { scope: ServiceScope.container });
            })
            .build();

        const child = kernel.createChildScope("child1")
            .configure(services => {
                services.addInstance(IPlugin, { name: "child-both" }, { scope: ServiceScope.both });
                services.addInstance(IPlugin, { name: "child-container-only" }, { scope: ServiceScope.container });
            })
            .build();

        const childAll = [...child.services.getAll(IPlugin)].map(p => p.name);
        assert.deepEqual(childAll, [
            "child-both",
            "child-container-only",
            "parent-both",
            "parent-children-only"
        ]);

        const childOwnOnly = [...child.services.getAll(IPlugin, true)].map(p => p.name);
        assert.deepEqual(childOwnOnly, [
            "child-both",
            "child-container-only"
        ]);

        const kernelOwn = [...kernel.services.getAll(IPlugin)].map(p => p.name);
        assert.deepEqual(kernelOwn, [
            "parent-both",
            "parent-container-only"
        ]);
    });

    it("Should resolve parent scoped services per child scope in getAll()", () => {
        const ITag = ServiceIdentifier<{ readonly id: number }>("ITag");
        let nextId = 0;
        class ScopedTag { readonly id = ++nextId; }

        const kernel = IoCKernel.create()
            .configure(services => {
                services.addScoped(ITag, ScopedTag);
            })
            .build();

        const child1 = kernel.createChildScope("child1").build();
        const child2 = kernel.createChildScope("child2").build();

        const [tag1] = [...child1.services.getAll(ITag)];
        const [tag1Again] = [...child1.services.getAll(ITag)];
        const [tag2] = [...child2.services.getAll(ITag)];

        assert.instanceOf(tag1, ScopedTag);
        assert.strictEqual(tag1, tag1Again, "scoped instance should be reused within same child scope");
        assert.notStrictEqual(tag1, tag2, "each child scope should receive its own scoped instance");
    });

    it("Should apply options and resolve @ServiceContract in 2-arg addInstance(instance, options)", () => {
        const ICustomSvc = ServiceIdentifier<CustomSvc>("ICustomSvc");
        @ServiceContract(ICustomSvc)
        class CustomSvc { readonly label = "contract-instance"; }

        const instance = new CustomSvc();
        const kernel = IoCKernel.create()
            .configure(services => {
                services.addInstance(instance, { scope: ServiceScope.container });
            })
            .build();

        const child = kernel.createChildScope("child").build();

        const resolved = kernel.services.get(ICustomSvc, true);
        assert.instanceOf(resolved, CustomSvc);
        assert.equal(resolved.label, "contract-instance");
        assert.isUndefined(child.services.get(ICustomSvc, false), "ServiceScope.container option should prevent child resolution");
    });

    it("Should throw on null/undefined without explicit ServiceIdentifier and support null-prototype objects with explicit ServiceIdentifier", () => {
        const INullProto = ServiceIdentifier<Record<string, unknown>>("INullProto");
        const INullable = ServiceIdentifier<unknown>("INullable");
        const nullProtoObj = Object.assign(Object.create(null), { ok: true });

        assert.throws(() => {
            IoCKernel.create().configure(services => services.addInstance(null)).build();
        }, /Cannot infer ServiceIdentifier/);

        assert.throws(() => {
            IoCKernel.create().configure(services => services.addInstance(undefined)).build();
        }, /Cannot infer ServiceIdentifier/);

        const kernel = IoCKernel.create()
            .configure(services => {
                services.addInstance(INullProto, nullProtoObj);
                services.addInstance(INullable, null);
            })
            .build();

        assert.isTrue(kernel.services.get(INullProto, true).ok);
    });
});
