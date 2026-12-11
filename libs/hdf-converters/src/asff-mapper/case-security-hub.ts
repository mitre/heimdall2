import {encode} from 'html-entities';
import * as _ from 'lodash';
import {AwsConfigMapping} from '../mappings/AwsConfigMapping';
const FINDING_STANDARDS_CONTROL_ARN = 'ProductFields.StandardsControlArn';

function correspondingControl(controls: unknown[] | null, finding: unknown) {
  const arn = _.get(finding, FINDING_STANDARDS_CONTROL_ARN);
  return arn
    ? controls?.find((control) => _.get(control, 'StandardsControlArn') === arn)
    : undefined;
}

function securityhubSupportingDocs(standards: string[] | undefined) {
  let controls: null | unknown[];
  try {
    if (Array.isArray(standards)) {
      controls = standards
        .map((standard) => _.get(JSON.parse(standard), 'Controls'))
        .flat();
    } else {
      controls = null;
    }
  } catch (error) {
    throw new Error(
      `Invalid supporting docs for Security Hub:\nException: ${error}`
    );
  }
  const AWS_CONFIG_MAPPING = new AwsConfigMapping();
  return {
    controls,
    awsConfigMapping: AWS_CONFIG_MAPPING
  };
}

function findingId(
  finding: unknown,
  {controls = null}: {controls: unknown[] | null}
) {
  const control = correspondingControl(controls, finding);
  if (control) {
    return encode(_.get(control, 'ControlId'));
  }
  if (_.has(finding, 'ProductFields.ControlId')) {
    // AWS Standards
    return _.get(finding, 'ProductFields.ControlId');
  }
  if (_.has(finding, 'ProductFields.RuleId')) {
    // CIS
    return encode(_.get(finding, 'ProductFields.RuleId'));
  }
  return encode(
    _.get(finding, 'Compliance.SecurityControlId') ||
      (_.get(finding, 'GeneratorId') as unknown as string).split('/').pop()
  );
}

function findingImpact(
  finding: unknown,
  {controls = null}: {controls: unknown[] | null}
) {
  const control = correspondingControl(controls, finding);
  if (control) {
    return _.get(control, 'SeverityRating') as unknown as string;
  }

  // ASFF requires severity. Prefer the label and fall back to the normalized score.
  const label = _.get(finding, 'Severity.Label') as string | undefined;
  // Without standards metadata, Security Hub can label applicable findings as
  // informational. Assign medium impact so they remain applicable in HDF.
  if (label === 'INFORMATIONAL') {
    return 'MEDIUM';
  }
  return label || _.get(finding, 'Severity.Normalized', Number.NaN) / 100;
}

function findingNistTag(
  finding: unknown,
  {awsConfigMapping}: {awsConfigMapping: AwsConfigMapping}
) {
  if (
    _.get(finding, 'ProductFields.RelatedAWSResources:0/type') !==
    'AWS::Config::ConfigRule'
  ) {
    return [];
  }
  return awsConfigMapping.searchNIST([
    _.get(
      finding,
      'ProductFields.RelatedAWSResources:0/name'
    ) as unknown as string
  ]);
}

function findingTitle(
  finding: unknown,
  {controls = null}: {controls: unknown[] | null}
) {
  const control = correspondingControl(controls, finding);
  return encode(control ? _.get(control, 'Title') : _.get(finding, 'Title'));
}

function productName(
  findings: Record<string, unknown> | Record<string, unknown>[]
) {
  // Security Hub uses one product across multiple standards. Use the standard
  // and version in the report name so each benchmark gets its own HDF report.
  const finding = Array.isArray(findings) ? findings[0] : findings;
  const arn = _.get(finding, FINDING_STANDARDS_CONTROL_ARN) as string | undefined;
  if (!arn) {
    return 'AWS Security Hub';
  }

  const arnParts = arn.split('/');
  const standard = arnParts.slice(-4)[0].replaceAll('-', ' ');
  const findingType = (_.get(finding, 'Types[0]') as string)
    .split('/')
    .slice(-1)[0]
    .replaceAll('-', ' ');
  const standardName =
    findingType.toLowerCase() === standard.toLowerCase()
      ? findingType
      : standard
          .split(/\s+/)
          .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
          .join(' ');
  return encode(`${standardName} v${arnParts.slice(-2)[0]}`);
}

function filename(
  findingInfo: [Record<string, unknown>, Record<string, unknown>[]]
) {
  return `${productName(findingInfo[0])}.json`;
}

export function getSecurityHub(): Record<string, (...inputs: any) => any> {
  return {
    securityhubSupportingDocs,
    findingId,
    findingImpact,
    findingNistTag,
    findingTitle,
    productName,
    filename
  };
}
