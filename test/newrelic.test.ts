/* Copyright © 2026 Seneca Project Contributors, MIT License. */

import { describe, test, before, beforeEach, after, mock } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { gunzipSync } from 'node:zlib'

const Https = require('https')
const Seneca = require('seneca')

// The real agent package, switched off, so that it starts nothing and sends
// nothing. The tests that need segments replace startSegment.
process.env.NEW_RELIC_ENABLED = 'false'
const Agent = require('newrelic')

import NewRelicPlugin from '../src/newrelic'
import NewRelicDoc from '../src/newrelic-doc'


const KEY = 'test-api-key'

const ALL_OPTIONS = {
  enabled: true,
  tracing: { enabled: true, accountApiKey: KEY, serviceName: 'test-service' },
  segment: { enabled: true },
  metrics: { enabled: true, accountApiKey: KEY },
  events: { enabled: true, accountApiKey: KEY },
}

const METRIC = 'plugin:newrelic,api:metric,name:custom.a,type:'
const EVENT = 'plugin:newrelic,api:event'


type Call = {
  host: string
  path: string
  key: string
  body: any
}

// Stands in for the New Relic ingest APIs: no request leaves the process.
const ingest: { calls: Call[], fail: null | Error } = { calls: [], fail: null }


describe('telemetry-newrelic', () => {

  before(() => {
    mock.method(Https, 'request', (options: any) => {
      const req: any = new EventEmitter()
      let body: Buffer
      req.write = (data: Buffer) => body = data
      req.end = () => setImmediate(() => {
        ingest.calls.push({
          host: options.host,
          path: options.path,
          key: options.headers['Api-Key'],
          body: JSON.parse(gunzipSync(body).toString()),
        })

        if (ingest.fail) {
          return req.emit('error', ingest.fail)
        }

        const res: any = new EventEmitter()
        res.setEncoding = () => { }
        res.statusCode = 202
        req.emit('response', res)
        res.emit('data', '{"requestId":"r0"}')
        res.emit('end')
      })
      return req
    })
  })

  beforeEach(() => {
    ingest.calls = []
    ingest.fail = null
  })

  after(() => {
    mock.restoreAll()
  })


  test('load', async () => {
    assert.equal(typeof NewRelicPlugin, 'function')
    assert.notEqual(NewRelicDoc, undefined)

    const seneca = await makeSeneca(ALL_OPTIONS)

    assert.deepEqual(await seneca.post('plugin:newrelic,get:info'), {
      ok: true,
      name: 'newrelic',
      details: { sdk: 'newrelic' }
    })
    assert.deepEqual(seneca.export('newrelic/native')(), {})

    await seneca.close()
  })


  test('disabled', async () => {
    const all = { ...ALL_OPTIONS, enabled: false }

    for (const options of [undefined, {}, all]) {
      const seneca = await makeSeneca(options)
      assert.deepEqual(seneca.list('plugin:newrelic'), [])
      seneca.add('a:1', (_msg: any, reply: any) => reply({ x: 1 }))
      assert.partialDeepStrictEqual(await seneca.post('a:1'), { x: 1 })
      await seneca.close()
      assert.deepEqual(sentSpans(/a:1/), [])
    }

    // Each part of the plugin is off by default.
    const seneca = await makeSeneca({ enabled: true })
    assert.deepEqual(
      seneca.list('plugin:newrelic').map((p: any) => p.api || p.get), ['info'])
    seneca.add('a:1', (_msg: any, reply: any) => reply({ x: 1 }))
    await seneca.post('a:1')
    await seneca.close()
    assert.deepEqual(sentSpans(/a:1/), [])
  })


  test('option-rules', async () => {
    const bad = [
      { enabled: 'yes' },
      { enabled: true, foo: 1 },
      { enabled: true, events: null },
      { enabled: true, events: false },
      { enabled: true, metrics: { enabled: true, accountApiKey: 1 } },
      { enabled: true, metrics: { enabled: true, accountApiKey: KEY, foo: 1 } },
      { enabled: true, tracing: { enabled: true, serviceName: 1 } },
      { enabled: true, segment: { enabled: 1 } },
    ]

    for (const options of bad) {
      const err = await loadError(options)
      assert.equal(err.code, 'invalid_plugin_option', JSON.stringify(options))
    }
  })


  test('api-key-required', async () => {
    let err = await loadError({ enabled: true, metrics: { enabled: true } })
    assert.equal(err.code, 'plugin_preload_failed')
    assert.match(err.message, /provide accountApiKey parameter to Metrics API/)

    err = await loadError({ enabled: true, events: { enabled: true } })
    assert.equal(err.code, 'plugin_preload_failed')
    assert.match(err.message, /provide accountApiKey parameter to Events API/)
  })


  test('metric', async () => {
    const seneca = await makeSeneca(
      { enabled: true, metrics: { enabled: true, accountApiKey: KEY } })

    const res = await seneca.post(METRIC + 'count,value:10')
    assertFields(res, {
      err: null,
      statusCode: 202,
      body: '{"requestId":"r0"}',
    })

    assert.equal(ingest.calls.length, 1)
    assert.partialDeepStrictEqual(ingest.calls[0], {
      host: 'metric-api.newrelic.com',
      path: '/metric/v1',
      key: KEY,
    })
    assert.equal(ingest.calls[0].body[0].common['interval.ms'], 1000)
    assert.deepEqual(sentMetrics(), [
      { name: 'custom.a', type: 'count', value: 10 }
    ])

    // The examples of the README.
    ingest.calls = []
    await seneca.post("plugin:newrelic,api:metric,type:gauge,value:2," +
      "name:custom.seneca.counter,attributes:{'user.name': 'Vitor', age: 26}")
    const gauge = sentMetrics()[0]
    assert.equal(typeof gauge.timestamp, 'number')
    delete gauge.timestamp
    assert.deepEqual(gauge, {
      name: 'custom.seneca.counter',
      type: 'gauge',
      value: 2,
      attributes: { 'user.name': 'Vitor', age: 26 },
    })

    ingest.calls = []
    await seneca.post('plugin:newrelic,api:metric,type:summary,' +
      'name:sumOfSomething,value:{sum: 1}')
    await seneca.post(METRIC + 'summary',
      { value: { count: 2, sum: 5, min: 1, max: 4 } })
    await seneca.post(METRIC + 'summary',
      { value: { count: 2, sum: 0, min: 0, max: 0 } })
    await seneca.post(METRIC + 'summary')
    assert.deepEqual(sentMetrics().map((m: any) => m.value), [
      // JSON has no infinity: null is a limit that is not known.
      { count: 0, sum: 1, min: null, max: null },
      { count: 2, sum: 5, min: 1, max: 4 },
      { count: 2, sum: 0, min: 0, max: 0 },
      { count: 0, sum: 0, min: null, max: null },
    ])

    // Other message properties are allowed.
    await seneca.post(METRIC + 'count,value:1,foo:2')

    await seneca.close()
  })


  test('event', async () => {
    const seneca = await makeSeneca(
      { enabled: true, events: { enabled: true, accountApiKey: KEY } })

    // The example of the README.
    const res = await seneca.post('plugin:newrelic,api:event,' +
      'eventType:somethingHappened,' +
      'attributes:{isOK:false,error:"System Crash - CODE 784"}')
    assertFields(res, {
      err: null,
      statusCode: 202,
      body: '{"requestId":"r0"}',
    })

    assert.equal(ingest.calls.length, 1)
    assert.partialDeepStrictEqual(ingest.calls[0], {
      host: 'insights-collector.newrelic.com',
      path: '/v1/accounts/events',
      key: KEY,
      body: [{
        eventType: 'somethingHappened',
        isOK: false,
        error: 'System Crash - CODE 784',
      }]
    })
    assert.equal(typeof ingest.calls[0].body[0].timestamp, 'number')

    ingest.calls = []
    await seneca.post(EVENT, { eventType: 'E', timestamp: 5 })
    assert.deepEqual(ingest.calls[0].body, [{ eventType: 'E', timestamp: 5 }])

    await seneca.close()
  })


  test('message-rules', async () => {
    const seneca = await makeSeneca(ALL_OPTIONS)

    const count = { api: 'metric', type: 'count', name: 'a', value: 1 }
    const gauge = { ...count, type: 'gauge' }
    const summary = { ...count, type: 'summary', value: { sum: 1 } }
    const event = { api: 'event', eventType: 'E' }

    const bad = [
      { ...count, value: '1' },
      { ...count, value: NaN },
      { ...count, value: undefined },
      { ...count, name: 1 },
      { ...count, name: '' },
      { ...count, name: undefined },
      { ...count, attributes: null },
      { ...count, attributes: 1 },
      { ...count, attributes: [] },
      { ...gauge, value: '1' },
      { ...gauge, value: undefined },
      { ...gauge, name: 1 },
      { ...gauge, attributes: 's' },
      { ...summary, value: 1 },
      { ...summary, value: null },
      { ...summary, value: [1] },
      { ...summary, value: { sum: '1' } },
      { ...summary, value: { sum: 1, foo: 1 } },
      { ...summary, name: 1 },
      { ...summary, attributes: 1 },
      { ...event, eventType: undefined },
      { ...event, eventType: 1 },
      { ...event, eventType: '' },
      { ...event, attributes: null },
      { ...event, attributes: 's' },
    ]

    for (const msg of bad) {
      await assert.rejects(seneca.post('plugin:newrelic', msg),
        { code: 'act_invalid_msg' }, JSON.stringify(msg))
    }

    // With the wrong property put right, each message passes.
    for (const msg of [count, gauge, summary, event]) {
      for (const attributes of [undefined, {}, { x: 1 }]) {
        const res = await seneca.post('plugin:newrelic', { ...msg, attributes })
        assert.equal(res.statusCode, 202)
      }
    }
    assert.equal(callsTo('metric-api.newrelic.com').length, 9)
    assert.equal(callsTo('insights-collector.newrelic.com').length, 3)

    await assert.rejects(seneca.post(METRIC + 'foo,value:1'),
      { code: 'act_not_found' })

    await seneca.close()
  })


  test('ingest-down', async () => {
    const seneca = await makeSeneca({
      enabled: true,
      metrics: { enabled: true, accountApiKey: KEY },
      events: { enabled: true, accountApiKey: KEY },
    })

    ingest.fail = new Error('test-down')

    // The failure is in the err property of the result.
    for (const msg of [METRIC + 'count,value:1', EVENT + ',eventType:E']) {
      const res = await seneca.post(msg)
      assert.equal(res.err.message, 'test-down')
      assertFields(res, { statusCode: null, body: null })
    }

    await seneca.close()
  })


  test('tracing', async () => {
    const seneca = await makeSeneca({
      enabled: true,
      tracing: { enabled: true, accountApiKey: KEY, serviceName: 'test-service' }
    })

    let meta: any
    seneca
      .use(function foo(this: any) {
        this
          .message('a:1', async function a1(this: any, msg: any) {
            return this.post('b:1', { x: msg.x })
          })
          .add('b:1', function b1(msg: any, reply: any, actmeta: any) {
            meta = actmeta
            reply({ x: msg.x })
          })
          .add('c:1', function c1(_msg: any, reply: any) {
            reply(new Error('test-c1'))
          })
      })
    await seneca.ready()

    const start = Date.now()
    assert.partialDeepStrictEqual(await seneca.post('a:1,x:2'), { x: 2 })
    await assert.rejects(seneca.post('c:1'), /test-c1/)

    await waitFor(() => 3 <= sentSpans(/^foo ~ [abc]:1/).length)
    const spans = sentSpans(/^foo ~ [abc]:1/)

    // One span for each action, when it is done.
    assert.deepEqual(spans.map((s: any) => s.attributes.name).sort(),
      ['foo ~ a:1', 'foo ~ b:1', 'foo ~ c:1'])

    const b1 = spans.find((s: any) => 'foo ~ b:1' === s.attributes.name)
    assert.equal(b1.id, meta.mi)
    assert.equal(b1['trace.id'], meta.tx)
    assert.ok(start <= b1.timestamp)
    assert.partialDeepStrictEqual(b1.attributes, {
      'parent.id': meta.tx,
      'service.name': 'test-service',
      plugin_name: 'foo',
      pattern: 'b:1',
    })
    assert.partialDeepStrictEqual(
      JSON.parse(b1.attributes.fullMessage), { b: 1, x: 2 })
    assert.ok(0 <= b1.attributes['duration.ms'])

    const call = callsTo('trace-api.newrelic.com')[0]
    assert.equal(call.path, '/trace/v1')
    assert.equal(call.key, KEY)

    await seneca.close()
  })


  test('tracing-down', async () => {
    const { TracingCollector } = require('../src/tracing-collector')

    const errors: string[] = []
    const seneca = { log: { error: (msg: string) => errors.push(msg) } }
    const collector = new TracingCollector(seneca, KEY, 'test-service')

    ingest.fail = new Error('test-down')

    for (let i = 0; i < 3; i++) {
      const spec = {
        ctx: {},
        data: { msg: { a: 1 }, meta: { id: 'm' + i + '/t', mi: 'm' + i, tx: 't' } }
      }
      collector.dispatch(spec, 'inward')
      assert.equal(collector.specList.length, 1)
      collector.dispatch(spec, 'outward')
      await waitFor(() => i + 1 === errors.length)
      await waitFor(() => 0 === collector.specList.length)
    }

    assert.deepEqual(errors, ['test-down', 'test-down', 'test-down'])
  })


  test('segment', async () => {
    const segments: { name: string, record: boolean, open: number }[] = []

    // As the agent does: run the handler, and end the segment when the
    // callback is called.
    const startSegment = mock.method(Agent, 'startSegment',
      (name: string, record: boolean, handler: any, callback: any) => {
        const segment = { name, record, open: 1 }
        segments.push(segment)
        return handler(() => {
          segment.open--
          return callback()
        })
      })

    const seneca = await makeSeneca(
      { enabled: true, segment: { enabled: true } })

    seneca
      .message('a:1', async function a1(this: any, msg: any) {
        return this.post('b:1', { x: msg.x })
      })
      .add('b:1', function b1(msg: any, reply: any) {
        // Replies later, so the segments of several messages are open.
        setTimeout(() => reply({ x: msg.x }), 11)
      })
      .add('c:1', function c1() {
        throw new Error('test-c1')
      })
      .add('d:1', function d1(msg: any) {
        return { x: msg.x }
      })
    await seneca.ready()
    segments.length = 0

    // Each call has its own segment, also when an action is called again.
    for (let x = 0; x < 3; x++) {
      assert.partialDeepStrictEqual(await seneca.post('a:1', { x }), { x })
    }
    assert.deepEqual(segments.map((s) => s.name), [
      'a:1~a1', 'b:1~b1', 'a:1~a1', 'b:1~b1', 'a:1~a1', 'b:1~b1'
    ])
    assert.ok(segments.every((s) => s.record && 0 === s.open))

    // Calls that overlap.
    segments.length = 0
    const out = await Promise.all([3, 4, 5].map((x) => seneca.post('a:1', { x })))
    assert.deepEqual(out.map((r: any) => r.x), [3, 4, 5])
    assert.equal(segments.length, 6)
    assert.ok(segments.every((s) => 0 === s.open))

    // An action that fails.
    segments.length = 0
    await assert.rejects(seneca.post('c:1'), /test-c1/)
    assert.deepEqual(segments, [{ name: 'c:1~c1', record: true, open: 0 }])

    // A direct call returns the result of the action.
    segments.length = 0
    assert.partialDeepStrictEqual(seneca.direct('d:1,x:6'), { x: 6 })
    assert.deepEqual(segments, [{ name: 'd:1~d1', record: true, open: 0 }])

    await seneca.close()
    startSegment.mock.restore()
  })


  test('segment-agent-off', async () => {
    // The agent package itself, not replaced. Its API is there when the agent
    // is off, and runs the action.
    const seneca = await makeSeneca(
      { enabled: true, segment: { enabled: true } })
    seneca.add('a:1', (msg: any, reply: any) => reply({ x: msg.x }))

    for (let x = 0; x < 3; x++) {
      assert.partialDeepStrictEqual(await seneca.post('a:1', { x }), { x })
    }

    await seneca.close()
  })

})


