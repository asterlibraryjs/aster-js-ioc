import { assert } from "chai";
import { spy, assert as sassert, SinonSpy, match } from "sinon";
import { asserts } from "@aster-js/core";
import {
    IoCKernel, resolveServiceId, ILogger, ILoggerSink, Logger, LogLevel,
    IClock, IConfiguration, LogEvent, ConsoleLoggerSink, ServiceIdentifier, ServiceContract
} from "../src";

class CustomClock implements IClock {
    now(): Date {
        return new Date(2023, 0, 1, 12, 0, 0, 0);
    }
    utcNow(): Date {
        return new Date(2023, 0, 1, 12, 0, 0, 0);
    }
}

type CustomConfig = { name: string }

class ConfigConsumer {
    private _name: string;

    constructor(@IConfiguration configuration: IConfiguration<CustomConfig>) {
        configuration.onDidUpdated(this.onDidConfigUpdated, this);
        this._name = configuration.values.name;
    }

    getName(): string {
        return this._name;
    }

    private onDidConfigUpdated(key: keyof CustomConfig, value: unknown): void {
        if (key === "name") {
            asserts.ofType(value, "string");
            this._name = value;
        }
    }
}

describe("Core Services", () => {

    let warnSpy: SinonSpy;

    beforeEach(() => { warnSpy = spy(console, "warn"); });

    afterEach(() => { warnSpy.restore(); });

    it("Should Log a warning in the console", async () => {
        const { services } = IoCKernel.create()
            .configure(services => {
                services
                    .addSingleton(IClock, CustomClock)
                    .addConsoleLogger(LogLevel.trace);
            })
            .build();

        const result = services.get(ILogger, true);
        result.warn(null, "Hello {Name}!!", "Les Petits", false);

        sassert.calledOnce(warnSpy);
        const expectedProperties = { "Name": "Les Petits", [LogEvent.extraValues]: [false], [LogEvent.template]: "Hello {Name}!!" };
        sassert.calledWith(warnSpy, "[12:00:00.000] [root] Hello Les Petits!!", match(expectedProperties));
    });

    it("Should not log a info in the console", async () => {
        const { services } = IoCKernel.create()
            .configure(services => {
                services
                    .addConsoleLogger(LogLevel.warn);
            })
            .build();

        const result = services.get(ILogger, true);
        result.log(LogLevel.info, null, "Hello !!");

        sassert.notCalled(warnSpy);
    });

    it("Should use configuration", async () => {
        const { services } = IoCKernel.create()
            .configure(services => {
                services
                    .addConfiguration<CustomConfig>({ name: "bob" })
                    .addScoped(ConfigConsumer);
            })
            .build();

        const serviceId = resolveServiceId(ConfigConsumer);
        const consumer = services.get(serviceId, true);
        const result = consumer.getName();

        assert.equal(result, "bob");
    });

    it("Should use configuration and update it", async () => {
        const { services } = IoCKernel.create()
            .configure(services => {
                services
                    .addConfiguration<CustomConfig>({ name: "bob" })
                    .addScoped(ConfigConsumer);
            })
            .build();


        const serviceId = resolveServiceId(ConfigConsumer);
        const consumer = services.get(serviceId, true);
        const firstResult = consumer.getName();

        assert.equal(firstResult, "bob");

        const config = services.get(IConfiguration, true) as IConfiguration<CustomConfig>;
        config.update({ name: "Jose" });
        const secondResult = consumer.getName();

        assert.equal(secondResult, "Jose");
        assert.equal(config.values.name, "Jose");
    });

    it("Should deep-merge nested configuration values on update without mutating patch", () => {
        type NestedConfig = { readonly name: string; readonly server: { readonly host: string; readonly port: number } };

        const { services } = IoCKernel.create()
            .configure(services => {
                services.addConfiguration<NestedConfig>({ name: "app", server: { host: "localhost", port: 3000 } });
            })
            .build();

        const config = services.get(IConfiguration, true) as IConfiguration<NestedConfig>;
        const updates: Array<[keyof NestedConfig, unknown]> = [];
        config.onDidUpdated((key, val) => { updates.push([key, val]); });

        const patch = { server: { port: 8080 } } as any;
        config.update(patch);

        assert.deepEqual(config.values, { name: "app", server: { host: "localhost", port: 8080 } });
        assert.deepEqual(updates, [["server", { host: "localhost", port: 8080 }]]);
        assert.deepEqual(patch, { server: { port: 8080 } }, "patch object must not be mutated");
    });

    it("Should expose LogLevel as a runtime enum (safe under isolatedModules)", () => {
        assert.isObject(LogLevel);
        assert.equal(LogLevel.trace, 0);
        assert.equal(LogLevel.critical, 5);
    });

    it("Should inject categorized logger via @Logger(string) and @Logger(ServiceIdentifier)", () => {
        const ITestSvc = ServiceIdentifier<TestSvc>({ namespace: "luna/test", name: "ITestSvc" });
        const events: LogEvent[] = [];
        const memorySink: ILoggerSink = {
            log: e => events.push(e),
            isEnabled: () => true
        };

        @ServiceContract(ITestSvc)
        class TestSvc {
            constructor(@Logger(ITestSvc) readonly logger: ILogger) { }
        }

        class AdHocConsumer {
            constructor(@Logger("luna/test/AdHoc") readonly logger: ILogger) { }
        }

        const { services } = IoCKernel.create()
            .configure(s => {
                s.addSingleton(IClock, CustomClock)
                    .addConsoleLogger(LogLevel.trace)
                    .addInstance(ILoggerSink, memorySink)
                    .addScoped(TestSvc);
            })
            .build();

        const svc = services.get(ITestSvc, true);
        svc.logger.warn(null, "Hello {Name}", "World");

        const adHoc = services.createInstance(AdHocConsumer);
        adHoc.logger.forContext!("sess-1").warn(null, "Nested {Id}", 42);

        assert.equal(svc.logger.category, "luna/test/ITestSvc");
        assert.equal(adHoc.logger.category, "luna/test/AdHoc");
        assert.equal(events.length, 2);
        assert.equal(events[0].category, "luna/test/ITestSvc");
        assert.equal(events[1].category, "luna/test/AdHoc:sess-1");

        sassert.calledWith(warnSpy, "[12:00:00.000] [root] [luna/test/ITestSvc] Hello World", match({ Name: "World" }));
        sassert.calledWith(warnSpy, "[12:00:00.000] [root] [luna/test/AdHoc:sess-1] Nested 42", match({ Id: 42 }));
    });

    it("Should support optional @Logger and gracefully fall back for plain ILogger mocks", () => {
        class OptionalConsumer {
            constructor(@Logger("opt/cat", true) readonly logger?: ILogger) { }
        }

        const emptyKernel = IoCKernel.create().build();
        const withoutLogger = emptyKernel.services.createInstance(OptionalConsumer);
        assert.isUndefined(withoutLogger.logger);

        const mockCalls: string[] = [];
        const plainMock: ILogger = {
            log: (_l, _e, msg) => mockCalls.push(msg),
            trace: msg => mockCalls.push(msg),
            debug: msg => mockCalls.push(msg),
            info: msg => mockCalls.push(msg),
            warn: (_e, msg) => mockCalls.push(msg),
            error: (_e, msg) => mockCalls.push(msg),
            critical: (_e, msg) => mockCalls.push(msg)
        };

        const mockKernel = IoCKernel.create()
            .configure(s => s.addInstance(ILogger, plainMock))
            .build();
        const withMock = mockKernel.services.createInstance(OptionalConsumer);
        assert.isDefined(withMock.logger);
        assert.isUndefined(withMock.logger!.category);
        withMock.logger!.info("mock works");
        assert.deepEqual(mockCalls, ["mock works"]);
    });

    it("Should short-circuit disabled log levels and handle prototype property names safely", () => {
        const events: LogEvent[] = [];
        const warnOnlySink: ILoggerSink = {
            log: e => events.push(e),
            isEnabled: level => level >= LogLevel.warn
        };

        const { services } = IoCKernel.create()
            .configure(s => {
                s.addSingleton(IClock, CustomClock)
                    .addConsoleLogger(LogLevel.warn)
                    .addInstance(ILoggerSink, warnOnlySink);
            })
            .build();

        const logger = services.get(ILogger, true);
        assert.isFalse(logger.isEnabled!(LogLevel.info));
        assert.isTrue(logger.isEnabled!(LogLevel.warn));

        logger.info("Ignored {Value}", "nope");
        assert.equal(events.length, 0);

        logger.warn(null, "Proto {hasOwnProperty} and {hasOwnProperty}", "safe");
        assert.equal(events.length, 1);
        assert.equal(events[0].message, "Proto safe and safe");
    });

    it("Should apply longest-prefix categoryLevels, runtime level changes, and clean console options", () => {
        const debugSpy = spy(console, "debug");
        const traceSpy = spy(console, "trace");
        const infoSpy = spy(console, "info");
        try {
            const { services } = IoCKernel.create()
                .configure(s => {
                    s.addSingleton(IClock, CustomClock)
                        .addConsoleLogger({
                            level: LogLevel.warn,
                            categoryLevels: {
                                "luna": LogLevel.info,
                                "luna/terminal": LogLevel.trace
                            },
                            includeEmptyProperties: false,
                            useConsoleTrace: false
                        });
                })
                .build();

            const rootLogger = services.get(ILogger, true);
            const other = rootLogger.forContext!("other/svc");
            const luna = rootLogger.forContext!("luna/shell");
            const terminal = rootLogger.forContext!("luna/terminal/Session");

            other.info("should be filtered");
            sassert.notCalled(infoSpy);

            luna.info("luna info without params");
            sassert.calledOnce(infoSpy);
            sassert.calledWithExactly(infoSpy, "[12:00:00.000] [root] [luna/shell] luna info without params");

            terminal.trace("terminal trace without stack");
            sassert.notCalled(traceSpy);
            sassert.calledOnce(debugSpy);
            sassert.calledWithExactly(debugSpy, "[TRACE] [12:00:00.000] [root] [luna/terminal/Session] terminal trace without stack");

            const sinks = [...services.getAll(ILoggerSink)];
            const consoleSink = sinks.find(s => s instanceof ConsoleLoggerSink) as ConsoleLoggerSink;
            consoleSink.setCategoryLevel("other", LogLevel.info);
            other.info("now enabled");
            sassert.calledTwice(infoSpy);
        }
        finally {
            debugSpy.restore();
            traceSpy.restore();
            infoSpy.restore();
        }
    });

    it("Should reject empty category names passed to @Logger", () => {
        assert.throws(() => Logger("   "), /non-empty/);
    });

});
