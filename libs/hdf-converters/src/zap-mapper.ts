import * as htmlparser from 'htmlparser2';
import {ExecJSON} from 'inspecjs';
import * as _ from 'lodash';
import {version as HeimdallToolsVersion} from '../package.json';
import {
  BaseConverter,
  ILookupPath,
  MappedTransform,
} from './base-converter';
import {CweNistMapping} from './mappings/CweNistMapping';
import {
  DEFAULT_STATIC_CODE_ANALYSIS_NIST_TAGS,
  getCCIsForNISTTags
} from './utils/global';

type PreparedZapReport = {
  controlIds: Map<ZapAlert, string>;
  data: ZapSiteReport;
};

type ZapAlert = Record<string, unknown> & { pluginid?: string };

type ZapReport = Record<string, unknown> & { site: ZapSite[] };

type ZapSite = Record<string, unknown> & {
  '@host': string;
  '@name': string;
  alerts: ZapAlert[];
};

type ZapSiteReport = Omit<ZapReport, 'site'> & { site: undefined | ZapSite };

const CWE_NIST_MAPPING = new CweNistMapping();

function filterSite<T>(input: Array<T>, name?: string) {
  // Choose passed site if provided
  if (name) {
    return input.find(
      (element) => (_.get(element, '@name') as unknown as string) === name
    );
  }
  // Otherwise choose the site with the most alerts
  else {
    return input.reduce((a, b) =>
      (_.get(a, 'alerts') as unknown as Record<string, unknown>[]).length >
      (_.get(b, 'alerts') as unknown as Record<string, unknown>[]).length
        ? a
        : b
    );
  }
}

function nistTag(cweid: string): string[] {
  return CWE_NIST_MAPPING.nistFilter(
    [cweid],
    DEFAULT_STATIC_CODE_ANALYSIS_NIST_TAGS
  );
}

function parseHtml(input: unknown): string {
  return typeof input === 'string'
    ? htmlparser.DomUtils.textContent(htmlparser.parseDocument(input))
    : '';
}

function prepareZapReport(
  data: ZapReport,
  site: undefined | ZapSite,
): PreparedZapReport {
  const alerts = site?.alerts ?? [];
  const controlIds = new Map<ZapAlert, string>(
    alerts.map(alert => [alert, _.get(alert, 'pluginid') ?? '']),
  );
  const duplicateIds = _.chain(controlIds.values())
    .toArray()
    .groupBy()
    .pickBy((value) => value.length > 1)
    .keys()
    .value();
  duplicateIds.forEach((id) => {
    let index = 1;
    // Snapshot matching alerts before changing their IDs.
    const matchingAlerts = alerts.filter(
      alert => controlIds.get(alert) === id,
    );
    matchingAlerts.forEach((alert) => {
      controlIds.set(alert, `${id}.${index.toString()}`);
      index++;
    });
  });
  return { controlIds, data: { ...data, site } };
}

class ZapReportMapper extends BaseConverter {
  withRaw: boolean;

