import { Constructor } from "@aster-js/core";
import { Many, ServiceContract, ServiceIdentifier } from "../service-registry";
import { IClock } from "./iclock";
import { IIoCModule } from "../ioc-module";

export const ILogger = ServiceIdentifier<ILogger>({ namespace: "@aster-js/ioc", name: "ILogger", unique: true });
export interface ILogger {
    /** Optional logger category name when scoped via {@link Logger} or {@link forContext}. */
    readonly category?: string;
    /**
     * Log an event and propagate it over all registered sinks
     * @param logLevel Define the log level
     * @param err Error related to the event. Set as null when not relevant
     * @param templateMessage Template message that embed into curly braces each following params like this "My message with {MyParam1} and {MyParam2}"
     * @param params Params to inject into the message. Each parameter must be declared only once in order of their apperance in the template message
     */
    log(logLevel: LogLevel, err: unknown, templateMessage: string, ...params: any[]): void;
    /**
     * Log an event with a Log Level at `trace`
     * @param templateMessage Template message that embed into curly braces each following params like this "My message with {MyParam1} and {MyParam2}"
     * @param params Params to inject into the message. Each parameter must be declared only once in order of their apperance in the template message
     */
    trace(templateMessage: string, ...params: any[]): void;
    /**
     * Log an event with a Log Level at `debug`
     * @param templateMessage Template message that embed into curly braces each following params like this "My message with {MyParam1} and {MyParam2}"
     * @param params Params to inject into the message. Each parameter must be declared only once in order of their apperance in the template message
     */
    debug(templateMessage: string, ...params: any[]): void;
    /**
     * Log an event with a Log Level at `info`
     * @param templateMessage Template message that embed into curly braces each following params like this "My message with {MyParam1} and {MyParam2}"
     * @param params Params to inject into the message. Each parameter must be declared only once in order of their apperance in the template message
     */
    info(templateMessage: string, ...params: any[]): void;
    /**
     * Log an event with a Log Level at `warn`
     * @param err Error related to the event. Set as null when not relevant
     * @param templateMessage Template message that embed into curly braces each following params like this "My message with {MyParam1} and {MyParam2}"
     * @param params Params to inject into the message. Each parameter must be declared only once in order of their apperance in the template message
     */
    warn(err: unknown, templateMessage: string, ...params: any[]): void;
    /**
     * Log an event with a Log Level at `error`
     * @param err Error related to the event. Set as null when not relevant
     * @param templateMessage Template message that embed into curly braces each following params like this "My message with {MyParam1} and {MyParam2}"
     * @param params Params to inject into the message. Each parameter must be declared only once in order of their apperance in the template message
     */
    error(err: unknown, templateMessage: string, ...params: any[]): void;
    /**
     * Log an event with a Log Level at `critical`
     * @param err Error related to the event. Set as null when not relevant
     * @param templateMessage Template message that embed into curly braces each following params like this "My message with {MyParam1} and {MyParam2}"
     * @param params Params to inject into the message. Each parameter must be declared only once in order of their apperance in the template message
     */
    critical(err: unknown, templateMessage: string, ...params: any[]): void;
    /**
     * Check whether at least one registered sink accepts events at the specified log level.
     */
    isEnabled?(logLevel: LogLevel): boolean;
    /**
     * Derive a categorized child logger whose category survives bundling/minification.
     */
    forContext?(category: string): ILogger;
}

/**
 * Parameter decorator that injects a categorized {@link ILogger} bound to an explicit
 * string literal or {@link ServiceIdentifier} so the logger name survives minification.
 *
 * Falls back cleanly to the resolved {@link ILogger} instance when a custom mock without
 * `forContext` is registered.
 */
export function Logger(
    category: string | ServiceIdentifier,
    optional?: boolean
): (target: Constructor, propertyKey: string | symbol | undefined, index: number) => void {
    const name = typeof category === "string" ? category.trim() : category.toString();
    if (!name) {
        throw new Error("Logger category name must be a non-empty string or ServiceIdentifier.");
    }
    return (target: Constructor, _: string | symbol | undefined, index: number) => {
        ServiceIdentifier.registry.addDependency(
            target,
            ILogger,
            index,
            optional ? "optional" : "required",
            (logger: ILogger | undefined) => logger?.forContext ? logger.forContext(name) : logger
        );
    };
}

export type LogEventPropertyKey = string | typeof LogEvent.extraValues | typeof LogEvent.template;

export type LogEvent = {
    readonly scope: string;
    readonly category?: string;
    readonly logLevel: LogLevel;
    readonly message: string;
    readonly properties: Record<LogEventPropertyKey, any>;
    readonly time: Date;
    readonly err?: unknown;
}

