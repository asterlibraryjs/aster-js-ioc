import { Constructor } from "@aster-js/core";

import { ServiceIdentifier, ServiceIdentifierOptions, ServiceIdentifierTag } from './service-identifier';

export type DependencyParameterType = "optional" | "required" | "many" | "options";

export interface DependencyParameter {
    readonly serviceId: ServiceIdentifier;
    readonly index: number;
    readonly type: DependencyParameterType;
    readonly transform?: (service: any) => any;
}

export class ServiceRegistry {
    private readonly _serviceIds: Map<string | symbol | Constructor, [ServiceIdentifier, ServiceIdentifierOptions]> = new Map();
    // WeakMap avoids retaining dynamically created factory classes (e.g. CallbackServiceFactory from IServiceFactory.create)
    // and their closures after their owning IoC scope is disposed.
    private readonly _dependencies: WeakMap<Constructor, DependencyParameter[]> = new WeakMap();

    constructor(
        private readonly _resolver: (ctor: Constructor) => ServiceIdentifier
    ) { }

    *dependencies(ctor: Constructor): Iterable<DependencyParameter> {
        const deps = this._dependencies.get(ctor);
        if (deps)  {
            let nextIdx = -1;
            for (const dep of deps.sort((l, r) => l.index - r.index)) {
                if (nextIdx === -1) { // First service
                    nextIdx = dep.index;
                }
                else if(nextIdx !== dep.index) {
                    throw new Error(
                        `Invalid parameter order in constructor of ${ctor.name} at index ${dep.index}.` +
                        `Dynamic parameters must be first in the constructor.`
                    );
                }
                yield dep;
                nextIdx++;
            }
        }
    }

    get(tag: string | symbol | Constructor): ServiceIdentifier | null {
        const entry = this._serviceIds.get(tag);
        return entry ? entry[0] : null;
    }

    resolve(ctor: Constructor): ServiceIdentifier {
        const entry = this._serviceIds.get(ctor);
        if (entry) return entry[0];

        return this._resolver(ctor);
    }

    add(serviceId: ServiceIdentifier, options: ServiceIdentifierOptions): void {
        const tagId = ServiceIdentifierTag(serviceId);

        if (!tagId) {
            throw new Error(`Invalid service id: ${serviceId}`);
        }

        if (this._serviceIds.has(tagId)) {
            throw new Error(`Service "${options.name}" already exists.`);
        }

        this._serviceIds.set(tagId, [serviceId, options]);
    }

    addDependency(serviceCtor: Constructor, serviceId: ServiceIdentifier, index: number, type: DependencyParameterType, transform?: (service: any) => any): void {
        const entry: DependencyParameter = transform
            ? { serviceId, index, type, transform }
            : { serviceId, index, type };
        const dependencies = this._dependencies.get(serviceCtor);
        if (dependencies) {
            dependencies.push(entry);
            dependencies.sort((a, b) => a.index - b.index);
        }
        else {
            this._dependencies.set(serviceCtor, [entry]);
        }
    }
}
