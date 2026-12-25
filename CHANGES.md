# Changes

## 0.2.0 2026-12-25

First entry of this change log. Earlier versions are on npm and in the git
history. 0.1.1 was never published.

* Seneca 4: the peer dependency is `seneca` `^4.0.0` (was `>=3`). Seneca 3
  users stay on `@seneca/telemetry-newrelic@0.1`.
* Node.js 24 or later (`engines.node` `>=24`; there was no `engines` field).
* The `seneca-promisify` peer dependency is removed. Seneca 4 has promises
  built in; do not call `use('promisify')` (D4).
* The New Relic agent is the peer dependency `newrelic` `>=14.0.0`. Before, the
  plugin brought its own `newrelic` 8.10.0, which could be a second agent next
  to the one of the application. The plugin is tested with 14.16.0.
* `@newrelic/telemetry-sdk` stays at 0.6.0, its last version, and is no longer
  also a peer dependency. New Relic has deprecated it. Metrics, events and
  tracing still use it, because the agent has no replacement for them.
* The message rules come from the `valid` that Seneca provides, instead of
  Gubu, which is removed (B1). The rules themselves are the same, but later
  Seneca 3 versions did not apply three of them, because the plugin had an
  older Gubu. Such a message now fails with `act_invalid_msg`:
  * `attributes` of a metric or an event must be an object, if given. `null`
    is not an object: leave the property out instead.
  * `value` of a summary metric must be an object, if given. It has only the
    properties `count`, `sum`, `min` and `max`, which must be numbers.
* A missing `metrics.accountApiKey` or `events.accountApiKey` is still fatal
  when that part is enabled. The error now has the code
  `plugin_preload_failed`.
* Segments also work for the direct calls of Seneca 4 (`seneca.direct`).
* Fixed: only the first call of an action ended its segment. The segments of
  all later calls stayed open.
* Fixed: a `min` or `max` of 0 in a summary metric was sent as `null`.
* Fixed: a span that could not be sent stayed in memory for ever.
* README: Seneca 4 install line, the package name, `enabled: true` in the
  example (the plugin does nothing without it), `eventType` in the event
  example (it is required), and a description of segments.
* Tests: the plugin is now tested. The only test was empty. The New Relic APIs
  are stubbed, and the agent package is switched off or its `startSegment` is
  replaced. Nothing was sent to New Relic from Seneca 4.
* Tests run on the Node.js test runner (`node:test`) with
  `node:assert/strict` instead of jest 27. They are in TypeScript: `npm test`
  compiles them with `src/` into `dist-test/` (`tsc -p test`, ignored by git)
  and runs them. It prints a coverage report of `src/`, with no threshold.
  `test-nocov` runs the tests without it. The repository has an `.nvmrc` that
  selects Node.js 24.
* devDependencies: `seneca` `^4.0.0`, `@seneca/doc` `^9.0.0`, `newrelic`
  `^14.16.0`, `@types/newrelic` `^9.14.8`, `@types/node` `^24` and
  `typescript` `^5.9.3`. jest, `@types/jest`, esbuild, esbuild-jest,
  `jest.config.js`, the `test-watch` script and the unused `@seneca/provider`,
  `express`, `seneca-entity`, `seneca-msg-test` and `seneca-promisify` are
  removed.
* `repository.url` uses `git+https`, `publishConfig` sets public access, and
  the package includes `CHANGES.md`.
