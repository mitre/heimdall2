// The guard against dropped promises in the frontend: npm run lint:promises.
//
// A promise that nobody returns, awaits or catches turns a failure into an
// unhandled rejection. In development it covers the page with an overlay; in
// production nobody sees it. A returned promise reaches Vue.config.errorHandler
// (apps/frontend/src/utilities/error_handling.ts).
//
// These two rules are also part of eslint.config.mjs, but "npm run lint:ci"
// reports without failing. This configuration has only these rules, and fails.
import promise from 'eslint-plugin-promise';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import vueParser from 'vue-eslint-parser';

// Files that still drop promises. Convert a file, then remove it here. Do not
// add a file.
const notYetConverted = [
  'components/cards/controltable/ControlTable.vue',
  'components/generic/LogoutButton.vue',
  'components/global/ExportASFFModal.vue',
  'components/global/ExportCKLModal.vue',
  'components/global/ExportCSVModal.vue',
  'components/global/ExportJson.vue',
  'components/global/ExportSplunkModal.vue',
  'components/global/ExportXCCDFResults.vue',
  'components/global/RegistrationModal.vue',
  'components/global/Sidebar.vue',
  'components/global/UserModal.vue',
  'components/global/admin/Statistics.vue',
  'components/global/admin/UserManagement.vue',
  'components/global/groups/GroupManagement.vue',
  'components/global/sidebaritems/SidebarFileList.vue',
  'components/global/tags/TagRow.vue',
  'components/global/upload_tabs/DatabaseReader.vue',
  'components/global/upload_tabs/EditEvaluationModal.vue',
  'components/global/upload_tabs/FileReader.vue',
  'components/global/upload_tabs/LoadFileList.vue',
  'components/global/upload_tabs/SampleList.vue',
  'components/global/upload_tabs/aws/FileList.vue',
  'components/global/upload_tabs/aws/S3Reader.vue',
  'components/global/upload_tabs/splunk/FileList.vue',
  'router.ts',
  'store/groups.ts',
  'store/report_intake.ts',
  'store/server.ts',
  'views/Base.vue',
  'views/Login.vue',
].map(file => `apps/frontend/src/${file}`);

export default defineConfig([
  { ignores: notYetConverted, name: 'not yet converted' },
  {
    files: ['apps/frontend/src/**/*.{js,mjs,cjs,ts,mts,cts,vue}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        extraFileExtensions: ['.vue'],
        // server.js is in no tsconfig.json.
        projectService: { allowDefaultProject: ['apps/frontend/src/server.js'] },
      },
    },
    // No comment in a source file can switch this guard off.
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' },
    name: 'dropped promises',
    plugins: {
      '@typescript-eslint': tseslint.plugin,
      promise,
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      'promise/catch-or-return': 'error',
    },
  },
  {
    // Only for .vue files: this parser reads any source that starts with "<" as
    // a component.
    files: ['apps/frontend/src/**/*.vue'],
    languageOptions: {
      parser: vueParser,
      parserOptions: { parser: tseslint.parser },
    },
    name: 'dropped promises in components',
  },
]);
