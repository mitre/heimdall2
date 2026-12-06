import fs from 'fs';
import { describe, expect, it } from 'vitest';
import { FromHDFToSplunkMapper } from '../../../src/converters-from-hdf/splunk/reverse-splunk-mapper';

// This test needs a Splunk server. test/siem/run.mjs starts one for the run
// and gives its address and login in these variables (see
// test/siem/README.md). Without them the test is skipped: it must never try
// a fixed address, because port 8089 on a developer's machine can belong to
// another Splunk.
const {
  SPLUNK_HOST: host,
  SPLUNK_PASSWORD: password,
  SPLUNK_PORT: port,
  SPLUNK_SCHEME: scheme,
  SPLUNK_USERNAME: username,
} = process.env;
const isSplunkAvailable = [host, password, port, scheme, username].every(
  Boolean,
);

describe('Splunk Reverse Mapper', () => {
  it.skipIf(!isSplunkAvailable)(
    'Successfully converts HDF into Splunk (needs the Splunk test service: run the suite through test/siem/run.mjs)',
    async () => {
      // The From Hdf to Asff mapper takes a HDF object and an options argument with the format of the CLI tool
      const inputData = JSON.parse(
        fs.readFileSync(
          'sample_jsons/asff_reverse_mapper/sample_input_report/rhel7-results.json',
          { encoding: 'utf8' },
        ),
      );

      // The upload resolves with the identifier that it gave to the uploaded
      // events. Every failure (login, index list, upload) rejects.
      const identifier = await new FromHDFToSplunkMapper(inputData).toSplunk(
        {
          host: String(host),
          index: 'main',
          password,
          port: Number(port),
          scheme: String(scheme),
          username,
        },
        'rhel7-results.json',
      );

      expect(identifier).toHaveLength(30);
    },
  );
});
