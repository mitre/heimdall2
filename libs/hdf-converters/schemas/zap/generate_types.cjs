const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { ESLint } = require('eslint');

async function generateTypes() {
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
    '--prefer-unions',
  ], { encoding: 'utf8' });
  const source = '// Generated from schemas/zap/zap-report.schema.json.\n'
    + '// Run npm run generate:zap-types. Do not edit manually.\n\n'
    + generated;
  const eslint = new ESLint({ cwd: path.resolve(packageRoot, '../..'), fix: true });
  const [result] = await eslint.lintText(source, { filePath: target });
  if (result.errorCount > 0 || result.warningCount > 0) {
    const formatter = await eslint.loadFormatter('stylish');
    throw new Error(formatter.format([result]));
  }
  const output = result.output ?? source;

  if (process.argv.includes('--check')) {
    if (fs.readFileSync(target, 'utf8') !== output) {
      throw new Error('ZAP types are out of date. Run npm run generate:zap-types.');
    }
  } else {
    fs.writeFileSync(target, output);
  }
}

generateTypes().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
