// Generated from schemas/zap/zap-report.schema.json.
// Run npm run generate:zap-types. Do not edit manually.

/**
 * Shared schema for ZAP traditional-json and traditional-json-plus reports, including
 * legacy ZAP 2.7 output. Plus extensions are optional. This is a Heimdall-maintained
 * schema, not an official ZAP schema.
 */
export interface ZapReport {
    "@generated":       string;
    "@programName"?:    string;
    "@version":         string;
    afPlanErrors?:      string[];
    afPlanWarns?:       string[];
    created?:           string;
    insights?:          ZapInsight[];
    scriptDiagnostics?: ZapScriptDiagnostics;
    sequences?:         ZapSequence[];
    site:               ZapSite[];
    statistics?:        { [key: string]: number };
    stoppingInsight?:   ZapStoppingInsight;
}

export interface ZapInsight {
    description: string;
    key:         string;
    level:       string;
    reason:      string;
    site:        string;
    statistic:   string;
}

export interface ZapScriptDiagnostics {
    runs: ZapScriptRun[];
}

export interface ZapScriptRun {
    created: string;
    outcome: string;
    scripts: ZapScript[];
    summary: string;
}

export interface ZapScript {
    order:      number;
    scriptName: string;
    scriptType: string;
    steps:      ZapScriptStep[];
}

export interface ZapScriptStep {
    line:            string;
    outputs:         ZapScriptOutput[];
    screenshot?:     string;
    sourceStepIndex: number;
}

export interface ZapScriptOutput {
    kind:    string;
    message: string;
}

export interface ZapSequence {
    name:  string;
    steps: ZapSequenceStep[];
}

export interface ZapSequenceStep {
    alertIds:      number[];
    original:      ZapSequenceMessage;
    pass:          string;
    replay:        ZapSequenceMessage;
    resultDetails: string;
    step:          string;
}

export interface ZapSequenceMessage {
    method:             string;
    "request-body"?:    string;
    "request-header"?:  string;
    "response-body"?:   string;
    "response-header"?: string;
    uri:                string;
}

export interface ZapSite {
    "@host":     string;
    "@name":     string;
    "@port":     string;
    "@ssl":      SSL;
    alerts:      ZapAlert[];
    statistics?: { [key: string]: number };
}

export type SSL = "true" | "false";

export interface ZapAlert {
    alert:      string;
    alertRef?:  string;
    confidence: Confidence;
    /**
     * Reported count; it need not equal the number of exported instances.
     */
    count:      string;
    cweid?:     string;
    desc:       string;
    instances:  ZapInstance[];
    name:       string;
    otherinfo?: string;
    pluginid:   string;
    reference:  string;
    riskcode:   ZapRiskCode;
    riskdesc:   string;
    solution:   string;
    sourceid:   string;
    systemic?:  boolean;
    tags?:      ZapAlertTag[];
    wascid?:    string;
}

export type Confidence = "0" | "1" | "2" | "3" | "4";

export interface ZapInstance {
    attack?:            string;
    evidence?:          string;
    id?:                string;
    method:             string;
    nodeName?:          null | string;
    otherinfo?:         string;
    param?:             string;
    "request-body"?:    string;
    "request-header"?:  string;
    "response-body"?:   string;
    "response-header"?: string;
    uri:                string;
}

export type ZapRiskCode = "0" | "1" | "2" | "3";

export interface ZapAlertTag {
    link: string;
    tag:  string;
}

export interface ZapStoppingInsight {
    description: string;
    key:         string;
    level:       string;
    reason:      string;
    site:        string;
    statistic:   number;
}
