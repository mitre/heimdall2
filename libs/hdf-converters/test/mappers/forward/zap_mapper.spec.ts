import fs from 'fs';
import _ from 'lodash';
import { describe, expect, it, vi } from 'vitest';
import { ZapMapper, ZapResults } from '../../../src/zap-mapper';
import type { ZapReport } from '../../../types/zap-report';
import { omitVersions } from '../../utils';

function readExpectedHdf(filename: string) {
  const expected = JSON.parse(fs.readFileSync(filename, 'utf8'));
  return omitVersions(expected);
}

describe('zap_mapper', () => {
  it('Successfully converts webgoat.json', async () => {
    const mapper = new ZapResults(
      fs.readFileSync(
        'sample_jsons/zap_mapper/sample_input_report/webgoat.json',
        { encoding: 'utf8' },
      ),
      'http://mymac.com:8191',
    );

    // fs.writeFileSync(
    //   'sample_jsons/zap_mapper/zap-webgoat-hdf.json',
    //   JSON.stringify(await mapper.toHdf(), null, 2)
    // );

    expect(omitVersions(await mapper.toHdf())).toEqual(
      readExpectedHdf('sample_jsons/zap_mapper/zap-webgoat-hdf.json'),
    );
  });
  it('Successfully converts zero.webappsecurity.json', async () => {
    const mapper = new ZapResults(
      fs.readFileSync(
        'sample_jsons/zap_mapper/sample_input_report/zero.webappsecurity.json',
        { encoding: 'utf8' },
      ),
      'http://zero.webappsecurity.com',
    );

    // fs.writeFileSync(
    //   'sample_jsons/zap_mapper/zap-webappsecurity-hdf.json',
    //   JSON.stringify(await mapper.toHdf(), null, 2)
    // );

    expect(omitVersions(await mapper.toHdf())).toEqual(
      readExpectedHdf('sample_jsons/zap_mapper/zap-webappsecurity-hdf.json'),
    );
  });
});

describe('zap_mapper withRaw', () => {
  it('Successfully converts webgoat.json using withRaw flag', async () => {
    const mapper = new ZapResults(
      fs.readFileSync(
        'sample_jsons/zap_mapper/sample_input_report/webgoat.json',
        { encoding: 'utf8' },
      ),
      'http://mymac.com:8191',
      true,
    );

    // fs.writeFileSync(
    //   'sample_jsons/zap_mapper/zap-webgoat-hdf-withraw.json',
    //   JSON.stringify(await mapper.toHdf(), null, 2)
    // );

    expect(omitVersions(await mapper.toHdf())).toEqual(
      readExpectedHdf('sample_jsons/zap_mapper/zap-webgoat-hdf-withraw.json'),
    );
  });
  it('Successfully converts zero.webappsecurity.json using withRaw flag', async () => {
    const mapper = new ZapResults(
      fs.readFileSync(
        'sample_jsons/zap_mapper/sample_input_report/zero.webappsecurity.json',
        { encoding: 'utf8' },
      ),
      'http://zero.webappsecurity.com',
      true,
    );

    // fs.writeFileSync(
    //   'sample_jsons/zap_mapper/zap-webappsecurity-hdf-withraw.json',
    //   JSON.stringify(await mapper.toHdf(), null, 2)
    // );

    expect(omitVersions(await mapper.toHdf())).toEqual(
      readExpectedHdf('sample_jsons/zap_mapper/zap-webappsecurity-hdf-withraw.json'),
    );
  });
});

describe('zap_mapper insights', () => {
  it.each([false, true])(
    'Preserves real ZAP insights (withRaw=%s)',
    async (withRaw) => {
      const input = fs.readFileSync(
        'sample_jsons/zap_mapper/sample_input_report/zap-2.17.1-insights.json',
        { encoding: 'utf8' },
      );
      const report = JSON.parse(input);
      const mapper = new ZapResults(input, 'http://127.0.0.1:19091', withRaw);
      const hdf = await mapper.toHdf();
      const suffix = withRaw ? '-withraw' : '';

      expect(omitVersions(hdf)).toEqual(
        readExpectedHdf(`sample_jsons/zap_mapper/zap-insights-hdf${suffix}.json`),
      );
      expect(report.insights).toHaveLength(5);
      expect(hdf).toHaveProperty(
        'passthrough.auxiliary_data[0].data.insights',
        report.insights,
      );
      expect(_.get(hdf, 'passthrough.raw.insights')).toEqual(
        withRaw ? report.insights : undefined,
      );
    },
  );
});

