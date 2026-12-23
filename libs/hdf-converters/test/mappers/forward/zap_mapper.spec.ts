import fs from 'fs';
import {describe, expect, it, vi} from 'vitest';
import {ZapMapper, ZapResults} from '../../../src/zap-mapper';
import {omitVersions} from '../../utils';

describe('zap_mapper', () => {
  it('Successfully converts webgoat.json', async () => {
    const mapper = new ZapResults(
      fs.readFileSync(
        'sample_jsons/zap_mapper/sample_input_report/webgoat.json',
        {encoding: 'utf-8'}
      ),
      'http://mymac.com:8191'
    );

    // fs.writeFileSync(
    //   'sample_jsons/zap_mapper/zap-webgoat-hdf.json',
    //   JSON.stringify(await mapper.toHdf(), null, 2)
    // );

    expect(omitVersions(await mapper.toHdf())).toEqual(
      omitVersions(
        JSON.parse(
          fs.readFileSync('sample_jsons/zap_mapper/zap-webgoat-hdf.json', {
            encoding: 'utf-8'
          })
        )
      )
    );
  });
  it('Successfully converts zero.webappsecurity.json', async () => {
    const mapper = new ZapResults(
      fs.readFileSync(
        'sample_jsons/zap_mapper/sample_input_report/zero.webappsecurity.json',
        {encoding: 'utf-8'}
      ),
      'http://zero.webappsecurity.com'
    );

    // fs.writeFileSync(
    //   'sample_jsons/zap_mapper/zap-webappsecurity-hdf.json',
    //   JSON.stringify(await mapper.toHdf(), null, 2)
    // );

    expect(omitVersions(await mapper.toHdf())).toEqual(
      omitVersions(
        JSON.parse(
          fs.readFileSync(
            'sample_jsons/zap_mapper/zap-webappsecurity-hdf.json',
            {encoding: 'utf-8'}
          )
        )
      )
    );
  });
});

describe('zap_mapper', () => {
  it('Successfully converts webgoat.json using withRaw flag', async () => {
    const mapper = new ZapResults(
      fs.readFileSync(
        'sample_jsons/zap_mapper/sample_input_report/webgoat.json',
        {encoding: 'utf-8'}
      ),
      'http://mymac.com:8191',
      true
    );

    // fs.writeFileSync(
    //   'sample_jsons/zap_mapper/zap-webgoat-hdf-withraw.json',
    //   JSON.stringify(await mapper.toHdf(), null, 2)
    // );

    expect(omitVersions(await mapper.toHdf())).toEqual(
      omitVersions(
        JSON.parse(
          fs.readFileSync(
            'sample_jsons/zap_mapper/zap-webgoat-hdf-withraw.json',
            {
              encoding: 'utf-8'
            }
          )
        )
      )
    );
  });
  it('Successfully converts zero.webappsecurity.json using withRaw flag', async () => {
    const mapper = new ZapResults(
      fs.readFileSync(
        'sample_jsons/zap_mapper/sample_input_report/zero.webappsecurity.json',
        {encoding: 'utf-8'}
      ),
      'http://zero.webappsecurity.com',
      true
    );

    // fs.writeFileSync(
    //   'sample_jsons/zap_mapper/zap-webappsecurity-hdf-withraw.json',
    //   JSON.stringify(await mapper.toHdf(), null, 2)
    // );

    expect(omitVersions(await mapper.toHdf())).toEqual(
      omitVersions(
        JSON.parse(
          fs.readFileSync(
            'sample_jsons/zap_mapper/zap-webappsecurity-hdf-withraw.json',
            {encoding: 'utf-8'}
          )
        )
      )
    );
  });
});

type ZapReport = {
  site: {
    '@host': string;
    '@name': string;
    alerts: Record<string, unknown>[];
  }[];
};

const webgoatInput = fs.readFileSync(
  'sample_jsons/zap_mapper/sample_input_report/webgoat.json',
  'utf8',
);
const webgoatReport: ZapReport = JSON.parse(webgoatInput);
const webgoatSiteName = webgoatReport.site.find(
  site => site['@host'] === 'mymac.com',
)!['@name'];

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
      const expected = withRaw
        ? fs.readFileSync('sample_jsons/zap_mapper/zap-insights-hdf-withraw.json', 'utf8')
        : fs.readFileSync('sample_jsons/zap_mapper/zap-insights-hdf.json', 'utf8');

      expect(omitVersions(hdf)).toEqual(
        omitVersions(JSON.parse(expected)),
      );
      expect(hdf).toHaveProperty(
        'passthrough.auxiliary_data[0].data.insights',
        report.insights,
      );
      const withRawData = expect.objectContaining({ raw: { ...report, site: report.site[0] } });
      const withoutRawData = expect.not.objectContaining({ raw: expect.anything() });
      expect(hdf).toHaveProperty('passthrough', withRaw ? withRawData : withoutRawData);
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
      const expected = withRaw
        ? fs.readFileSync('sample_jsons/zap_mapper/zap-insights-plus-hdf-withraw.json', 'utf8')
        : fs.readFileSync('sample_jsons/zap_mapper/zap-insights-plus-hdf.json', 'utf8');
      expect(omitVersions(hdf)).toEqual(
        omitVersions(JSON.parse(expected)),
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
      const withRawData = expect.objectContaining({ raw: { ...report, site: report.site[0] } });
      const withoutRawData = expect.not.objectContaining({ raw: expect.anything() });
      expect(hdf).toHaveProperty('passthrough', withRaw ? withRawData : withoutRawData);
    },
  );
});

