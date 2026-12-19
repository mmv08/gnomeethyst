import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DEFAULT_LAYOUT_CYCLE, isLayoutKey, LAYOUTS } from '../layouts/registry';
import { keybindings } from '../settings';

const schemaXml = readFileSync(
  'schemas/org.gnome.shell.extensions.gnomeethyst.gschema.xml',
  'utf8',
);
const metadata = JSON.parse(readFileSync('metadata.json', 'utf8')) as {
  uuid: string;
  'settings-schema': string;
  'shell-version': string[];
};

const NON_KEYBINDING_KEYS = new Set([
  'tiling-enabled',
  'current-layout',
  'layout-cycle',
  'main-pane-ratio',
  'main-pane-count',
  'inner-gap',
  'outer-gap',
]);

test('metadata.json matches the GSettings schema id and declares valid Shell metadata', () => {
  const schemaIdMatch = schemaXml.match(/<schema\s+id="([^"]+)"/);
  assert.ok(schemaIdMatch?.[1]);
  assert.equal(metadata['settings-schema'], schemaIdMatch[1]);
  assert.ok(metadata.uuid.includes('@'));
  assert.ok(metadata['shell-version'].length > 0);
});

test('GSettings schema keys stay in exact 1:1 parity with code keybindings and settings', () => {
  const schemaKeys = [...schemaXml.matchAll(/<key\s+name="([^"]+)"/g)].map((m) => m[1]);
  const uniqueKeys = new Set(schemaKeys);
  assert.equal(uniqueKeys.size, schemaKeys.length, 'schema contains duplicate keys');

  const expectedKeys = new Set<string>([...NON_KEYBINDING_KEYS, ...keybindings]);
  assert.deepEqual(uniqueKeys, expectedKeys);
});

test('GSettings default layout and layout-cycle match registered layouts', () => {
  const currentDefault = schemaXml.match(
    /<key\s+name="current-layout"[\s\S]*?<default>'([^']+)'<\/default>/,
  )?.[1];
  assert.ok(currentDefault);
  assert.equal(isLayoutKey(currentDefault), true);

  const cycleBlock = schemaXml.match(
    /<key\s+name="layout-cycle"[\s\S]*?<default>\[([^\]]+)\]<\/default>/,
  )?.[1];
  assert.ok(cycleBlock);
  const schemaCycle = [...cycleBlock.matchAll(/'([^']+)'/g)].map((m) => m[1]);

  assert.deepEqual(schemaCycle, [...DEFAULT_LAYOUT_CYCLE]);
  for (const key of schemaCycle) {
    assert.ok(key && LAYOUTS.has(key as never), `unknown layout key in schema: ${key}`);
  }
});
