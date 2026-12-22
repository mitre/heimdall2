import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import type { ZapReport } from '../../../../libs/hdf-converters/types/zap-report';
import { InspecDataModule } from '../../src/store/data_store';
import { InspecIntakeModule } from '../../src/store/report_intake';

describe.sequential('ZAP report intake', () => {
  it.each(['webgoat.json', 'zero.webappsecurity.json'])('Loads every site from %s as an evaluation', async (filename) => {
    const data = readFileSync(
      `../../libs/hdf-converters/sample_jsons/zap_mapper/sample_input_report/${filename}`,
      'utf8',
    );
    const report: ZapReport = JSON.parse(data);
    const ids = await InspecIntakeModule.loadFile({ data, filename });
    const files = InspecDataModule.executionFiles.filter(file => ids.includes(file.uniqueId));

    try {
      expect(Array.isArray(ids)).toBe(true);
      expect(files.map(file => file.evaluation.data.platform.target_id)).toEqual(
        report.site.map(site => site['@name']),
      );
      expect(files.map(file => file.evaluation.contains[0].contains.length)).toEqual(
        report.site.map(site => site.alerts.length),
      );
    } finally {
      for (const file of files) {
        InspecDataModule.removeFile(file.uniqueId);
      }
    }
  });
});
