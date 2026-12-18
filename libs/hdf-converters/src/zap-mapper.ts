import {ExecJSON} from 'inspecjs';
import * as _ from 'lodash';
import {version as HeimdallToolsVersion} from '../package.json';
import type {ZapAlert, ZapInstance, ZapReport, ZapSite} from '../types/zap-report';
import {
  BaseConverter,
  ILookupPath,
  MappedTransform,
  buildParseHtmlFunc,
} from './base-converter';
import {CweNistMapping} from './mappings/CweNistMapping';
import {
  DEFAULT_STATIC_CODE_ANALYSIS_NIST_TAGS,
  getCCIsForNISTTags
} from './utils/global';

type ZapSiteReport = Omit<ZapReport, 'site'> & {site: ZapSite | undefined};

type PreparedZapReport = {
  data: ZapSiteReport;
  controlIds: Map<ZapAlert, string>;
};

const CWE_NIST_MAPPING = new CweNistMapping();

let parseHtml: (input: unknown) => string;
let htmlparser: typeof import('htmlparser2');

function filterSite(input: ZapSite[], name?: string) {
  // Choose passed site if provided
  if (name) {
    return input.find(
      (element) => element['@name'] === name
    );
  }
  // Otherwise choose the site with the most alerts
  else {
    return input.reduce((a, b) =>
      a.alerts.length > b.alerts.length
        ? a
        : b
    );
  }
}

function nistTag(cweid: ZapAlert['cweid']): string[] {
  return CWE_NIST_MAPPING.nistFilter(
    [cweid ?? ''],
    DEFAULT_STATIC_CODE_ANALYSIS_NIST_TAGS
  );
}

function prepareZapReport(zapJson: string, name?: string): PreparedZapReport {
  const data: ZapReport = JSON.parse(zapJson);
  const site = filterSite(data.site, name);
  const alerts = site?.alerts ?? [];
  const controlIds = new Map<ZapAlert, string>(
    alerts.map((alert) => [alert, _.get(alert, 'pluginid') ?? ''])
  );
  const duplicateIds = _.chain(Array.from(controlIds.values()))
    .groupBy()
    .pickBy((value) => value.length > 1)
    .keys()
    .value();
  duplicateIds.forEach((id) => {
    let index = 1;
    alerts
      .filter((alert) => controlIds.get(alert) === id)
      .forEach((alert) => {
        controlIds.set(alert, `${id}.${index.toString()}`);
        index++;
      });
  });
  return {data: {...data, site}, controlIds};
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
          transformer: (input: ZapSite['@host']): string => {
            return `OWASP ZAP Scan of Host: ${input}`;
          }
        },
        summary: {
          path: 'site.@host',
          transformer: (input: ZapSite['@host']): string => {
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
                transformer: (cwe: ZapAlert['cweid']) => getCCIsForNISTTags(nistTag(cwe))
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
              transformer: (
                reference: ZapAlert['reference']
              ): ExecJSON.Reference[] => {
                if (typeof reference !== 'string') {
                  return [];
                }

                const document = htmlparser.parseDocument(reference);

                return htmlparser.DomUtils.getElementsByTagName(
                  'p',
                  document.children,
                  true
                )
                  .map((paragraph) =>
                    htmlparser.DomUtils.textContent(paragraph).trim()
                  )
                  .filter(Boolean)
                  .map((url) => ({url}));
              }
            } as unknown as ExecJSON.Reference[],
            source_location: {},
            title: {path: 'name'},
            id: {path: 'pluginid'},
            desc: {path: 'desc', transformer: parseHtml},
            descriptions: [
              {
                data: {path: 'solution', transformer: parseHtml},
                label: 'fix'
              },
              {
                data: {path: 'otherinfo', transformer: parseHtml},
                label: 'additional_information'
              }
            ],
            impact: {
              path: 'riskcode',
              transformer: (input: ZapAlert['riskcode']): number => {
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
                      `Warning: Unrecognized ZAP risk code "${String(input)}"; defaulting to impact 0.5.`
                    );
                    return 0.5;
                }
              }
            },
            code: {
              transformer: (vulnerability: ZapAlert): string =>
                JSON.stringify(vulnerability, null, 2)
            },
            results: [
              {
                path: 'instances',
                status: ExecJSON.ControlResultStatus.Failed,
                code_desc: {
                  transformer: (input: ZapInstance): string => {
                    const text: string[] = [];
                    if (
                      typeof input === 'object' &&
                      input !== null &&
                      !Array.isArray(input)
                    ) {
                      Object.keys(input).forEach((key) => {
                        text.push(
                          `${key.charAt(0).toUpperCase() + key.slice(1)}: ${_.get(input, key)}`
                        );
                      });
                    }
                    return text.join('\n') + '\n';
                  }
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
      transformer: (data: ZapSiteReport): Record<string, unknown> => {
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
  constructor({data, controlIds}: PreparedZapReport, withRaw = false) {
    super(data, false);
    this.withRaw = withRaw;
    // Keep generated HDF IDs separate from the source alert data.
    this.mappings.profiles[0].controls[0].id = {
      transformer: (alert: ZapAlert) => controlIds.get(alert)
    };
  }

  toHdf(): ExecJSON.Execution {
    const original = super.toHdf();
    _.get(original, 'profiles').forEach((profile) => {
      _.get(profile, 'controls').forEach((control) => {
        _.set(
          control,
          'results',
          _.get(control, 'results').filter(function (
            element: ExecJSON.ControlResult,
            index: number,
            self: ExecJSON.ControlResult[]
          ) {
            return index === self.indexOf(element);
          })
        );
      });
    });
    return original;
  }
}

// Preserve the JSON-string constructor for direct mapper callers.
export class ZapMapper extends ZapReportMapper {
  constructor(zapJson: string, name?: string, withRaw = false) {
    super(prepareZapReport(zapJson, name), withRaw);
  }
}

export class ZapResults {
  constructor(readonly zapJson: string, readonly name?: string, readonly withRaw = false) {}

  async toHdf(): Promise<ExecJSON.Execution> {
    parseHtml = await buildParseHtmlFunc();
    htmlparser = await import('htmlparser2');

    const prepared = prepareZapReport(this.zapJson, this.name);
    return new ZapReportMapper(prepared, this.withRaw).toHdf();
  }
}
