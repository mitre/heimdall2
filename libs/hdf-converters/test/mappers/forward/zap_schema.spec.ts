import fs from 'fs';
import AjvConstructor from 'ajv';
import _ from 'lodash';
import { describe, expect, it } from 'vitest';
import schema from '../../../schemas/zap/zap-report.schema.json';
import type { ZapReport } from '../../../types/zap-report';

const ajv = new AjvConstructor({ allErrors: true });
const validate = ajv.compile(schema);

function loadReport(filename: string): ZapReport {
  return JSON.parse(
    fs.readFileSync(
      `sample_jsons/zap_mapper/sample_input_report/${filename}`,
      'utf8',
    ),
  );
}

describe('ZAP report schema', () => {
  it.each([
    'webgoat.json',
    'zero.webappsecurity.json',
    'zap-2.17.1-insights.json',
    'zap-2.17.1-insights-plus.json',
  ])('Accepts the real report %s', (filename) => {
    expect(validate(loadReport(filename))).toBe(true);
  });

  it.each([
    { path: 'site', value: undefined },
    { path: 'site', value: {} },
    { path: 'site[0].alerts[0].riskcode', value: 1 },
    { path: 'site[0].alerts[0].instances[0].request-header', value: {} },
    { path: 'site[0].alerts[0].tags', value: { example: 'https://example.com' } },
    { path: 'statistics', value: { counter: '1' } },
    { path: 'insights[0].statistic', value: 1 },
  ])('Rejects an invalid value for $path', ({ path, value }) => {
    const report = loadReport('zap-2.17.1-insights-plus.json');
    _.set(report, path, value);
    expect(validate(report)).toBe(false);
  });

  it('Rejects a string statistic in a stopping insight', () => {
    const report = loadReport('zap-2.17.1-insights.json');
    _.set(report, 'stoppingInsight', {
      description: 'An example stopping insight',
      key: 'example.threshold',
      level: 'High',
      reason: 'Threshold',
      site: '',
      statistic: '1',
    });
    expect(validate(report)).toBe(false);
  });

  it('Accepts documented optional sections and unknown extension properties', () => {
    const report = loadReport('zap-2.17.1-insights.json');
    report.statistics = { 'global.counter': 3 };
    report.site[0].statistics = { 'site.counter': 2 };
    report.afPlanErrors = ['An example automation error'];
    report.afPlanWarns = ['An example automation warning'];
    report.site[0].alerts[0].tags = [
      { link: 'https://example.com', tag: 'example' },
    ];
    report.site[0].alerts[0].instances[0].nodeName = null;
    report.stoppingInsight = {
      description: 'An example stopping insight',
      key: 'example.threshold',
      level: 'High',
      reason: 'Threshold',
      site: 'http://127.0.0.1:19091',
      statistic: 1,
    };
    report.sequences = [
      {
        name: 'Example sequence',
        steps: [
          {
            alertIds: [2, 4],
            original: { method: 'GET', uri: 'http://127.0.0.1:19091/' },
            pass: 'false',
            replay: {
              method: 'GET',
              'request-body': '',
              'request-header': 'GET / HTTP/1.1\r\n',
              'response-body': 'Example',
              'response-header': 'HTTP/1.1 200 OK\r\n',
              uri: 'http://127.0.0.1:19091/',
            },
            resultDetails: 'An example result',
            step: '1',
          },
        ],
      },
    ];
    report.scriptDiagnostics = {
      runs: [
        {
          created: '2026-12-16T00:00:00Z',
          outcome: 'FAILED',
          scripts: [
            {
              order: 1,
              scriptName: 'Example script',
              scriptType: 'standalone',
              steps: [
                {
                  line: 'print("example")',
                  outputs: [{ kind: 'stdout', message: 'example' }],
                  screenshot: 'ZXhhbXBsZQ==',
                  sourceStepIndex: 0,
                },
              ],
            },
          ],
          summary: 'An example run',
        },
      ],
    };
    _.set(report, 'futureExtension', { enabled: true });
    _.set(report, 'site[0].alerts[0].instances[0].futureExtension', [
      'example',
    ]);
    expect(validate(report)).toBe(true);
  });
});
