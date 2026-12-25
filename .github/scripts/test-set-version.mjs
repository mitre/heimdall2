// Tests for set-version.mjs. Each case builds a small npm workspace in a
// temporary folder, copies the script into it and runs it there, offline.
// Run: npm run version:test
// The tests start npm the way the script does: this Node.js runs the npm
// program whose path npm gives to the scripts it runs. No search of PATH.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const script = path.join(import.meta.dirname, 'set-version.mjs');
const files = ['VERSION', 'package.json', 'apps/web/package.json', 'libs/core/package.json', 'libs/tools/package.json', 'package-lock.json'];
const env = { ...process.env, npm_config_audit: 'false', npm_config_fund: 'false', npm_config_offline: 'true' };
const npmProgram = process.env.npm_execpath;
assert.ok(npmProgram, 'start the tests through npm: npm run version:test');

// A workspace at 1.4.0. The names say nothing about their folders.
function newTemplate() {
  const repo = mkdtempSync(path.join(tmpdir(), 'set-version-'));
  const manifests = {
    'package.json': { name: 'root', version: '0.0.0', private: true, workspaces: ['apps/*', 'libs/*'], scripts: { 'version:set': 'node .github/scripts/set-version.mjs' } },
    'apps/web/package.json': { name: '@x/site', version: '1.4.0', dependencies: { '@x/core': '^1.4.0' }, devDependencies: { tools: '^1.4.0' } },
    'libs/core/package.json': { name: '@x/core', version: '1.4.0', description: 'was 1.4.0 once', peerDependencies: { tools: '^1.4.0' } },
    'libs/tools/package.json': { name: 'tools', version: '1.4.0' },
  };
  for (const [file, manifest] of Object.entries(manifests)) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), `${JSON.stringify(manifest, null, 2)}\n`);
  }
  writeFileSync(path.join(repo, 'VERSION'), 'v1.4.0\n');
  mkdirSync(path.join(repo, '.github/scripts'), { recursive: true });
  cpSync(script, path.join(repo, '.github/scripts/set-version.mjs'));
  const npm = spawnSync(process.execPath, [npmProgram, 'install', '--package-lock-only'], { cwd: repo, encoding: 'utf8', env });
  assert.equal(npm.status, 0, npm.stderr);
  return repo;
}
const template = newTemplate();

function newRepo() {
  const repo = mkdtempSync(path.join(tmpdir(), 'set-version-'));
  cpSync(template, repo, { recursive: true });
  return repo;
}

function run(repo, ...args) {
  return runWith(env, repo, ...args);
}

function runWith(environment, repo, ...args) {
  const result = spawnSync(process.execPath, ['.github/scripts/set-version.mjs', ...args], { cwd: repo, encoding: 'utf8', env: environment });
  return { status: result.status, text: result.stdout + result.stderr };
}

const contents = (repo) => Object.fromEntries(files.map((file) => [file, readFileSync(path.join(repo, file), 'utf8')]));

function edit(repo, file, from, to) {
  const before = readFileSync(path.join(repo, file), 'utf8');
  assert.ok(before.includes(from), `${file} has no ${from}`);
  writeFileSync(path.join(repo, file), before.replace(from, to));
}

for (const [kind, version] of [['patch', '1.4.1'], ['minor', '1.5.0'], ['major', '2.0.0']]) {
  test(`a ${kind} version changes every version and range, and nothing else`, () => {
    const repo = newRepo();
    const before = contents(repo);
    const result = run(repo, version);
    assert.equal(result.status, 0, result.text);
    const after = contents(repo);
    // Only these two forms may change; the description keeps its "1.4.0".
    const expected = (text) => text.replaceAll('"^1.4.0"', `"^${version}"`).replaceAll('"version": "1.4.0"', `"version": "${version}"`);
    assert.equal(after.VERSION, `v${version}\n`);
    for (const file of files.slice(1)) {
      assert.equal(after[file], expected(before[file]), file);
    }
    const escapedVersion = version.replaceAll('.', String.raw`\.`);
    assert.match(after['package-lock.json'], new RegExp(String.raw`"\^${escapedVersion}"`));
    assert.equal(run(repo, '--check').status, 0);
  });
}

test('a leading v is accepted', () => {
  const repo = newRepo();
  assert.equal(run(repo, 'v1.5.0').status, 0);
  assert.equal(contents(repo).VERSION, 'v1.5.0\n');
});