export namespace LogEvent {
    export const extraValues = Symbol("extraValues");
    export const template = Symbol("template");
}

export const ILoggerSink = ServiceIdentifier<ILoggerSink>("ILoggerSink");
export interface ILoggerSink {
    log(event: LogEvent): void;
    isEnabled(logLevel: LogLevel, category?: string): boolean;
}

export enum LogLevel {
    trace,
    debug,
    info,
    warn,
    error,
    critical
}

class ContextLogger implements ILogger {
    constructor(
        private readonly _parent: DefaultLogger,
        readonly category: string
    ) { }

    isEnabled(logLevel: LogLevel): boolean {
        return this._parent.isEnabled(logLevel, this.category);
    }

    forContext(subCategory: string): ILogger {
        const normalized = subCategory.trim();
        if (!normalized) return this;
        return this._parent.forContext(`${this.category}:${normalized}`);
    }

    log(logLevel: LogLevel, err: unknown, templateMessage: string, ...params: any[]): void {
        this._parent.logWithCategory(this.category, logLevel, err, templateMessage, params);
    }

    trace(templateMessage: string, ...params: any[]): void {
        this._parent.logWithCategory(this.category, LogLevel.trace, null, templateMessage, params);
    }

    debug(templateMessage: string, ...params: any[]): void {
        this._parent.logWithCategory(this.category, LogLevel.debug, null, templateMessage, params);
    }

    info(templateMessage: string, ...params: any[]): void {
        this._parent.logWithCategory(this.category, LogLevel.info, null, templateMessage, params);
    }

    warn(err: unknown, templateMessage: string, ...params: any[]): void {
        this._parent.logWithCategory(this.category, LogLevel.warn, err, templateMessage, params);
    }

    error(err: unknown, templateMessage: string, ...params: any[]): void {
        this._parent.logWithCategory(this.category, LogLevel.error, err, templateMessage, params);
    }

    critical(err: unknown, templateMessage: string, ...params: any[]): void {
        this._parent.logWithCategory(this.category, LogLevel.critical, err, templateMessage, params);
    }
}

@ServiceContract(ILogger)
export class DefaultLogger implements ILogger {
    constructor(
        @IIoCModule private readonly _iocModule: IIoCModule,
        @IClock private readonly _clock: IClock,
        @Many(ILoggerSink) private readonly _sinks: ILoggerSink[]
    ) { }

    isEnabled(logLevel: LogLevel, category?: string): boolean {
        return this._sinks.some(s => s.isEnabled(logLevel, category));
    }

    forContext(category: string): ILogger {
        const normalized = category.trim();
        if (!normalized) return this;
        return new ContextLogger(this, normalized);
    }

    log(logLevel: LogLevel, err: unknown, templateMessage: string, ...params: any[]): void {
        this.logWithCategory(undefined, logLevel, err, templateMessage, params);
    }

    /** @internal */
    logWithCategory(category: string | undefined, logLevel: LogLevel, err: unknown, templateMessage: string, params: any[]): void {
        if (!this.isEnabled(logLevel, category)) return;

        const properties: Record<string | symbol, any> = {};
        let paramIdx = 0;
        const message = templateMessage.replaceAll(/\{([\w]+)\}/gi, (original, key) => {
            if (Object.prototype.hasOwnProperty.call(properties, key)) {
                return properties[key];
            }
            if (paramIdx < params.length) {
                const result = params[paramIdx++];
                properties[key] = result;
                return result;
            }
            return original;
        });

        properties[LogEvent.template] = templateMessage;

        if (paramIdx < params.length) {
            properties[LogEvent.extraValues] = params.slice(paramIdx);
        }

        const baseEvent = {
            scope: this._iocModule.path,
            time: this._clock.utcNow(),
            logLevel,
            message,
            properties,
            err
        };
        const event: LogEvent = category ? { ...baseEvent, category } : baseEvent;

        for (const sink of this._sinks) {
            if (sink.isEnabled(logLevel, category)) {
                sink.log(event);
            }
        }
    }

    trace(templateMessage: string, ...params: any[]): void {
        this.logWithCategory(undefined, LogLevel.trace, null, templateMessage, params);
    }

    debug(templateMessage: string, ...params: any[]): void {
        this.logWithCategory(undefined, LogLevel.debug, null, templateMessage, params);
    }

    info(templateMessage: string, ...params: any[]): void {
        this.logWithCategory(undefined, LogLevel.info, null, templateMessage, params);
    }

