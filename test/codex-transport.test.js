const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveCodexInvocation } = require('../lib/runtime/codex-transport');

test('Codex invocation runs a Node launcher through the current Node runtime', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-codex-launcher-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const launcher = path.join(root, 'codex');
  fs.writeFileSync(launcher, '#!/usr/bin/env node\nprocess.exit(0);\n', { mode: 0o755 });

  const invocation = resolveCodexInvocation({ CODEX_BIN: launcher });
  assert.equal(invocation.command, process.execPath);
  assert.deepEqual(invocation.argsPrefix, [launcher]);
  assert.equal(invocation.runtimeType, 'local-codex-node');
});

test('Codex invocation runs a native ELF binary directly', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-codex-native-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const executable = path.join(root, 'codex');
  fs.writeFileSync(executable, Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01]), { mode: 0o755 });

  const invocation = resolveCodexInvocation({ CODEX_BIN: executable });
  assert.equal(invocation.command, executable);
  assert.deepEqual(invocation.argsPrefix, []);
  assert.equal(invocation.runtimeType, 'local-codex-native');
});