async function makeSeneca(options?: any) {
  const seneca = Seneca({ legacy: false }).test()
  return (undefined === options ?
    seneca.use(NewRelicPlugin) :
    seneca.use(NewRelicPlugin, options)
  ).ready()
}


// A plugin that does not load is fatal: get the error, and do not exit.
function loadError(options: any): Promise<any> {
  return new Promise((resolve, reject) => {
    const seneca = Seneca({
      legacy: false,
      log: 'silent',
      system: { exit: () => { } }
    })
    seneca.error(resolve)
    seneca.use(NewRelicPlugin, options)
    seneca.ready(() =>
      reject(new Error('plugin loaded: ' + JSON.stringify(options))))
  })
}


function callsTo(host: string) {
  return ingest.calls.filter((call) => host === call.host)
}


function sentMetrics() {
  return callsTo('metric-api.newrelic.com')
    .flatMap((call) => call.body[0].metrics)
}


// The plugin traces every action, so also those of Seneca itself.
function sentSpans(name: RegExp) {
  return callsTo('trace-api.newrelic.com')
    .flatMap((call) => call.body[0].spans)
    .filter((span) => name.test(span.attributes.name))
}


function assertFields(actual: any, expected: any) {
  for (const name in expected) {
    assert.deepEqual(actual[name], expected[name], name)
  }
}


async function waitFor(check: () => boolean) {
  const end = Date.now() + 5000
  while (!check()) {
    assert.ok(Date.now() < end, 'waited too long for: ' + check)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}
