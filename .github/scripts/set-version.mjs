// Sets the version of a release, or checks that every place agrees on it.
//
//   npm run version:set -- X.Y.Z   set the version everywhere
//   npm run version:check          fail when a place disagrees with VERSION
//
// All packages of this repository have one version, the one in VERSION. This
// covers every npm workspace (the "workspaces" of the root package.json), the
// ranges between our own packages (^X.Y.Z), and package-lock.json, which npm
// writes. It does not commit, tag, push or publish: those are steps of the
// release (see "Creating a Release" in README.md).
// Tests: .github/scripts/test-set-version.mjs
import { spawnSync } from 'node:child_process';
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const read = file => readFileSync(path.join(root, file), 'utf8');
const readJson = file => JSON.parse(read(file));
const write = (file, text) => writeFileSync(path.join(root, file), text);

const number = String.raw`(?:0|[1-9]\d*)`;
const versionPattern = new RegExp(String.raw`^v?(${number}\.${number}\.${number})$`);
const dependencyLists = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

const folders = readJson('package.json').workspaces
  .flatMap(pattern => globSync(`${pattern}/package.json`, { cwd: root }))
  .map(file => path.dirname(file).replaceAll(path.sep, '/'))
  .toSorted();
const ourNames = new Set(folders.map(folder => readJson(`${folder}/package.json`).name));

// The ranges in a manifest, or in its entry of the lock file, that name one of
// our own packages: [list, name, range].
function ourRanges(manifest) {
  return dependencyLists.flatMap(list => Object.entries(manifest[list] ?? {})
    .filter(([name]) => ourNames.has(name))
    .map(([name, range]) => [list, name, range]));
}

function setVersion(version) {
  // npm writes package-lock.json. npm gives the scripts it runs the path of
  // its own program; this Node.js starts that, with no search of PATH and no
  // shell. Without the path, nothing is changed.
  const npmProgram = process.env.npm_execpath;
  if (!npmProgram || path.basename(npmProgram) !== 'npm-cli.js') {
    console.error(`Start this command through npm: npm run version:set -- ${version}`);
    process.exit(2);
  }
  for (const folder of folders) {
    const manifest = readJson(`${folder}/package.json`);
    manifest.version = version;
    for (const [list, name] of ourRanges(manifest)) {
      manifest[list][name] = `^${version}`;
    }
    write(`${folder}/package.json`, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  write('VERSION', `v${version}\n`);
  const npm = spawnSync(process.execPath, [npmProgram, 'install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], {
    cwd: root, stdio: 'inherit',
  });
  if (npm.status !== 0) {
    console.error('npm did not update package-lock.json. The other files have the new version; "git restore" brings them back.');
    process.exit(1);
  }
  console.log(`version: ${version} in VERSION, ${folders.length} packages and package-lock.json`);
}

function check() {
  const text = read('VERSION').trim();
  const version = versionPattern.exec(text)?.[1];
  if (version === undefined || !text.startsWith('v')) {
    console.error(`FAIL: VERSION: "${text}" is not vX.Y.Z`);
    process.exit(1);
  }
  const locked = readJson('package-lock.json').packages;
  const places = folders.flatMap(folder => [
    [`${folder}/package.json`, readJson(`${folder}/package.json`)],
    [`package-lock.json (${folder})`, locked[folder] ?? {}],
  ]);
  const problems = places.flatMap(([place, manifest]) => [
    ...(manifest.version === version ? [] : [`${place}: version is ${manifest.version}, not ${version}`]),
    ...ourRanges(manifest)
      .filter(([, , range]) => range !== `^${version}`)
      .map(([, name, range]) => `${place}: ${name} is ${range}, not ^${version}`),
  ]);
  for (const problem of problems) {
    console.error(`FAIL: ${problem}`);
  }
  if (problems.length > 0) {
    console.error(`${problems.length} place(s) disagree with VERSION; run: npm run version:set -- ${version}`);
    process.exit(1);
  }
  console.log(`version: every package and package-lock.json agree on ${version}`);
}

const [argument, ...others] = process.argv.slice(2);
const version = versionPattern.exec(argument ?? '')?.[1];
if (argument === '--check' && others.length === 0) {
  check();
} else if (version !== undefined && others.length === 0) {
  setVersion(version);
} else {
  console.error('Usage: npm run version:set -- X.Y.Z\n       npm run version:check');
  process.exit(2);
}
