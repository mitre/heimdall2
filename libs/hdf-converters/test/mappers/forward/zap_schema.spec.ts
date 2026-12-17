import Ajv from 'ajv';
import fs from 'fs';
import _ from 'lodash';
import {describe, expect, it} from 'vitest';
import schema from '../../../schemas/zap/zap-report.schema.json';
import type {ZapReport} from '../../../types/zap-report';

const ajv = new Ajv({allErrors: true});
const validate = ajv.compile(schema);

function loadReport(filename: string): ZapReport {
  return JSON.parse(
    fs.readFileSync(
      `sample_jsons/zap_mapper/sample_input_report/${filename}`,
      'utf-8'
    )
  );
}

describe('ZAP report schema', () => {
  it.each([
    'webgoat.json',
    'zero.webappsecurity.json',
    'zap-2.17.1-insights.json',
    'zap-2.17.1-insights-plus.json'
  ])('Accepts the real report %s', (filename) => {
    expect(
      validate(loadReport(filename)),
      ajv.errorsText(validate.errors)
    ).toBe(true);
  });

  it.each([
    {path: 'site', value: undefined},
    {path: 'site', value: {}},
    {path: 'site[0].alerts[0].riskcode', value: 1},
    {path: 'site[0].alerts[0].instances[0].request-header', value: {}},
    {path: 'site[0].alerts[0].tags', value: {example: 'https://example.com'}},
    {path: 'statistics', value: {counter: '1'}},
    {path: 'insights[0].statistic', value: 1}
  ])('Rejects an invalid value for $path', ({path, value}) => {
    const report = loadReport('zap-2.17.1-insights-plus.json');
    _.set(report, path, value);
    expect(validate(report)).toBe(false);
  });

  it('Rejects a string statistic in a stopping insight', () => {
    const report = loadReport('zap-2.17.1-insights.json');
    _.set(report, 'stoppingInsight', {
      level: 'High',
      reason: 'Threshold',
      site: '',
      key: 'example.threshold',
      description: 'An example stopping insight',
      statistic: '1'
    });
    expect(validate(report)).toBe(false);
  });

  it('Accepts documented optional sections and unknown extension properties', () => {
    const report = loadReport('zap-2.17.1-insights.json');
    report.statistics = {'global.counter': 3};
    report.site[0].statistics = {'site.counter': 2};
    report.afPlanErrors = ['An example automation error'];
    report.afPlanWarns = ['An example automation warning'];
    report.site[0].alerts[0].tags = [
      {tag: 'example', link: 'https://example.com'}
    ];
    report.site[0].alerts[0].instances[0].nodeName = null;
    report.stoppingInsight = {
      level: 'High',
      reason: 'Threshold',
      site: 'http://127.0.0.1:19091',
      key: 'example.threshold',
      description: 'An example stopping insight',
      statistic: 1
    };
    report.sequences = [
      {
        name: 'Example sequence',
        steps: [
          {
            step: '1',
            pass: 'false',
            resultDetails: 'An example result',
            alertIds: [2, 4],
            original: {uri: 'http://127.0.0.1:19091/', method: 'GET'},
            replay: {
              uri: 'http://127.0.0.1:19091/',
              method: 'GET',
              'request-header': 'GET / HTTP/1.1\r\n',
              'request-body': '',
              'response-header': 'HTTP/1.1 200 OK\r\n',
              'response-body': 'Example'
            }
          }
        ]
      }
    ];
    report.scriptDiagnostics = {
      runs: [
        {
          created: '2026-12-16T00:00:00Z',
          outcome: 'FAILED',
          summary: 'An example run',
          scripts: [
            {
              order: 1,
              scriptName: 'Example script',
              scriptType: 'standalone',
              steps: [
                {
                  sourceStepIndex: 0,
                  line: 'print("example")',
                  outputs: [{kind: 'stdout', message: 'example'}],
                  screenshot: 'ZXhhbXBsZQ=='
                }
              ]
            }
          ]
        }
      ]
    };
    _.set(report, 'futureExtension', {enabled: true});
    _.set(report, 'site[0].alerts[0].instances[0].futureExtension', [
      'example'
    ]);
    expect(validate(report), ajv.errorsText(validate.errors)).toBe(true);
  });
});