describe('zap_mapper traditional-json-plus', () => {
  // Captured from the same real local ZAP 2.17.1 scan as the insights fixture.
  it.each([false, true])(
    'Converts JSON Plus request/response data (withRaw=%s)',
    async (withRaw) => {
      const input = fs.readFileSync(
        'sample_jsons/zap_mapper/sample_input_report/zap-2.17.1-insights-plus.json',
        'utf8',
      );
      const report = JSON.parse(input);
      const hdf = await new ZapResults(
        input,
        'http://127.0.0.1:19091',
        withRaw,
      ).toHdf();
      const suffix = withRaw ? '-withraw' : '';
      expect(omitVersions(hdf)).toEqual(
        readExpectedHdf(`sample_jsons/zap_mapper/zap-insights-plus-hdf${suffix}.json`),
      );
      expect(JSON.parse(hdf.profiles[0].controls[0].code ?? '')).toEqual(
        report.site[0].alerts[0],
      );
      expect(hdf.profiles[0].controls[0].results[0].code_desc).toContain(
        'Request-header:',
      );
      expect(hdf.profiles[0].controls[0].results[0].code_desc).toContain(
        'Response-body:',
      );
      expect(_.get(hdf, 'passthrough.raw.statistics')).toEqual(
        withRaw ? report.statistics : undefined,
      );
      expect(_.get(hdf, 'passthrough.raw.afPlanErrors')).toEqual(
        withRaw ? report.afPlanErrors : undefined,
      );
      expect(_.get(hdf, 'passthrough.raw.afPlanWarns')).toEqual(
        withRaw ? report.afPlanWarns : undefined,
      );
    },
  );
});

describe.sequential('zap_mapper API compatibility', () => {
  it('Keeps the ZapMapper JSON-string constructor and a single HDF result', async () => {
    const input = fs.readFileSync(
      'sample_jsons/zap_mapper/sample_input_report/webgoat.json',
      'utf8',
    );
    const expected = await new ZapResults(
      input,
      'http://mymac.com:8191',
      true,
    ).toHdf();
    expect(new ZapMapper(input, 'http://mymac.com:8191', true).toHdf()).toEqual(
      expected,
    );
  });

  it('Keeps selecting the site with the most alerts when no name is provided', async () => {
    const input = fs.readFileSync(
      'sample_jsons/zap_mapper/sample_input_report/webgoat.json',
      'utf8',
    );
    const expected = await new ZapResults(
      input,
      'http://mymac.com:8191',
    ).toHdf();
    expect(await new ZapResults(input).toHdf()).toEqual(expected);
  });

  it('Keeps the last site when multiple sites have the most alerts', async () => {
    const report: ZapReport = JSON.parse(fs.readFileSync(
      'sample_jsons/zap_mapper/sample_input_report/webgoat.json', 'utf8',
    ));
    report.site = report.site.slice(0, 3);
    const input = JSON.stringify(report);
    const expected = await new ZapResults(input, report.site[2]['@name']).toHdf();
    expect(await new ZapResults(input).toHdf()).toEqual(expected);
  });

  it('Keeps rejecting empty reports through the single-site API', async () => {
    const report: ZapReport = JSON.parse(fs.readFileSync(
      'sample_jsons/zap_mapper/sample_input_report/webgoat.json', 'utf8',
    ));
    report.site = [];
    await expect(new ZapResults(JSON.stringify(report)).toHdf()).rejects.toThrow(TypeError);
  });

  it.each(['toHdf', 'toHdfs'] as const)(
    'Returns a rejected Promise for invalid JSON through %s',
    async (method) => {
      const result = new ZapResults('invalid JSON')[method]();
      expect(result).toBeInstanceOf(Promise);
      await expect(result).rejects.toBeInstanceOf(SyntaxError);
    },
  );

  it.each(['unexpected', 1, undefined])(
    'Keeps the impact fallback and warning for risk code %s',
    async (riskcode) => {
      const report = JSON.parse(
        fs.readFileSync(
          'sample_jsons/zap_mapper/sample_input_report/zap-2.17.1-insights.json',
          'utf8',
        ),
      );
      report.site[0].alerts[0].riskcode = riskcode;
      const warning = vi.spyOn(console, 'error').mockImplementation(vi.fn());
      try {
        const hdf = await new ZapResults(JSON.stringify(report)).toHdf();
        expect(hdf.profiles[0].controls[0].impact).toBe(0.5);
        // BaseConverter supplies an empty string for a missing path.
        const reportedRiskCode = riskcode === undefined ? '' : String(riskcode);
        expect(warning).toHaveBeenCalledWith(
          `Warning: Unrecognized ZAP risk code "${reportedRiskCode}"; defaulting to impact 0.5.`,
        );
      } finally {
        warning.mockRestore();
      }
    },
  );
});

