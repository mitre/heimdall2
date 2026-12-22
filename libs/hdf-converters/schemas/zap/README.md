# ZAP JSON report schema

`zap-report.schema.json` is a Heimdall-maintained JSON Schema (draft 7) for
`traditional-json` and `traditional-json-plus`. It covers the existing ZAP 2.7
fixtures and captured ZAP 2.17.1 reports. It is derived from upstream templates;
it is not an official schema published by ZAP.

## Sources

The field definitions and optional sections were checked against these pinned
upstream sources at commit `75b1085c932b79d00c3b79cd662889a2799b8110`:

- [Traditional JSON template](https://github.com/zaproxy/zap-extensions/blob/75b1085c932b79d00c3b79cd662889a2799b8110/addOns/reports/src/main/zapHomeFiles/reports/traditional-json/report.json)
- [Traditional JSON Plus template](https://github.com/zaproxy/zap-extensions/blob/75b1085c932b79d00c3b79cd662889a2799b8110/addOns/reports/src/main/zapHomeFiles/reports/traditional-json-plus/report.json)
- [Report helper](https://github.com/zaproxy/zap-extensions/blob/75b1085c932b79d00c3b79cd662889a2799b8110/addOns/reports/src/main/java/org/zaproxy/addon/reports/ReportHelper.java)
- [Insight model](https://github.com/zaproxy/zap-extensions/blob/75b1085c932b79d00c3b79cd662889a2799b8110/addOns/insights/src/main/java/org/zaproxy/addon/insights/internal/Insight.java)
- [Script diagnostics model](https://github.com/zaproxy/zap-extensions/blob/75b1085c932b79d00c3b79cd662889a2799b8110/addOns/scripts/src/main/java/org/zaproxy/zap/extension/scripts/report/ScriptRunReportData.java)

ZAP also documents the [standard report](https://www.zaproxy.org/docs/desktop/addons/report-generation/report-traditional-json/)
and [Plus report](https://www.zaproxy.org/docs/desktop/addons/report-generation/report-traditional-json-plus/).

## Compatibility

One shared schema models the common structure and optional Plus fields: HTTP
request/response strings, tag arrays, site/global statistics, sequence messages,
and automation errors/warnings. Insights and script diagnostics are optional.
Fields absent from legacy fixtures, including alert references and some CWE/WASC
and instance fields, remain optional.

Identifiers, severity codes, counts, ports, and SSL flags retain their JSON
string representations. Statistics and sequence alert IDs are numeric. Regular
insight statistics are strings; a stopping insight carries a numeric statistic. Plugin
IDs need not be unique, and a reported count need not equal the number of
exported instances. Unknown extension properties are allowed.

Schema validation runs in tests. The mapper continues to accept a JSON string
and uses the generated types internally; it does not add runtime schema
validation or change the public constructors, return types, site-selection
behavior, or warning/fallback for unexpected risk codes. Type annotations alone
do not validate untrusted input.

## Generate types

From `libs/hdf-converters`, after installing workspace dependencies:

```sh
npm run generate:zap-types
npm run check:zap-types
```

Quicktype generates `types/zap-report.ts` from the schema, and ESLint formats the
output using the repository configuration. The check command compares that output
with the checked-in file without rewriting it.
Update the schema and regenerate types together; do not edit generated types by
hand. Existing Quicktype and Ajv versions from the workspace lockfile are reused.

From the repository root, `npm run lint:zap` runs strict lint on the ZAP source,
generator, generated types, and regression tests. It returns a failing exit status
when lint finds errors or warnings.
The lint workflow runs this strict check and verifies that generated types are up
to date before running the repository-wide lint command.
