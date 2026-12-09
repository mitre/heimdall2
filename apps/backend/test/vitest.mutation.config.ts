import { defineConfig, mergeConfig } from 'vitest/config';
import base from '../vitest.config';

// The vitest configuration of the mutation tests (stryker.config.json, npm
// run test:mutation): the configuration of the backend, with the specs
// limited to those that test the mutated files directly. The specs of other
// modules also import these files through the application; they use the
// database and take minutes, and the first run of the tool has a time limit.
// The testFiles option of the tool was measured for this and is not used:
// with it, six mutants of values that are set when a file is loaded survived,
// and the same specs kill them through this configuration.
//
// What stryker.config.json cannot say itself:
// - No type checker. A checker drops every mutant that does not compile, and
//   a mutant that removes a check of data from outside (typed as unknown)
//   does not compile. Those are the mutants that matter here.
// - Not mutated until the cards that replace them (heimdall2-lmnv.79 and
//   .80): google.strategy.ts, okta.strategy.ts and oidc.strategy.ts.
//
// The time limit of a test is short here. With some mutants a login never
// gets its answer and the test waits. The tool ends a run that takes longer
// than five seconds more than the tests need, and reports a timeout with no
// test named. With this limit the test that waits fails first, and the
// report names it.
export default mergeConfig(
  base,
  defineConfig({
    test: {
      include: [
        'src/authn/**/*.spec.ts',
        'src/config/session_secret.spec.ts',
        'src/main.spec.ts',
      ],
      testTimeout: 3000,
    },
  }),
);
