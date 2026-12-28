import { Constructor } from "@aster-js/core";

import { IServiceFactory } from "../service-registry/service-factory";
import { ServiceCollection } from "../service-collection/service-collection";

import { ServiceOptions } from "./iservice-descriptor";
import { ServiceLifetime, ServiceScope } from "./scopes";
import { ServiceFactoryDescriptor } from "./service-factory-descriptor";
import { ServiceContract, ServiceIdentifier } from "../service-registry";

interface IServiceCollectionInstanceExtensions {
    /** Add the provided instance as a singleton */
    addInstance(instance: any, options?: Omit<ServiceOptions, "baseArgs">): ServiceCollection;
    /** Add the provided instance as a singleton */
    addInstance(serviceId: ServiceIdentifier, instance: any, options?: Omit<ServiceOptions, "baseArgs">): ServiceCollection;
}

declare module "../service-collection/service-collection" {
    interface ServiceCollection extends IServiceCollectionInstanceExtensions { }
}


function addInstance(this: ServiceCollection, instance: any, options?: Omit<ServiceOptions, "baseArgs">): ServiceCollection;
function addInstance(this: ServiceCollection, serviceId: ServiceIdentifier, instance: any, options?: Omit<ServiceOptions, "baseArgs">): ServiceCollection;
function addInstance(this: ServiceCollection, servicerIdOrInstance: any, instanceOrOptions?: any, options: Omit<ServiceOptions, "baseArgs"> = {}) {
    let instance: any;
    let serviceId: ServiceIdentifier;
    if (ServiceIdentifier.is(servicerIdOrInstance)) {
        serviceId = servicerIdOrInstance;
        instance = instanceOrOptions;
    }
    else {
        if (servicerIdOrInstance === null || servicerIdOrInstance === undefined) {
            throw new Error("Cannot infer ServiceIdentifier from null or undefined instance.");
        }
        instance = servicerIdOrInstance;
        options = instanceOrOptions ?? {};
        serviceId = ServiceContract.resolve(instance.constructor ?? Object);
    }

    const { delayed = false, scope = ServiceScope.both } = options;

    class CustomInstanceServiceFactory implements IServiceFactory {
        static readonly targetType: Constructor = instance?.constructor ?? Object;
        create(): any { return instance; }
    }

    const desc = new ServiceFactoryDescriptor(
        serviceId,
        ServiceLifetime.singleton,
        scope,
        CustomInstanceServiceFactory,
        [],
        delayed
    );
    return this.add(desc);
}

Object.assign(ServiceCollection.prototype, <IServiceCollectionInstanceExtensions>{
    addInstance
});
