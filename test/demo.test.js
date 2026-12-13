'use strict';
const { test } = require('node:test');
const { demo } = require('../scripts/demo');

test('loopback client saves, restarts, recalls, teaches, denies, approves, discovers, runs and removes', async () => {
  await demo();
});
