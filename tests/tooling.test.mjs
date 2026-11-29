import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const root = new URL('../', import.meta.url);

function read(relativePath) {
  return readFileSync(new URL(relativePath, root), 'utf8');
}

function readJson(relativePath) {
  return JSON.parse(read(relativePath));
}

const pkg = readJson('package.json');

describe('tooling configuration', () => {
  it('declares every script used by the check pipeline', () => {
    const required = [
      'build',
      'check',
      'check:all',
      'check:fast',
      'check:static',
      'format',
      'format:check',
      'lint',
      'lint:ci',
      'lint:fix',
      'package:release',
      'test',
      'test:coverage',
      'test:tooling',
      'typecheck',
    ];

    for (const script of required) {
      assert.ok(pkg.scripts[script], `missing npm script: ${script}`);
    }
  });

  it('parses every npm script reference used by check:static', () => {
    const referenced = [
      ...pkg.scripts['check:static'].matchAll(/npm run ([\w:-]+)/g),
    ].map((match) => match[1]);

    assert.deepEqual(referenced, [
      'typecheck',
      'lint',
      'format:check',
      'test:tooling',
    ]);

    for (const script of referenced) {
      assert.ok(pkg.scripts[script], `missing npm script: ${script}`);
    }
  });

  it('uses oxlint and oxfmt instead of eslint and prettier', () => {
    assert.ok(pkg.devDependencies.oxlint);
    assert.ok(pkg.devDependencies.oxfmt);
    assert.ok(pkg.devDependencies['@vitest/coverage-v8']);
    assert.equal(pkg.devDependencies.eslint, undefined);
    assert.equal(pkg.devDependencies.prettier, undefined);
  });

  it('keeps the shared lint and format configs valid JSON', () => {
    const lint = readJson('.oxlintrc.json');
    const format = readJson('.oxfmtrc.json');

    assert.ok(lint.ignorePatterns.includes('dist/'));
    assert.ok(format.ignorePatterns.includes('coverage/'));
  });

  it('builds and releases prefs.js', () => {
    assert.match(pkg.scripts['build:prefs'], /outfile=dist\/prefs\.js/);
    assert.match(read('scripts/package-release.sh'), /dist\/prefs\.js/);
  });

  it('enforces coverage thresholds for testable layers', () => {
    const config = read('vitest.config.ts');

    assert.match(
      config,
      /include: \['src\/shared\/\*\*\/\*\.ts', 'src\/cli\/\*\*\/\*\.ts'\]/,
    );
    assert.match(config, /statements: 75/);
    assert.match(config, /branches: 75/);
    assert.match(config, /functions: 80/);
    assert.match(config, /lines: 75/);
  });

  it('requires a supported Node version', () => {
    assert.match(pkg.engines.node, />=22/);
    assert.equal(read('.nvmrc').trim(), '26');
  });

  it('wires the layered checks into CI', () => {
    const ci = read('.github/workflows/ci.yml');

    for (const command of [
      'npm run typecheck',
      'npm run lint:ci',
      'npm run format:check',
      'npm run test:tooling',
      'npm run test',
      'npm run test:coverage',
      'npm run package:release',
    ]) {
      assert.ok(ci.includes(command), `CI is missing: ${command}`);
    }
  });
});
