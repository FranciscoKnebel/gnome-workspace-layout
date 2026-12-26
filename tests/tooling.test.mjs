import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import vitestConfig from '../vitest.config.mjs';

const root = new URL('../', import.meta.url);

function read(relativePath) {
  return readFileSync(new URL(relativePath, root), 'utf8');
}

function readJson(relativePath) {
  return JSON.parse(read(relativePath));
}

const pkg = readJson('package.json');
const ciScripts = [
  'check:ci-static',
  'test',
  'test:coverage',
  'package:release',
];

describe('tooling configuration', () => {
  it('declares every script used by the check pipeline', () => {
    const required = [
      'build',
      'check',
      'check:all',
      'check:ci-static',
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

  it('keeps the CI static check commands in one npm script', () => {
    const referenced = [
      ...pkg.scripts['check:ci-static'].matchAll(/npm run ([\w:-]+)/g),
    ].map((match) => match[1]);

    assert.deepEqual(referenced, [
      'typecheck',
      'lint:ci',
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
    const coverage = vitestConfig.test.coverage;

    assert.deepEqual(coverage.include, [
      'src/shared/**/*.ts',
      'src/cli/**/*.ts',
    ]);
    assert.deepEqual(coverage.thresholds, {
      statements: 75,
      branches: 75,
      functions: 80,
      lines: 75,
    });
  });

  it('requires a supported Node version', () => {
    assert.equal(pkg.engines.node, '^22.13.0 || >=24.0.0');
    assert.deepEqual(
      readJson('package-lock.json').packages[''].engines,
      pkg.engines,
    );
    assert.equal(read('.nvmrc').trim(), '26');
  });

  it('wires the layered checks into CI', () => {
    const ci = read('.github/workflows/ci.yml');

    for (const script of ciScripts) {
      assert.ok(pkg.scripts[script], `missing CI npm script: ${script}`);
      assert.ok(ci.includes(`npm run ${script}`), `CI is missing: ${script}`);
    }
  });
});
