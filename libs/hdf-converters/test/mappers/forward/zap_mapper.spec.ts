import fs from 'fs';
import {describe, expect, it} from 'vitest';
import {ZapResults} from '../../../src/zap-mapper';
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

describe('zap_mapper insights', () => {
  it.each([false, true])(
    'Preserves real ZAP insights (withRaw=%s)',
    async (withRaw) => {
      const input = fs.readFileSync(
        'sample_jsons/zap_mapper/sample_input_report/zap-2.17.1-insights.json',
        {encoding: 'utf-8'}
      );
      const report = JSON.parse(input);
      const mapper = new ZapResults(input, 'http://127.0.0.1:19091', withRaw);
      const hdf = await mapper.toHdf();
      const suffix = withRaw ? '-withraw' : '';

      expect(omitVersions(hdf)).toEqual(
        omitVersions(
          JSON.parse(
            fs.readFileSync(
              `sample_jsons/zap_mapper/zap-insights-hdf${suffix}.json`,
              {encoding: 'utf-8'}
            )
          )
        )
      );
      expect(report.insights).toHaveLength(5);
      expect(hdf).toHaveProperty(
        'passthrough.auxiliary_data[0].data.insights',
        report.insights
      );
      if (withRaw) {
        expect(hdf).toHaveProperty('passthrough.raw.insights', report.insights);
      } else {
        expect(hdf).not.toHaveProperty('passthrough.raw');
      }
    }
  );
});
