import {ExecJSON} from 'inspecjs';
import _ from 'lodash';
import {IFindingASFF} from '../src/converters-from-hdf/asff/asff-types';
import {ExecJSONProfile} from 'inspecjs/src/generated_parsers/v_1_0/exec-json';
import {version as hdfConvertersVersion} from '../package.json';

export function omitVersions(
  input: Omit<Partial<ExecJSON.Execution>, 'profiles'> & {
    profiles?: Partial<ExecJSONProfile>[];
  },
  {keepProfileVersion = false} = {}
): Omit<Partial<ExecJSON.Execution>, 'profiles'> & {
  profiles?: Partial<ExecJSONProfile>[];
} {
  const output = _.omit(input, ['version', 'platform.release']);

  const profileFields = keepProfileVersion ? ['sha256'] : ['sha256', 'version'];
  output.profiles = _.map(output.profiles, (profile) => _.omit(profile, profileFields));

  return output;
}

export function omitConverterVersions(execution: ExecJSON.Execution) {
  return omitVersions(execution, {keepProfileVersion: true});
}

export function omitHDFTitle(
  input: Omit<Partial<ExecJSON.Execution>, 'profiles'> & {
    profiles?: Partial<ExecJSONProfile>[];
  }
): Omit<Partial<ExecJSON.Execution>, 'profiles'> & {
  profiles?: Partial<ExecJSONProfile>[];
} {
  input.profiles = _.map(input.profiles, (profile) => {
    return _.omit(profile, ['title']);
  });

  return input;
}

export function omitHDFTimes(
  input: Omit<Partial<ExecJSON.Execution>, 'profiles'> & {
    profiles?: Partial<ExecJSONProfile>[];
  }
) {
  return {
    ...input,
    profiles: input.profiles?.map((profile) => {
      return {
        ...profile,
        controls: profile.controls?.map((control) => {
          return {
            ...control,
            attestation_data: _.omit(control.attestation_data, 'updated'),
            results: control.results.map((result) => {
              return {
                ..._.omit(result, 'start_time'),
                message: result.message?.replace(/Updated:.*\n/g, '')
              };
            })
          };
        })
      };
    })
  };
}

export function omitRuleDescs(
  input: Omit<Partial<ExecJSON.Execution>, 'profiles'> & {
    profiles?: Partial<ExecJSONProfile>[];
  }
): Omit<Partial<ExecJSON.Execution>, 'profiles'> & {
  profiles?: Partial<ExecJSONProfile>[];
} {
  return {
    ...input,
    profiles: input.profiles?.map((profile) => ({
      ...profile,
      controls: profile.controls?.map((control) => _.omit(control, 'desc'))
    }))
  };
}

export function controlsHaveDescs(hdf: ExecJSON.Execution): boolean {
  return hdf.profiles
    .flatMap((profile) => profile.controls)
    .every((control) => _.isString(control.desc) && _.trim(control.desc).length > 0);
}

// Profile information title contains a changing value
export function omitASFFTitle(
  input: Partial<IFindingASFF>[]
): Partial<IFindingASFF>[] {
  return input.map((finding) => _.omit(finding, 'Title'));
}

export function omitASFFTimes(
  input: Partial<IFindingASFF>[]
): Partial<IFindingASFF>[] {
  return input.map((finding) => _.omit(finding, ['UpdatedAt', 'CreatedAt']));
}

export function omitASFFVersions(
  input: Partial<IFindingASFF>[]
): Partial<IFindingASFF>[] {
  return input.map((finding) => {
    if (_.has(finding, 'FindingProviderFields.Types')) {
      const typesArray = _.reject(
        _.get(finding, 'FindingProviderFields.Types') as unknown as string[],
        (type) => _.startsWith(type, 'MITRE/SAF/')
      );
      _.set(finding, 'FindingProviderFields.Types', typesArray);
    }
    return finding;
  });
}

// replaces the version in the checklist file with the
// actual hdf-converters version
export function replaceCKLVersion(input: string): string {
  return input.replace(
    /(?<=<!--Heimdall Version :: )\S+(?=-->)/,
    hdfConvertersVersion
  );
}

// replaces the version in the checklist file with the
// actual hdf-converters version
export function replaceXCCDFVersion(input: string): string {
  return input.replace(
    /(?<=<version>)\S+(?=<\/version>)/,
    hdfConvertersVersion
  );
}

export function omitHTMLStyleTag(input: string): string {
  return input.replace(/(<style>)[\s\S]*?(<\/style>)/, "$1$2");
}
