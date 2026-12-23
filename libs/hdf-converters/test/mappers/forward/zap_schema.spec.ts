import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import AjvConstructor from 'ajv';
import { describe, expect, it } from 'vitest';
import webgoat from '../../../sample_jsons/zap_mapper/sample_input_report/webgoat.json';
import plusReport from '../../../sample_jsons/zap_mapper/sample_input_report/zap-2.17.1-insights-plus.json';
import insightsReport from '../../../sample_jsons/zap_mapper/sample_input_report/zap-2.17.1-insights.json';
import zeroWebappsecurity from '../../../sample_jsons/zap_mapper/sample_input_report/zero.webappsecurity.json';
import schema from '../../../schemas/zap/zap-report.schema.json';
import type { ZapReport } from '../../../types/zap-report';

const isZapReport = new AjvConstructor({ allErrors: true }).compile<ZapReport>(schema);

describe('ZAP report schema', () => {
  it.each([
    { name: 'WebGoat', report: webgoat },
    { name: 'WebAppSecurity', report: zeroWebappsecurity },
    { name: 'traditional JSON with insights', report: insightsReport },
    { name: 'traditional JSON Plus', report: plusReport },
  ])('Accepts the real $name report', ({ report }) => {
    expect(isZapReport(report)).toBe(true);
  });

  it.each([
    { name: 'missing sites', report: { ...plusReport, site: undefined } },
    { name: 'a non-array site list', report: { ...plusReport, site: {} } },
    { name: 'non-numeric statistics', report: { ...plusReport, statistics: { counter: '1' } } },
  ])('Rejects $name', ({ report }) => {
    expect(isZapReport(report)).toBe(false);
  });

  it('Rejects a numeric risk code', () => {
    const site = plusReport.site[0];
    const alert = { ...site.alerts[0], riskcode: 1 };
    expect(isZapReport({
      ...plusReport,
      site: [{ ...site, alerts: [alert] }],
    })).toBe(false);
  });

  it('Rejects a non-string HTTP request header', () => {
    const site = plusReport.site[0];
    const alert = site.alerts[0];
    const instance = { ...alert.instances[0], 'request-header': {} };
    expect(isZapReport({
      ...plusReport,
      site: [{ ...site, alerts: [{ ...alert, instances: [instance] }] }],
    })).toBe(false);
  });

  it('Accepts optional extensions and unknown properties', () => {
    expect(isZapReport({
      ...plusReport,
      afPlanErrors: ['An example automation error'],
      afPlanWarns: ['An example automation warning'],
      futureExtension: { enabled: true },
      stoppingInsight: {
        description: 'An example stopping insight',
        key: 'example.threshold',
        level: 'High',
        reason: 'Threshold',
        site: '',
        statistic: 1,
      },
    })).toBe(true);
  });
});

describe.sequential('ZAP type generation failures', () => {
  it.each(['error', 'warn'])('Preserves the target after an ESLint %s', (severity) => {
    const fixture = 'test/zap_type_generation_fixture';
    const previous = '// Existing generated types\nexport type Previous = string;\n';
    const generator = path.resolve('schemas/zap/generate_types.ts');
    const resolveModule = createRequire(path.resolve('package.json'));
    const parser = pathToFileURL(resolveModule.resolve('typescript-eslint')).href;
    mkdirSync(fixture);
    try {
      mkdirSync(path.join(fixture, 'types'));
      mkdirSync(path.join(fixture, 'schemas/zap'), { recursive: true });
      writeFileSync(path.join(fixture, 'schemas/zap/zap-report.schema.json'), JSON.stringify(schema));
      writeFileSync(path.join(fixture, 'types/zap-report.ts'), previous);
      writeFileSync(path.join(fixture, 'eslint.config.mjs'), `
import tseslint from ${JSON.stringify(parser)};
export default [{
  files: ['**/*.ts'],
  languageOptions: { parser: tseslint.parser },
  rules: {
    'no-restricted-syntax': ['${severity}', {
      selector: 'ExportNamedDeclaration',
      message: 'Forced generation lint failure',
    }],
  },
}];
`);
      const result = spawnSync(process.execPath, [generator], {
        cwd: fixture,
        encoding: 'utf8',
        timeout: 30_000,
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Forced generation lint failure');
      expect(readFileSync(path.join(fixture, 'types/zap-report.ts'), 'utf8')).toBe(previous);
      expect(existsSync(path.join(fixture, 'types/zap_report.temporary.ts'))).toBe(false);
    } finally {
      rmSync(fixture, { force: true, recursive: true });
    }
  });
});
