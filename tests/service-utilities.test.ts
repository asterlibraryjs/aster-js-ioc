import { assert } from "chai";
import {
    AllParentServices, findRootService, firstParentService,
    IoCKernel, IServiceFactory, IServiceProvider, resolveServiceId,
    ServiceIdentifier, ServiceIdentity, ServiceProvider
} from "../src";
import { setIdentity } from "../src/service-provider/service-identity";
import { ICustomerService } from "./service.mocks";

describe("Service utils", () => {

    it("Should resolve from actual service id", async () => {
        const result = resolveServiceId(ICustomerService);

        assert.equal(ICustomerService, result);
    });

    it("Should resolve a new service id ", async () => {
        const before = ServiceIdentifier.registry.get(Object);
        assert.isNull(before);

        const result = resolveServiceId(Object);

        const after = ServiceIdentifier.registry.get(Object);
        assert.isNotNull(after);

        assert.equal(after, result);
    });

    it("Should tag core service instances with ServiceIdentity rather than their constructors", () => {
        const kernel = IoCKernel.create().build();
        const child = kernel.createChildScope("child").build();

        const rootIdentity = ServiceIdentity.get(kernel.services);
        const childIdentity = ServiceIdentity.get(child.services);

        assert.isDefined(rootIdentity);
        assert.isDefined(childIdentity);
        assert.equal(rootIdentity!.desc.serviceId, IServiceProvider);
        assert.strictEqual(rootIdentity!.desc.ctor, ServiceProvider);
        assert.strictEqual(rootIdentity!.owner, kernel.services);
        assert.strictEqual(childIdentity!.owner, kernel.services);
        assert.notEqual(rootIdentity!.uuid, childIdentity!.uuid);
        assert.isFalse(ServiceIdentity.isProxy(kernel.services));
        assert.throws(() => ServiceIdentity.get(ServiceProvider));
    });

    it("Should ignore primitive/null targets in setIdentity and preserve targetType prototype for delayed factories", () => {
        const kernel = IoCKernel.create().build();
        assert.doesNotThrow(() => setIdentity(null, {} as any, kernel.services));
        assert.doesNotThrow(() => setIdentity(undefined, {} as any, kernel.services));
        assert.doesNotThrow(() => setIdentity("primitive", {} as any, kernel.services));
        assert.doesNotThrow(() => setIdentity(42, {} as any, kernel.services));

        class TargetModel { readonly kind = "target"; }
        const ITargetModel = ServiceIdentifier<TargetModel>("ITargetModel");
        class TargetModelFactory implements IServiceFactory<TargetModel> {
            static readonly targetType = TargetModel;
            create(): TargetModel { return new TargetModel(); }
        }

        const delayedKernel = IoCKernel.create()
            .configure(services => {
                services.addSingletonFactory(ITargetModel, TargetModelFactory, { delayed: true });
            })
            .build();

        const proxy = delayedKernel.services.get(ITargetModel, true);
        assert.instanceOf(proxy, TargetModel, "delayed factory proxy should match targetType prototype before instantiation");
        assert.equal(proxy.kind, "target");
    });

    it("Should not yield duplicate ancestor services in AllParentServices() across 3-level hierarchy", () => {
        const IMarker = ServiceIdentifier<{ readonly level: string }>("IMarker");

        const root = IoCKernel.create()
            .configure(services => services.addInstance(IMarker, { level: "root" }))
            .build();
        const mid = root.createChildScope("mid").build();
        const leaf = mid.createChildScope("leaf")
            .configure(services => services.addInstance(IMarker, { level: "leaf" }))
            .build();

        const withSelf = [...AllParentServices(IMarker, leaf, true)].map(s => s.level);
        assert.deepEqual(withSelf, ["leaf", "root"]);

        const parentsOnly = [...AllParentServices(IMarker, leaf, false)].map(s => s.level);
        assert.deepEqual(parentsOnly, ["root"]);

        assert.equal(findRootService(IMarker, leaf)?.level, "root");
        assert.equal(firstParentService(IMarker, leaf)?.level, "root");
    });

});