for (const args of [[], ['1.5'], ['1.5.0-rc.1'], ['01.5.0'], ['minor'], ['1.5.0', '1.6.0'], ['1.5.0', '--check']]) {
  test(`refuses [${args.join(' ')}] and changes no file`, () => {
    const repo = newRepo();
    const before = contents(repo);
    const result = run(repo, ...args);
    assert.equal(result.status, 2, result.text);
    assert.match(result.text, /Usage/);
    assert.deepEqual(contents(repo), before);
  });
}

test('refuses to set a version when npm did not start it, and changes no file', () => {
  const repo = newRepo();
  const before = contents(repo);
  const { npm_execpath: _, ...withoutNpm } = env;
  const result = runWith(withoutNpm, repo, '1.5.0');
  assert.equal(result.status, 2, result.text);
  assert.match(result.text, /npm run version:set/);
  assert.deepEqual(contents(repo), before);
});

test('refuses to set a version when the program that started it is not npm, and changes no file', () => {
  const repo = newRepo();
  const before = contents(repo);
  const result = runWith({ ...env, npm_execpath: path.join(repo, 'other-manager.js') }, repo, '1.5.0');
  assert.equal(result.status, 2, result.text);
  assert.match(result.text, /npm run version:set/);
  assert.deepEqual(contents(repo), before);
});

test('the command of the README, "npm run version:set -- X.Y.Z", sets the version', () => {
  const repo = newRepo();
  const result = spawnSync(process.execPath, [npmProgram, 'run', 'version:set', '--', '1.5.0'], { cwd: repo, encoding: 'utf8', env });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(contents(repo).VERSION, 'v1.5.0\n');
  assert.match(contents(repo)['package-lock.json'], /"version": "1\.5\.0"/);
  assert.equal(run(repo, '--check').status, 0);
});

test('when npm fails, the command fails and says that the lock file is not updated', () => {
  const repo = newRepo();
  const before = contents(repo);
  // A program with the name of npm's own, which fails.
  const failing = path.join(mkdtempSync(path.join(tmpdir(), 'set-version-npm-')), 'npm-cli.js');
  writeFileSync(failing, 'process.exit(3);\n');
  const result = runWith({ ...env, npm_execpath: failing }, repo, '1.5.0');
  assert.equal(result.status, 1, result.text);
  assert.match(result.text, /npm did not update package-lock\.json/);
  assert.equal(contents(repo)['package-lock.json'], before['package-lock.json']);
});

test('packages that were left behind are brought to the version', () => {
  const repo = newRepo();
  edit(repo, 'libs/tools/package.json', '1.4.0', '1.2.0');
  edit(repo, 'apps/web/package.json', '"tools": "^1.4.0"', '"tools": "^1.2.0"');
  assert.equal(run(repo, '--check').status, 1);
  assert.equal(run(repo, '1.4.0').status, 0);
  assert.deepEqual(contents(repo), contents(template));
});

for (const [name, file, from, to, message] of [
  ['VERSION', 'VERSION', 'v1.4.0', 'v1.5.0', 'libs/tools/package.json: version is 1.4.0, not 1.5.0'],
  ['a workspace version', 'libs/tools/package.json', '1.4.0', '1.3.0', 'libs/tools/package.json: version is 1.3.0, not 1.4.0'],
  ['a range between our packages', 'apps/web/package.json', '"tools": "^1.4.0"', '"tools": "^1.3.0"', 'apps/web/package.json: tools is ^1.3.0, not ^1.4.0'],
  ['a version in the lock file', 'package-lock.json', '"version": "1.4.0"', '"version": "1.3.0"', 'package-lock.json (apps/web): version is 1.3.0, not 1.4.0'],
  ['a range in the lock file', 'package-lock.json', '"@x/core": "^1.4.0"', '"@x/core": "^1.3.0"', 'package-lock.json (apps/web): @x/core is ^1.3.0, not ^1.4.0'],
]) {
  test(`the check fails when ${name} disagrees, and changes no file`, () => {
    const repo = newRepo();
    edit(repo, file, from, to);
    const before = contents(repo);
    const result = run(repo, '--check');
    assert.equal(result.status, 1, result.text);
    assert.ok(result.text.includes(message), result.text);
    assert.deepEqual(contents(repo), before);
  });
}

test('the check fails when VERSION is not a version', () => {
  const repo = newRepo();
  writeFileSync(path.join(repo, 'VERSION'), 'latest\n');
  const result = run(repo, '--check');
  assert.equal(result.status, 1, result.text);
  assert.match(result.text, /VERSION: "latest" is not vX\.Y\.Z/);
});