describe.sequential('zap_mapper API compatibility', () => {
  it('Keeps selecting the site with the most alerts when no name is provided', async () => {
    const input = webgoatInput;
    const expected = await new ZapResults(
      input,
      webgoatSiteName,
    ).toHdf();
    expect(await new ZapResults(input).toHdf()).toEqual(expected);
  });

  it('Keeps the last site when multiple sites have the most alerts', async () => {
    const report: ZapReport = JSON.parse(webgoatInput);
    report.site = report.site.slice(0, 3);
    const input = JSON.stringify(report);
    const expected = await new ZapResults(
      input,
      report.site[2]['@name'],
    ).toHdf();
    expect(await new ZapResults(input).toHdf()).toEqual(expected);
  });

  it('Keeps rejecting empty reports through the single-site API', async () => {
    const report: ZapReport = JSON.parse(webgoatInput);
    report.site = [];
    await expect(
      new ZapResults(JSON.stringify(report)).toHdf(),
    ).rejects.toThrow(TypeError);
  });

  it.each([
    { convert: () => new ZapResults('invalid JSON').toHdf(), method: 'toHdf' },
    { convert: () => new ZapResults('invalid JSON').toHdfs(), method: 'toHdfs' },
  ])(
    'Returns a rejected Promise for invalid JSON through $method',
    async ({ convert }) => {
      const result = convert();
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
    const input = webgoatInput;
    const report: ZapReport = JSON.parse(input);
    const site = report.site.find(
      entry => entry['@name'] === webgoatSiteName,
    );
    const results = new ZapResults(input, webgoatSiteName, true);
    const hdf = await results.toHdf();
    const controls = hdf.profiles[0].controls;
    const ids = controls.map(control => control.id);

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

    const mapper = new ZapMapper(input, webgoatSiteName, true);
    expect(mapper.data).toEqual({ ...report, site });
    expect(mapper.toHdf()).toEqual(hdf);
    expect(mapper.toHdf()).toEqual(hdf);
    expect(await results.toHdf()).toEqual(hdf);
  });

  it('Keeps IDs local to the selected site', async () => {
    const input = webgoatInput;
    const hdf = await new ZapResults(
      input,
      webgoatReport.site.find(site => site['@host'] === 'ciscobinary.openh264.org')!['@name'],
    ).toHdf();

    expect(hdf.profiles[0].controls.map(control => control.id)).toEqual([
      '10021',
    ]);
  });
});

describe('zap_mapper multiple sites', () => {
  const webappsecurityInput = fs.readFileSync(
    'sample_jsons/zap_mapper/sample_input_report/zero.webappsecurity.json',
    'utf8',
  );

  it.each([
    { filename: 'webgoat.json', input: webgoatInput, withRaw: false },
    { filename: 'webgoat.json', input: webgoatInput, withRaw: true },
    { filename: 'zero.webappsecurity.json', input: webappsecurityInput, withRaw: false },
    { filename: 'zero.webappsecurity.json', input: webappsecurityInput, withRaw: true },
  ])(
    'Converts every site in $filename (withRaw=$withRaw)',
    async ({ input, withRaw }) => {
      const report: ZapReport = JSON.parse(input);
      const results = await new ZapResults(input, undefined, withRaw).toHdfs();
      const expected = await Promise.all(
        report.site.map(async (site) => {
          const result = await new ZapResults(
            input,
            site['@name'],
            withRaw,
          ).toHdf();
          result.platform.target_id = site['@name'];
          return result;
        }),
      );

      expect(results).toEqual(expected);
    },
  );

  it.each([false, true])(
    'Converts only the named site (withRaw=%s)',
    async (withRaw) => {
      const input = webgoatInput;
      const mapper = new ZapResults(input, webgoatSiteName, withRaw);
      const expected = await mapper.toHdf();
      expected.platform.target_id = webgoatSiteName;
      expect(await mapper.toHdfs()).toEqual([expected]);
    },
  );

  it('Rejects an unknown site name', async () => {
    const input = webgoatInput;
    await expect(
      new ZapResults(input, 'https://missing.example').toHdfs(),
    ).rejects.toThrow(
      'ZAP report does not contain site "https://missing.example".',
    );
  });

  it('Returns no HDFs when the report has no sites', async () => {
    const report: ZapReport = JSON.parse(webgoatInput);
    report.site = [];
    expect(await new ZapResults(JSON.stringify(report)).toHdfs()).toEqual([]);
  });
});
