import { assert } from "chai";
import { IDisposable } from "@aster-js/core";
import { IoCKernel, IoCModule, IServiceAccessor, IServiceFactory, resolveServiceId, ServiceIdentifier } from "../src";

describe("Dependency Injection with 1 level of graph resolution", () => {
    class Disposable {
        disposed: boolean = false;
        [Symbol.dispose]() {
            this.disposed = true;
        }
    }

    it("Should dispose properly an empty kernel", async () => {
        const kernel = <IoCKernel>IoCKernel.create().build();

        await kernel.start();

        assert.isFalse(kernel.disposed);

        IDisposable.safeDispose(kernel);

        assert.isTrue(kernel.disposed);
    });

    it("Should dispose properly a kernel and its registered services", async () => {
        const kernel = <IoCKernel>IoCKernel.create().configure(x => x.addScoped(Disposable)).build();

        await kernel.start();

        const svc = kernel.services.get(resolveServiceId(Disposable), true);

        assert.isFalse(kernel.disposed);
        assert.isFalse(svc.disposed);

        IDisposable.safeDispose(kernel);

        assert.isTrue(kernel.disposed);
        assert.isTrue(svc.disposed);
    });

    it("Should dispose properly a kernel and its children", async () => {
        const kernel = <IoCKernel>IoCKernel.create().build();
        await kernel.start();

        const child = <IoCModule>kernel.createChildScope("bob").configure(x => x.addScoped(Disposable)).build();
        await child.start();

        const svc = child.services.get(resolveServiceId(Disposable), true);

        assert.isFalse(kernel.disposed);
        assert.isFalse(child.disposed);
        assert.isFalse(svc.disposed);

        IDisposable.safeDispose(kernel);

        assert.isTrue(kernel.disposed);
        assert.isTrue(child.disposed);
        assert.isTrue(svc.disposed);
    });

    it("Should dispose ServiceFactory even when create() throws", () => {
        const IFailing = ServiceIdentifier<{ readonly ok: boolean }>("IFailing");
        let factoryDisposed = false;

        class FailingFactory implements IServiceFactory {
            static readonly targetType = Object;
            create(): any {
                throw new Error("factory boom");
            }
            [Symbol.dispose](): void {
                factoryDisposed = true;
            }
        }

        const kernel = IoCKernel.create()
            .configure(services => services.addSingletonFactory(IFailing, FailingFactory))
            .build();

        const proxy = kernel.services.get(IFailing, true);
        assert.throws(() => proxy.ok, /factory boom/);
        assert.isTrue(factoryDisposed, "factory should be disposed in finally even when create() throws");
    });

    it("Should dispose IServiceAccessor after IoCModuleCallbackSetupAction completes", async () => {
        const ITarget = ServiceIdentifier<{ ping(): string }>("ITarget");
        class Target { ping() { return "pong"; } }

        let capturedProxy: { ping(): string } | undefined;
        let capturedAccessor: IServiceAccessor | undefined;

        const kernel = IoCKernel.create()
            .configure(services => services.addSingleton(ITarget, Target))
            .use(async acc => {
                capturedAccessor = acc;
                capturedProxy = acc.get(ITarget, true);
                assert.equal(capturedProxy.ping(), "pong");
            })
            .build();

        await kernel.start();

        assert.isDefined(capturedAccessor);
        assert.throws(() => capturedProxy!.ping(), TypeError, undefined, "revoked proxy should throw after setup action disposes accessor");
    });

});
