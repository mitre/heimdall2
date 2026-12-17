const {execFileSync} = require('child_process');
const fs = require('fs');
const path = require('path');

const packageRoot = path.resolve(__dirname, '../..');
const target = path.join(packageRoot, 'types/zap-report.ts');
const generated = execFileSync(process.execPath, [
  require.resolve('quicktype/dist/cli/index.js'),
  '--lang', 'ts',
  '--src-lang', 'schema',
  '--src', path.join(__dirname, 'zap-report.schema.json'),
  '--top-level', 'ZapReport',
  '--just-types',
  '--no-date-times',
  '--prefer-unions'
], {encoding: 'utf8'});
const output = '// Generated from schemas/zap/zap-report.schema.json.\n'
  + '// Run npm run generate:zap-types. Do not edit manually.\n\n'
  + generated;

if (process.argv.includes('--check')) {
  if (fs.readFileSync(target, 'utf8') !== output) {
    throw new Error('ZAP types are out of date. Run npm run generate:zap-types.');
  }
} else {
  fs.writeFileSync(target, output);
}
