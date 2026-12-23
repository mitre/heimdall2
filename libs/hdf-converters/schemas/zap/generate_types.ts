import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { ESLint } from 'eslint';
import { main } from 'quicktype';

async function generateTypes(): Promise<void> {
  try {
    const target = 'types/zap-report.ts';
    const temporaryTarget = 'types/zap_report.temporary.ts';
    writeFileSync(temporaryTarget, '', { flag: 'wx' });
    try {
      await main([
        '--lang',
        'ts',
        '--src-lang',
        'schema',
        '--src',
        'schemas/zap/zap-report.schema.json',
        '--out',
        temporaryTarget,
        '--top-level',
        'ZapReport',
        '--just-types',
        '--no-date-times',
        '--prefer-unions',
      ]);
      const source = '// Generated from schemas/zap/zap-report.schema.json. Do not edit manually.\n\n'
        + readFileSync(temporaryTarget, 'utf8');
      const eslint = new ESLint({ fix: true });
      const [result] = await eslint.lintText(source, { filePath: temporaryTarget });
      if (result.errorCount > 0 || result.warningCount > 0) {
        const formatter = await eslint.loadFormatter('stylish');
        throw new Error(await formatter.format([result]));
      }
      writeFileSync(temporaryTarget, result.output ?? source, 'utf8');
      renameSync(temporaryTarget, target);
    } finally {
      rmSync(temporaryTarget, { force: true });
    }
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}

void generateTypes();
