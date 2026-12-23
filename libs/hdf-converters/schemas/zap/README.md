# ZAP report schema

This Heimdall-maintained JSON Schema (draft 7) describes `traditional-json` and
`traditional-json-plus`, including the legacy ZAP 2.7 reports in this repository.
Plus fields are optional. Unknown properties are accepted. This is not an official
schema published by ZAP.

The schema is based on ZAP's [traditional JSON documentation](https://www.zaproxy.org/docs/desktop/addons/report-generation/report-traditional-json/),
[JSON Plus documentation](https://www.zaproxy.org/docs/desktop/addons/report-generation/report-traditional-json-plus/),
and these pinned upstream templates and models:

- [Traditional JSON template](https://github.com/zaproxy/zap-extensions/blob/75b1085c932b79d00c3b79cd662889a2799b8110/addOns/reports/src/main/zapHomeFiles/reports/traditional-json/report.json)
- [JSON Plus template](https://github.com/zaproxy/zap-extensions/blob/75b1085c932b79d00c3b79cd662889a2799b8110/addOns/reports/src/main/zapHomeFiles/reports/traditional-json-plus/report.json)
- [Report helper](https://github.com/zaproxy/zap-extensions/blob/75b1085c932b79d00c3b79cd662889a2799b8110/addOns/reports/src/main/java/org/zaproxy/addon/reports/ReportHelper.java)
- [Insight model](https://github.com/zaproxy/zap-extensions/blob/75b1085c932b79d00c3b79cd662889a2799b8110/addOns/insights/src/main/java/org/zaproxy/addon/insights/internal/Insight.java)
- [Script diagnostics model](https://github.com/zaproxy/zap-extensions/blob/75b1085c932b79d00c3b79cd662889a2799b8110/addOns/scripts/src/main/java/org/zaproxy/zap/extension/scripts/report/ScriptRunReportData.java)

Identifiers, severity codes, counts, ports, and SSL flags retain their JSON string
representations. Statistics and sequence alert IDs are numeric. Ordinary insight
statistics are strings; stopping insight statistics are numeric. Plugin IDs need
not be unique, and reported counts need not match exported instance counts.

After installing workspace dependencies, run from `libs/hdf-converters`:

```sh
npm run generate:zap-types
```

Quicktype generates `types/zap-report.ts`; ESLint formats that file using the
existing repository rules. Update the schema and regenerate the types together.
Do not edit the generated file manually. Generation checks a temporary copy and
replaces the target only when formatting finishes without errors or warnings.
A failed run leaves the existing generated types unchanged. Both tools use the existing workspace
versions. The generator uses the same Node 22 TypeScript support as the package's
existing build scripts.

The schema is validated against real reports in `zap_schema.spec.ts`. The mapper
uses the generated types internally and continues to accept a JSON string. It
performs no additional runtime schema validation, so its public API, handling of
unexpected risk codes, and converted HDF output remain unchanged.
