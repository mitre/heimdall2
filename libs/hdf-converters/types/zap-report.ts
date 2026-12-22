// Generated from schemas/zap/zap-report.schema.json.
// Run npm run generate:zap-types. Do not edit manually.

export type Confidence = '0' | '1' | '2' | '3' | '4';

export type SSL = 'false' | 'true';

export type ZapAlert = {
  alert: string;
  alertRef?: string;
  confidence: Confidence;
  /**
     * Reported count; it need not equal the number of exported instances.
     */
  count: string;
  cweid?: string;
  desc: string;
  instances: ZapInstance[];
  name: string;
  otherinfo?: string;
  pluginid: string;
  reference: string;
  riskcode: ZapRiskCode;
  riskdesc: string;
  solution: string;
  sourceid: string;
  systemic?: boolean;
  tags?: ZapAlertTag[];
  wascid?: string;
};

export type ZapAlertTag = {
  link: string;
  tag: string;
};

export type ZapInsight = {
  description: string;
  key: string;
  level: string;
  reason: string;
  site: string;
  statistic: string;
};

export type ZapInstance = {
  attack?: string;
  evidence?: string;
  id?: string;
  method: string;
  nodeName?: null | string;
  otherinfo?: string;
  param?: string;
  'request-body'?: string;
  'request-header'?: string;
  'response-body'?: string;
  'response-header'?: string;
  uri: string;
};

/**
 * Shared schema for ZAP traditional-json and traditional-json-plus reports, including
 * legacy ZAP 2.7 output. Plus extensions are optional. This is a Heimdall-maintained
 * schema, not an official ZAP schema.
 */
export type ZapReport = {
  '@generated': string;
  '@programName'?: string;
  '@version': string;
  afPlanErrors?: string[];
  afPlanWarns?: string[];
  created?: string;
  insights?: ZapInsight[];
  scriptDiagnostics?: ZapScriptDiagnostics;
  sequences?: ZapSequence[];
  site: ZapSite[];
  statistics?: Record<string, number>;
  stoppingInsight?: ZapStoppingInsight;
};

export type ZapRiskCode = '0' | '1' | '2' | '3';

export type ZapScript = {
  order: number;
  scriptName: string;
  scriptType: string;
  steps: ZapScriptStep[];
};

export type ZapScriptDiagnostics = { runs: ZapScriptRun[] };

export type ZapScriptOutput = {
  kind: string;
  message: string;
};

export type ZapScriptRun = {
  created: string;
  outcome: string;
  scripts: ZapScript[];
  summary: string;
};

export type ZapScriptStep = {
  line: string;
  outputs: ZapScriptOutput[];
  screenshot?: string;
  sourceStepIndex: number;
};

export type ZapSequence = {
  name: string;
  steps: ZapSequenceStep[];
};

export type ZapSequenceMessage = {
  method: string;
  'request-body'?: string;
  'request-header'?: string;
  'response-body'?: string;
  'response-header'?: string;
  uri: string;
};

export type ZapSequenceStep = {
  alertIds: number[];
  original: ZapSequenceMessage;
  pass: string;
  replay: ZapSequenceMessage;
  resultDetails: string;
  step: string;
};

export type ZapSite = {
  '@host': string;
  '@name': string;
  '@port': string;
  '@ssl': SSL;
  alerts: ZapAlert[];
  statistics?: Record<string, number>;
};

export type ZapStoppingInsight = {
  description: string;
  key: string;
  level: string;
  reason: string;
  site: string;
  statistic: number;
};