describe('zap_mapper instance descriptions', () => {
  it.each([
    { instance: ['unexpected instance'], kind: 'an array' },
    { instance: null, kind: 'null' },
  ])('Leaves a blank description for $kind', async ({ instance }) => {
    const report = JSON.parse(
      fs.readFileSync(
        'sample_jsons/zap_mapper/sample_input_report/zap-2.17.1-insights.json',
        'utf8',
      ),
    );
    report.site[0].alerts[0].instances = [instance];

    const hdf = await new ZapResults(JSON.stringify(report)).toHdf();
    const results = hdf.profiles[0].controls[0].results;
    expect(results).toHaveLength(1);
    expect(results[0].code_desc).toBe('\n');
  });
});

describe('zap_mapper repeated plugin IDs', () => {
  it('Preserves repeated findings, raw alerts, and IDs across conversions', async () => {
    const input = fs.readFileSync(
      'sample_jsons/zap_mapper/sample_input_report/webgoat.json',
      'utf8',
    );
    const report: ZapReport = JSON.parse(input);
    const site = report.site.find(
      entry => entry['@name'] === 'http://mymac.com:8191',
    );
    const results = new ZapResults(input, 'http://mymac.com:8191', true);
    const hdf = await results.toHdf();
    const controls = hdf.profiles[0].controls;
    const ids = controls.map(control => control.id);

    expect(ids.filter(id => id.startsWith('10023'))).toEqual([
      '10023.1',
      '10023.2',
      '10023.3',
    ]);
    expect(ids.filter(id => id.startsWith('90028'))).toEqual([
      '90028.1',
      '90028.2',
      '90028.3',
      '90028.4',
      '90028.5',
      '90028.6',
      '90028.7',
      '90028.8',
      '90028.9',
    ]);
    expect(controls.map(control => JSON.parse(control.code ?? ''))).toEqual(
      site?.alerts,
    );
    expect(hdf).toHaveProperty('passthrough.raw', { ...report, site });

    const mapper = new ZapMapper(input, 'http://mymac.com:8191', true);
    expect(mapper.data).toEqual({ ...report, site });
    expect(mapper.toHdf()).toEqual(hdf);
    expect(mapper.toHdf()).toEqual(hdf);
    expect(await results.toHdf()).toEqual(hdf);
  });

  it('Keeps IDs local to the selected site', async () => {
    const input = fs.readFileSync(
      'sample_jsons/zap_mapper/sample_input_report/webgoat.json',
      'utf8',
    );
    const hdf = await new ZapResults(
      input,
      'http://ciscobinary.openh264.org',
    ).toHdf();

    expect(hdf.profiles[0].controls.map(control => control.id)).toEqual([
      '10021',
    ]);
  });
});

describe('zap_mapper multiple sites', () => {
  it.each([
    { filename: 'webgoat.json', withRaw: false },
    { filename: 'webgoat.json', withRaw: true },
    { filename: 'zero.webappsecurity.json', withRaw: false },
    { filename: 'zero.webappsecurity.json', withRaw: true },
  ])('Converts every site in $filename (withRaw=$withRaw)', async ({ filename, withRaw }) => {
    const input = fs.readFileSync(
      `sample_jsons/zap_mapper/sample_input_report/${filename}`,
      'utf8',
    );
    const report: ZapReport = JSON.parse(input);
    const results = await new ZapResults(input, undefined, withRaw).toHdfs();
    const expected = await Promise.all(report.site.map(async (site) => {
      const result = await new ZapResults(input, site['@name'], withRaw).toHdf();
      result.platform.target_id = site['@name'];
      return result;
    }));

    expect(results).toEqual(expected);
  });

  it.each([false, true])('Converts only the named site (withRaw=%s)', async (withRaw) => {
    const input = fs.readFileSync(
      'sample_jsons/zap_mapper/sample_input_report/webgoat.json',
      'utf8',
    );
    const mapper = new ZapResults(input, 'http://mymac.com:8191', withRaw);
    const expected = await mapper.toHdf();
    expected.platform.target_id = 'http://mymac.com:8191';
    expect(await mapper.toHdfs()).toEqual([expected]);
  });

  it('Rejects an unknown site name', async () => {
    const input = fs.readFileSync(
      'sample_jsons/zap_mapper/sample_input_report/webgoat.json',
      'utf8',
    );
    await expect(
      new ZapResults(input, 'https://missing.example').toHdfs(),
    ).rejects.toThrow('ZAP report does not contain site "https://missing.example".');
  });

  it('Returns no HDFs when the report has no sites', async () => {
    const report: ZapReport = JSON.parse(
      fs.readFileSync(
        'sample_jsons/zap_mapper/sample_input_report/webgoat.json',
        'utf8',
      ),
    );
    report.site = [];
    expect(await new ZapResults(JSON.stringify(report)).toHdfs()).toEqual([]);
  });
});
