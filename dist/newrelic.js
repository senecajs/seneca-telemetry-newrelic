"use strict";
/* Copyright © 2021 Seneca Project Contributors, MIT License. */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const newrelic_1 = __importDefault(require("newrelic"));
const tracing_collector_1 = require("./tracing-collector");
const metrics_collector_1 = require("./metrics-collector");
const events_collector_1 = require("./events-collector");
// Ends the open segment of a message. The key is the meta object of the
// message, as each call of an action has its own segment.
const endSegmentMap = new WeakMap();
function addSegment(spec) {
    const { actdef } = spec.ctx;
    // An action is wrapped once, by its first message.
    if (!(actdef === null || actdef === void 0 ? void 0 : actdef.func) || actdef.func.$$newrelic_wrapped$$) {
        return;
    }
    const pattern = actdef.pattern;
    const origfunc = actdef.func;
    actdef.func = function (msg, reply, meta) {
        const instance = this;
        return newrelic_1.default.startSegment(pattern + '~' + origfunc.name, true, function handler(endSegmentHandler) {
            endSegmentMap.set(meta, endSegmentHandler);
            return origfunc.call(instance, msg, reply, meta);
        }, function endSegmentHandler() { });
    };
    actdef.func.$$newrelic_wrapped$$ = true;
    Object.defineProperty(actdef.func, 'name', { value: 'newrelic_' + origfunc.name });
}
function endSegment(spec) {
    const { meta } = spec.data;
    const endSegmentHandler = endSegmentMap.get(meta);
    if (endSegmentHandler) {
        endSegmentMap.delete(meta);
        endSegmentHandler();
    }
}
function preload(opts) {
    var _a, _b;
    const seneca = this;
    const { options } = opts;
    const isPluginEnabled = options && options.enabled;
    if (!isPluginEnabled) {
        return;
    }
    const segmentIsEnabled = options.segment && options.segment.enabled;
    const tracingIsEnabled = options.tracing && options.tracing.enabled;
    const metricsIsEnabled = options.metrics && options.metrics.enabled;
    const eventsIsEnabled = options.events && options.events.enabled;
    let tracingCollector = null;
    if (tracingIsEnabled && options.tracing) {
        const { accountApiKey, serviceName } = options.tracing;
        tracingCollector = new tracing_collector_1.TracingCollector(seneca, accountApiKey, serviceName);
    }
    seneca.order.inward.add((spec) => {
        if (segmentIsEnabled) {
            addSegment(spec);
        }
        if (tracingCollector) {
            tracingCollector.dispatch(spec, 'inward');
        }
    });
    seneca.order.outward.add((spec) => {
        if (segmentIsEnabled) {
            endSegment(spec);
        }
        if (tracingCollector) {
            tracingCollector.dispatch(spec, 'outward');
        }
    });
    if (metricsIsEnabled) {
        if (!((_a = options.metrics) === null || _a === void 0 ? void 0 : _a.accountApiKey)) {
            throw new Error("Please provide accountApiKey parameter to Metrics API");
        }
        this.metrics_api_key = options.metrics.accountApiKey;
    }
    if (eventsIsEnabled) {
        if (!((_b = options.events) === null || _b === void 0 ? void 0 : _b.accountApiKey)) {
            throw new Error("Please provide accountApiKey parameter to Events API");
        }
        this.events_api_key = options.events.accountApiKey;
    }
}
function newrelic(options) {
    const isPluginEnabled = options && options.enabled;
    if (!isPluginEnabled) {
        return;
    }
    const seneca = this;
    const { Skip } = seneca.valid;
    seneca.message('plugin:newrelic,get:info', get_info);
    if (seneca.metrics_api_key) {
        const { metric_count_handler, metric_summary_handler, metric_gauge_handler } = (0, metrics_collector_1.MetricsCollector)(seneca.metrics_api_key);
        seneca
            .message({
            plugin: 'newrelic',
            api: 'metric',
            type: 'count',
            value: Number,
            name: String,
            attributes: Skip({}),
        }, metric_count_handler)
            .message({
            plugin: 'newrelic',
            api: 'metric',
            type: 'gauge',
            value: Number,
            name: String,
            attributes: Skip({}),
        }, metric_gauge_handler)
            .message({
            plugin: 'newrelic',
            api: 'metric',
            type: 'summary',
            value: {
                count: Skip(Number),
                sum: Skip(Number),
                min: Skip(Number),
                max: Skip(Number),
            },
            name: String,
            attributes: Skip({})
        }, metric_summary_handler);
    }
    if (seneca.events_api_key) {
        const { event_handler } = (0, events_collector_1.EventsCollector)(seneca.events_api_key);
        seneca
            .message({
            plugin: 'newrelic',
            api: 'event',
            eventType: String,
            attributes: {},
        }, event_handler);
    }
    async function get_info(_msg) {
        return {
            ok: true,
            name: 'newrelic',
            details: {
                sdk: 'newrelic'
            }
        };
    }
    return {
        exports: {
            native: () => ({})
        }
    };
}
// Default options.
const defaults = {
    enabled: false,
    tracing: {
        enabled: false,
        accountApiKey: '',
        serviceName: '',
    },
    events: {
        enabled: false,
        accountApiKey: '',
    },
    metrics: {
        accountApiKey: '',
        enabled: false,
    },
    segment: {
        enabled: false,
    },
    // TODO: Enable debug logging
    debug: false
};
Object.assign(newrelic, { defaults, preload });
exports.default = newrelic;
if ('undefined' !== typeof (module)) {
    module.exports = newrelic;
}
//# sourceMappingURL=newrelic.js.map