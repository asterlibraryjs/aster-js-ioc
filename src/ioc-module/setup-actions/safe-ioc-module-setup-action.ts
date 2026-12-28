import type { AbortToken } from "@aster-js/async";

import type { IServiceProvider } from "../../service-provider";

import { IIoCModuleSetupAction, IoCModuleSetupExecBehavior, IoCModuleSetupResultBehavior } from "../iioc-module";

/**
 * Error handler invoked when a setup action throws.
 *
 * - Returning `void` (`undefined`), `true`, or {@link SetupErrorHandlerResult.continue} treats the error as handled and continues subsequent setup actions.
 * - Returning `false` or {@link SetupErrorHandlerResult.stop} halts subsequent setup actions without throwing.
 * - Returning {@link SetupErrorHandlerResult.throw} rethrows the error.
 * - When no error handler is attached (no `.catch(...)`), uncaught setup errors are always rethrown.
 */
export type SetupErrorHandlerDelegate = (err: any, provider: IServiceProvider) => SetupErrorHandlerResult | boolean | void;

export enum SetupErrorHandlerResult {
    stop,
    continue,
    throw
}

export abstract class SafeIoCModuleSetupAction implements IIoCModuleSetupAction {
    private _errorHandler?: SetupErrorHandlerDelegate;
    private _execBehavior: IoCModuleSetupExecBehavior = IoCModuleSetupExecBehavior.blocking;

    get execBehavior(): IoCModuleSetupExecBehavior { return this._execBehavior; }

    /**
     * Executes the setup action and applies the configured error handling policy on failure:
     * - If no error handler is registered, the error is rethrown immediately.
     * - If an error handler is registered and returns `undefined` (`void`), `true`, or `continue`, setup continues.
     * - If the handler returns `false` or `stop`, setup halts cleanly.
     * - If the handler returns `throw`, the error is rethrown.
     */
    async exec(provider: IServiceProvider, token?: AbortToken): Promise<IoCModuleSetupResultBehavior> {
        try {
            await this.execImpl(provider, token);
            return IoCModuleSetupResultBehavior.continue;
        }
        catch (err) {
            if (!this._errorHandler) throw err;

            const behavior = this._errorHandler(err, provider);
            switch (behavior) {
                case undefined:
                case true:
                case SetupErrorHandlerResult.continue:
                    return IoCModuleSetupResultBehavior.continue;
                case SetupErrorHandlerResult.stop:
                case false:
                    return IoCModuleSetupResultBehavior.stop;
                case SetupErrorHandlerResult.throw:
                    throw err;
                default:
                    throw new Error("Invalid result");
            }
        }
    }

    abstract execImpl(provider: IServiceProvider, token?: AbortToken): Promise<void>;

    continueWithoutAwaiting(): void {
        this._execBehavior = IoCModuleSetupExecBehavior.asynchronous;
    }

    onError(errorHandler: SetupErrorHandlerDelegate): void {
        this._errorHandler = errorHandler;
    }
}