  mappings: MappedTransform<
    ExecJSON.Execution & {passthrough: unknown},
    ILookupPath
  > = {
    platform: {
      name: 'Heimdall Tools',
      release: HeimdallToolsVersion
    },
    version: HeimdallToolsVersion,
    statistics: {},
    profiles: [
      {
        name: 'OWASP ZAP Scan',
        version: {path: '@version'},
        title: {
          path: 'site.@host',
          transformer: (input: unknown): string => {
            return `OWASP ZAP Scan of Host: ${input}`;
          }
        },
        summary: {
          path: 'site.@host',
          transformer: (input: unknown): string => {
            return `OWASP ZAP Scan of Host: ${input}`;
          }
        },
        supports: [],
        attributes: [],
        groups: [],
        status: 'loaded',
        controls: [
          {
            path: 'site.alerts',
            tags: {
              cci: {
                path: 'cweid',
                transformer: (cwe: string) => getCCIsForNISTTags(nistTag(cwe))
              },
              nist: {path: 'cweid', transformer: nistTag},
              cweid: {path: 'cweid'},
              wascid: {path: 'wascid'},
              sourceid: {path: 'sourceid'},
              confidence: {path: 'confidence'},
              riskdesc: {path: 'riskdesc'},
              riskcode: {path: 'riskcode'}
            },
            refs: {
              path: 'reference',
              transformer: (reference: unknown): ExecJSON.Reference[] => {
                if (typeof reference !== 'string') {
                  return [];
                }

                const document = htmlparser.parseDocument(reference);

                return htmlparser.DomUtils.getElementsByTagName(
                  'p',
                  document.children,
                  true,
                )
                  .map(paragraph => htmlparser.DomUtils.textContent(paragraph).trim())
                  .filter(Boolean)
                  .map(url => ({ url }));
              },
            } as unknown as ExecJSON.Reference[],
            source_location: {},
            title: {path: 'name'},
            id: {path: 'pluginid'},
            desc: {path: 'desc', transformer: parseHtml},
            descriptions: [
              {
                data: { path: 'solution', transformer: parseHtml },
                label: 'fix',
              },
              {
                data: { path: 'otherinfo', transformer: parseHtml },
                label: 'additional_information',
              }
            ],
            impact: {
              path: 'riskcode',
              transformer: (input: unknown): number => {
                switch (input) {
                  case '0':
                    return 0;
                  case '1':
                    return 0.3;
                  case '2':
                    return 0.5;
                  case '3':
                    return 0.7;
                  default:
                    console.error(
                      `Warning: Unrecognized ZAP risk code "${String(input)}"; defaulting to impact 0.5.`,
                    );
                    return 0.5;
                }
              },
            },
            code: {
              transformer: (vulnerability: Record<string, unknown>): string =>
                JSON.stringify(vulnerability, null, 2)
            },
            results: [
              {
                path: 'instances',
                status: ExecJSON.ControlResultStatus.Failed,
                code_desc: {
                  transformer: (input: unknown): string => {
                    const text: string[] = [];
                    if (
                      typeof input === 'object'
                      && input !== null
                      && !Array.isArray(input)
                    ) {
                      Object.keys(input).forEach((key) => {
                        text.push(
                          `${key.charAt(0).toUpperCase() + key.slice(1)}: ${_.get(input, key)}`,
                        );
                      });
                    }
                    return text.join('\n') + '\n';
                  },
                },
                start_time: {path: '$.@generated'}
              }
            ]
          }
        ],
        sha256: ''
      }
    ],
    passthrough: {
      transformer: (data: Record<string, unknown>): Record<string, unknown> => {
        return {
          auxiliary_data: [
            {
              name: 'OWASP ZAP',
              data: _.pick(data, ['site.@port', 'site.@ssl', 'insights'])
            }
          ],
          ...(this.withRaw && {raw: data})
        };
      }
    }
  };

  constructor({ controlIds, data }: PreparedZapReport, shouldIncludeRaw = false) {
    super(data, false);
    this.withRaw = shouldIncludeRaw;
    // Keep generated HDF IDs separate from the source alert data.
    this.mappings.profiles[0].controls[0].id = { transformer: (alert: ZapAlert) => controlIds.get(alert) };
  }
}

// Preserve the JSON-string constructor for direct mapper callers.
export class ZapMapper extends ZapReportMapper {
  constructor(zapJson: string, name?: string, withRaw = false) {
    const data: ZapReport = JSON.parse(zapJson);
    super(prepareZapReport(data, filterSite(data.site, name)), withRaw);
  }
}

export class ZapResults {
  constructor(readonly zapJson: string, readonly name?: string, readonly withRaw = false) {}

  toHdf(): Promise<ExecJSON.Execution> {
    return new Promise((resolve) => {
      const data: ZapReport = JSON.parse(this.zapJson);
      const prepared = prepareZapReport(data, filterSite(data.site, this.name));
      resolve(new ZapReportMapper(prepared, this.withRaw).toHdf());
    });
  }

  toHdfs(): Promise<ExecJSON.Execution[]> {
    return new Promise((resolve) => {
      const data: ZapReport = JSON.parse(this.zapJson);
      let sites = data.site;
      if (this.name) {
        const site = filterSite(sites, this.name);
        if (!site) {
          throw new Error(`ZAP report does not contain site "${this.name}".`);
        }
        sites = [site];
      }

      const results = sites.map((site) => {
        const mapper = new ZapReportMapper(
          prepareZapReport(data, site),
          this.withRaw,
        );
        mapper.mappings.platform.target_id = site['@name'];
        return mapper.toHdf();
      });
      resolve(results);
    });
  }
}