    warn(err: unknown, templateMessage: string, ...params: any[]): void {
        this.logWithCategory(undefined, LogLevel.warn, err, templateMessage, params);
    }

    error(err: unknown, templateMessage: string, ...params: any[]): void {
        this.logWithCategory(undefined, LogLevel.error, err, templateMessage, params);
    }

    critical(err: unknown, templateMessage: string, ...params: any[]): void {
        this.logWithCategory(undefined, LogLevel.critical, err, templateMessage, params);
    }
}

const DateFormat = new Intl.DateTimeFormat("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h24",
    fractionalSecondDigits: 3
});

export interface ConsoleLoggerSinkOptions {
    /** Default minimum log level when no category rule matches. */
    readonly level: LogLevel;
    /** Optional longest-prefix category overrides (e.g. `{ "aster-js/bus": LogLevel.warn }`). */
    readonly categoryLevels?: Readonly<Record<string, LogLevel>>;
    /** When false, omits the properties argument from console calls if no template parameters were captured. Defaults to true. */
    readonly includeEmptyProperties?: boolean;
    /** When false, emits trace logs via `console.debug` with a `[TRACE]` prefix instead of `console.trace`. Defaults to true. */
    readonly useConsoleTrace?: boolean;
}

function matchesCategoryPrefix(category: string, prefix: string): boolean {
    if (category === prefix) return true;
    if (!category.startsWith(prefix)) return false;
    const next = category[prefix.length];
    return next === "/" || next === ":" || next === ".";
}

@ServiceContract(ILoggerSink)
export class ConsoleLoggerSink implements ILoggerSink {
    private _level: LogLevel;
    private readonly _categoryLevels: Map<string, LogLevel>;
    private readonly _includeEmptyProperties: boolean;
    private readonly _useConsoleTrace: boolean;

    constructor(levelOrOptions: LogLevel | ConsoleLoggerSinkOptions) {
        if (typeof levelOrOptions === "number") {
            this._level = levelOrOptions;
            this._categoryLevels = new Map();
            this._includeEmptyProperties = true;
            this._useConsoleTrace = true;
        }
        else {
            this._level = levelOrOptions.level;
            this._categoryLevels = new Map(Object.entries(levelOrOptions.categoryLevels ?? {}));
            this._includeEmptyProperties = levelOrOptions.includeEmptyProperties ?? true;
            this._useConsoleTrace = levelOrOptions.useConsoleTrace ?? true;
        }
    }

    setLevel(level: LogLevel): void {
        this._level = level;
    }

    setCategoryLevel(prefix: string, level: LogLevel | undefined): void {
        if (level === undefined) {
            this._categoryLevels.delete(prefix);
        }
        else {
            this._categoryLevels.set(prefix, level);
        }
    }

    log({ scope, category, time, logLevel, message, err, properties }: LogEvent): void {
        if (this.isEnabled(logLevel, category)) {
            const formatedTime = DateFormat.format(time);
            const categoryPart = category ? ` [${category}]` : "";
            const log = `[${formatedTime}] [${scope}]${categoryPart} ${message}`;

            const args: any[] = [log];
            const hasProperties = this._includeEmptyProperties
                || Object.keys(properties).length > 0
                || properties[LogEvent.extraValues] !== undefined;
            if (hasProperties) args.push(properties);
            if (err) args.push(err);

            switch (logLevel) {
                case LogLevel.trace:
                    if (this._useConsoleTrace) {
                        console.trace(...args);
                    }
                    else {
                        console.debug(`[TRACE] ${log}`, ...args.slice(1));
                    }
                    break;
                case LogLevel.debug:
                    console.debug(...args);
                    break;
                case LogLevel.info:
                    console.info(...args);
                    break;
                case LogLevel.warn:
                    console.warn(...args);
                    break;
                case LogLevel.error:
                case LogLevel.critical:
                    console.error(...args);
                    break;
                default:
                    console.log(message);
                    break;
            }
        }
    }

    isEnabled(logLevel: LogLevel, category?: string): boolean {
        return logLevel >= this.resolveEffectiveLevel(category);
    }

    private resolveEffectiveLevel(category?: string): LogLevel {
        if (!category || this._categoryLevels.size === 0) {
            return this._level;
        }
        let matchedLength = -1;
        let matchedLevel = this._level;
        for (const [prefix, level] of this._categoryLevels) {
            if (prefix.length > matchedLength && matchesCategoryPrefix(category, prefix)) {
                matchedLength = prefix.length;
                matchedLevel = level;
            }
        }
        return matchedLevel;
    }
}
