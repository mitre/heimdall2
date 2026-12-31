import {
  CREATE_USER_DTO_TEST_OBJ,
  LOGIN_AUTHENTICATION,
} from '../../apps/backend/test/constants/users-test.constant';
import Sidebar from '../support/components/Sidebar';
import UploadModal from '../support/components/UploadModal';
import DatabaseQueryHelper, { readDatabaseQuery } from '../support/helpers/DatabaseQueryHelper';
import DatabasePage from '../support/pages/DatabasePage';
import DatabasePageVerifier from '../support/verifiers/DatabasePageVerifier';
import ToastVerifier from '../support/verifiers/ToastVerifier';

context('Database query management', () => {
  const uploadModal = new UploadModal();
  const databasePage = new DatabasePage();
  const databasePageVerifier = new DatabasePageVerifier();
  const sidebar = new Sidebar();
  const toastVerifier = new ToastVerifier();
  const sample = 'Acme Overlay Example';

  function login(): void {
    // The existing global support hook clears test users before every test.
    cy.viewport(1440, 900);
    cy.register(CREATE_USER_DTO_TEST_OBJ);
    cy.visit('/login');
    cy.login(LOGIN_AUTHENTICATION);
    cy.get('#hide-snackbar').click();
  }

  describe('Live database search', () => {
    beforeEach(() => {
      login();
      uploadModal.loadSample(sample);
      sidebar.save(sample);
      toastVerifier.toastTextContains('File saved successfully');
      sidebar.close(sample);
      cy.intercept({ method: 'GET', pathname: '**/evaluations' }, (request) => {
        if (new URL(request.url).searchParams.has('limit')) {
          request.alias = 'liveDatabaseList';
        }
      });
      uploadModal.activate();
      uploadModal.switchToTab('database');
      databasePage.waitUntilReady();
      cy.wait('@liveDatabaseList');
    });

    it('finds a real saved evaluation and clears the applied search (RG-001, QM-002)', () => {
      databasePage.setAttribute('file name', 'Acme');
      databasePage.search();
      cy.wait('@liveDatabaseList').then((interception) => {
        const query = readDatabaseQuery(interception.request.url);
        expect(query).to.deep.include({
          offset: 0,
          operator: 'OR',
          searchFields: ['(Acme)', '()', '()'],
          useClause: true,
        });
      });
      databasePageVerifier.verifyRows([sample]);
      databasePage.setAttribute('file name', 'nonexistent-evaluation');
      databasePage.search();
      cy.wait('@liveDatabaseList');
      databasePageVerifier.verifyEmpty();
      databasePage.clearAttribute('file name');
      cy.wait('@liveDatabaseList').then((interception) => {
        expect(readDatabaseQuery(interception.request.url).useClause).to.be.false;
      });
      databasePageVerifier.verifyRows([sample]);
    });

    it('finds a real saved evaluation using the inclusive upload date (DR5-001)', () => {
      const today = new Date();
      const localStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
      const localEnd = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
      databasePage.selectFilterCriteria('Date Range');
      databasePage.selectDateDay('Start', today.getDate());
      databasePage.selectDateDay('End', today.getDate());
      databasePage.search('dateRange');
      cy.wait('@liveDatabaseList').then((interception) => {
        expect(readDatabaseQuery(interception.request.url)).to.deep.include({
          createdAtBefore: localEnd.toISOString(),
          createdAtFrom: localStart.toISOString(),
          offset: 0,
          useClause: false,
        });
        expect(interception.response?.statusCode).to.equal(200);
        expect(interception.response?.body.totalCount).to.equal(1);
      });
      databasePageVerifier.verifyRows([sample]);
      databasePage.clearDates();
      cy.wait('@liveDatabaseList').then((interception) => {
        expect(readDatabaseQuery(interception.request.url).createdAtFrom).to.be.undefined;
      });
      databasePageVerifier.verifyRows([sample]);
    });

    it('refreshes the applied query after editing an actual evaluation (QM-016)', () => {
      databasePage.setAttribute('file name', 'Acme');
      databasePage.search();
      cy.wait('@liveDatabaseList');
      databasePageVerifier.verifyRows([sample]);

      databasePage.updateResultName(sample, 'Renamed Evaluation');
      cy.wait('@liveDatabaseList').then((interception) => {
        const query = readDatabaseQuery(interception.request.url);
        expect(query.useClause).to.be.true;
        expect(query.searchFields[0]).to.equal('(Acme)');
      });
      databasePageVerifier.verifyEmpty();
      databasePage.clearAttribute('file name');
      cy.wait('@liveDatabaseList');
      databasePageVerifier.verifyRows(['Renamed Evaluation']);
    });

    it('refreshes the applied query after deleting an actual evaluation (QM-019)', () => {
      databasePage.setAttribute('file name', 'Acme');
      databasePage.search();
      cy.wait('@liveDatabaseList');
      databasePage.deleteResult(sample);
      cy.wait('@liveDatabaseList').then((interception) => {
        expect(readDatabaseQuery(interception.request.url).searchFields[0])
          .to.equal('(Acme)');
      });
      databasePageVerifier.verifyEmpty();
    });
  });

  describe('Controlled frontend query and pagination behavior', () => {
    let helper: DatabaseQueryHelper;

    beforeEach(() => {
      // A large deterministic response avoids uploading hundreds of scans.
      // Only paginated GET /evaluations is stubbed; real authentication runs.
      helper = new DatabaseQueryHelper(275);
      helper.intercept();
      login();
      uploadModal.switchToTab('database');
      helper.expectRequest({
        offset: 0,
        limit: 10,
        order: ['createdAt', 'DESC'],
        useClause: false,
      });
      databasePage.waitUntilReady();
      verifyWindow(0, 10, 1, 28);
    });

    function verifyWindow(
      offset: number,
      limit: number,
      page: number,
      pageCount: number,
    ): void {
      databasePage.waitUntilReady();
      cy.then(() => {
        databasePageVerifier.verifyRows(helper.filenames(offset, limit));
      });
      databasePageVerifier.verifyPage(page, pageCount);
    }

    it('loads once and switches mutually exclusive modes without extra GETs (QM-001, QM-013)', () => {
      cy.get('[data-cy=fileAttributesFilter]').should('be.visible');
      cy.get('[data-cy=dateRangeFilter]').should('not.exist');
      databasePage.selectFilterCriteria('Date Range');
      cy.get('[data-cy=dateRangeFilter]').should('be.visible');
      cy.get('[data-cy=fileAttributesFilter]').should('not.exist');
      cy.get('[data-cy=dateRangeSearch]').should('be.disabled');
      databasePage.selectFilterCriteria('File Attributes');
      cy.get('[data-cy=fileAttributesFilter]').should('be.visible');
      cy.get('[data-cy=dateRangeFilter]').should('not.exist');
      verifyWindow(0, 10, 1, 28);
      helper.expectNoAdditionalRequests(1);
    });

    it('retains attribute drafts and AND/OR while removing the applied filter (QM-002, QM-012)', () => {
      databasePage.setAttribute('file name', 'Windows, Linux');
      databasePage.setAttribute('group name', 'Ops, Audit');
      databasePage.setAttribute('tag name', 'Critical');
      databasePage.selectLogicOperator('AND');
      databasePage.search();
      helper.expectRequest({
        offset: 0,
        operator: 'AND',
        searchFields: ['(Windows|Linux)', '(Ops|Audit)', '(Critical)'],
        useClause: true,
      });
      databasePageVerifier.verifyEmpty();
      databasePage.selectFilterCriteria('Date Range');
      helper.expectRequest({ offset: 0, useClause: false });
      verifyWindow(0, 10, 1, 28);
      databasePage.selectFilterCriteria('File Attributes');
      databasePage.attributeField('file name').should('have.value', 'Windows, Linux');
      databasePage.attributeField('group name').should('have.value', 'Ops, Audit');
      databasePage.attributeField('tag name').should('have.value', 'Critical');
      cy.get('[data-cy=fileAttributesFilter] input[value=AND]').should('be.checked');
      helper.expectNoAdditionalRequests(3);
      databasePage.selectLogicOperator('OR');
      databasePage.search();
      helper.expectRequest({ operator: 'OR', useClause: true });
      verifyWindow(0, 10, 1, 28);
    });

    it('retains the applied snapshot through paging and applies drafts only on Search (QM-003, QM-004, QM-007)', () => {
      databasePage.setAttribute('file name', 'Windows');
      databasePage.search();
      helper.expectRequest({ searchFields: ['(Windows)', '()', '()'], useClause: true });
      verifyWindow(0, 10, 1, 14);

      databasePage.setAttribute('file name', 'Linux');
      databasePage.nextPage();
      helper.expectRequest({ offset: 10, searchFields: ['(Windows)', '()', '()'] });
      verifyWindow(10, 10, 2, 14);

      databasePage.search();
      helper.expectRequest({ offset: 0, searchFields: ['(Linux)', '()', '()'] });
      verifyWindow(0, 10, 1, 14);
    });

    it('retains filter when sorting columns and clears stale cache (QM-005, QM-006, PO-011)', () => {
      databasePage.setAttribute('file name', 'Windows');
      databasePage.search();
      helper.expectRequest({ useClause: true });
      databasePage.changePageSize(50);
      helper.expectRequest({ limit: 50, useClause: true });
      databasePage.changePageSize(10);
      databasePageVerifier.verifyPage(1, 14);
      helper.expectNoAdditionalRequests(3);

      databasePage.sortBy('FILENAME');
      helper.expectRequest({ offset: 0, order: ['filename', 'ASC'], useClause: true });
      verifyWindow(0, 10, 1, 14);
      databasePage.sortBy('FILENAME');
      helper.expectRequest({ order: ['filename', 'DESC'], useClause: true });
      verifyWindow(0, 10, 1, 14);
      databasePage.sortBy('GROUPS');
      helper.expectRequest({ order: ['groups', 'name', 'ASC'], useClause: true });
      databasePage.sortBy('TAGS');
      helper.expectRequest({ order: ['evaluationTags', 'value', 'ASC'], useClause: true });
      databasePage.sortBy('UPLOADED');
      helper.expectRequest({ order: ['createdAt', 'ASC'], useClause: true });
    });

    it('validates dates, applies an inclusive range and retains drafts (DR5-002)', () => {
      // Freeze Date only, not timers. Use local midnight for fixture boundaries.
      cy.clock(new Date(2025, 5, 15, 12).getTime(), ['Date']);
      const from = new Date(2025, 5, 12).toISOString();
      const before = new Date(2025, 5, 13).toISOString();
      cy.then(() => {
        // Twenty-five matching records and one exact exclusive upper boundary.
        helper.records.slice(0, 25).forEach((record, index) => {
          record.createdAt = new Date(new Date(from).getTime() + index * 1000).toISOString();
        });
        helper.records[25].createdAt = before;
      });
      databasePage.selectFilterCriteria('Date Range');
      cy.get('[data-cy=dateRangeSearch]').should('be.disabled');
      databasePage.selectDateDay('Start', 12);
      databasePage.dateField('Start').should('have.value', '06-12-2025');
      cy.get('[data-cy=dateRangeSearch]').should('be.disabled');
      databasePage.selectDateDay('End', 10);
      cy.get('[data-cy=dateRangeSearch]').should('be.disabled');
      databasePage.selectDateDay('End', 12);
      cy.get('[data-cy=dateRangeSearch]').should('not.be.disabled');
      helper.expectNoAdditionalRequests(1);
      databasePage.search('dateRange');
      helper.expectRequest({ createdAtFrom: from, createdAtBefore: before, offset: 0, useClause: false });
      verifyWindow(0, 10, 1, 3);
      cy.get('[data-cy=dateRangeStatus]').should('contain', 'Applied date range');

      databasePage.selectDateDay('End', 13);
      helper.expectNoAdditionalRequests(2);
      databasePage.nextPage();
      helper.expectRequest({ createdAtFrom: from, createdAtBefore: before, offset: 10 });
      verifyWindow(10, 10, 2, 3);
      databasePage.sortBy('FILENAME');
      helper.expectRequest({ createdAtFrom: from, createdAtBefore: before, offset: 0, order: ['filename', 'ASC'] });
      verifyWindow(0, 10, 1, 3);
      databasePage.search('dateRange');
      helper.expectRequest({ createdAtFrom: from, createdAtBefore: new Date(2025, 5, 14).toISOString(), offset: 0 });
      verifyWindow(0, 10, 1, 3);

      databasePage.selectFilterCriteria('File Attributes');
      helper.expectRequest({ createdAtFrom: undefined, createdAtBefore: undefined });
      databasePage.selectFilterCriteria('Date Range');
      databasePage.dateField('Start').should('have.value', '06-12-2025');
      databasePage.dateField('End').should('have.value', '06-13-2025');
      cy.get('[data-cy=dateRangeStatus]').should('not.contain', 'Applied date range');
      helper.expectNoAdditionalRequests(6);
      databasePage.search('dateRange');
      helper.expectRequest({ createdAtFrom: from });
      databasePage.clearDates();
      helper.expectRequest({ createdAtFrom: undefined, createdAtBefore: undefined, offset: 0 });
      databasePage.dateField('Start').should('have.value', '');
      databasePage.dateField('End').should('have.value', '');
      cy.get('[data-cy=dateRangeSearch]').should('be.disabled');
      verifyWindow(0, 10, 1, 28);
      helper.expectNoAdditionalRequests(8);
    });

    it('shrinks and regrows the cached page before querying a larger window (PO-001, PO-002, PO-003)', () => {
      databasePage.changePageSize(250);
      helper.expectRequest({ offset: 0, limit: 250 });
      verifyWindow(0, 250, 1, 2);
      databasePage.changePageSize(50);
      verifyWindow(0, 50, 1, 6);
      databasePage.changePageSize(10);
      verifyWindow(0, 10, 1, 28);
      databasePage.changePageSize(250);
      verifyWindow(0, 250, 1, 2);
      helper.expectNoAdditionalRequests(2);
      databasePage.changePageSize(500);
      helper.expectRequest({ offset: 0, limit: 500 });
      verifyWindow(0, 500, 1, 1);
      helper.expectNoAdditionalRequests(3);
    });

    it('preserves record position on a later page when shrinking and expanding (PO-004, PO-005)', () => {
      databasePage.changePageSize(50);
      helper.expectRequest({ offset: 0, limit: 50 });
      databasePage.nextPage();
      helper.expectRequest({ offset: 50, limit: 50 });
      databasePage.nextPage();
      helper.expectRequest({ offset: 100, limit: 50 });
      verifyWindow(100, 50, 3, 6);

      databasePage.changePageSize(10);
      verifyWindow(100, 10, 11, 28);
      databasePage.changePageSize(50);
      verifyWindow(100, 50, 3, 6);
      helper.expectNoAdditionalRequests(4);

      // Expansion contains the old anchor, but exceeds both cache boundaries.
      databasePage.changePageSize(250);
      helper.expectRequest({ offset: 0, limit: 250 });
      verifyWindow(0, 250, 1, 2);
    });

    it('navigates cached and uncached pages using absolute offsets (PO-006, PO-007)', () => {
      databasePage.changePageSize(250);
      helper.expectRequest({ limit: 250 });
      databasePage.changePageSize(50);
      verifyWindow(0, 50, 1, 6);
      databasePage.nextPage();
      verifyWindow(50, 50, 2, 6);
      databasePage.previousPage();
      verifyWindow(0, 50, 1, 6);
      helper.expectNoAdditionalRequests(2);

      databasePage.lastPage();
      helper.expectRequest({ offset: 250, limit: 50 });
      verifyWindow(250, 50, 6, 6);
      databasePage.firstPage();
      helper.expectRequest({ offset: 0, limit: 50 });
      verifyWindow(0, 50, 1, 6);
    });

    it('reuses the partial final page with an unchanged total (PO-008)', () => {
      databasePage.changePageSize(250);
      helper.expectRequest({ limit: 250 });
      databasePage.lastPage();
      helper.expectRequest({ offset: 250, limit: 250 });
      verifyWindow(250, 250, 2, 2);

      databasePage.changePageSize(10);
      verifyWindow(250, 10, 26, 28);
      databasePage.lastPage();
      verifyWindow(270, 10, 28, 28);
      databasePage.changePageSize(250);
      verifyWindow(250, 250, 2, 2);
      helper.expectNoAdditionalRequests(3);
    });

    it('reuses valid empty results when the page size changes (PO-009)', () => {
      databasePage.setAttribute('file name', 'absent-scan');
      databasePage.search();
      helper.expectRequest({ useClause: true });
      databasePageVerifier.verifyEmpty();
      databasePage.changePageSize(50);
      databasePageVerifier.verifyEmpty();
      databasePageVerifier.verifyPage(1, 1);
      helper.expectNoAdditionalRequests(2);
    });

    it('invalidates the cache on a new explicit search (PO-010)', () => {
      databasePage.changePageSize(250);
      helper.expectRequest({ limit: 250 });
      databasePage.changePageSize(10);
      verifyWindow(0, 10, 1, 28);
      databasePage.setAttribute('file name', 'Linux');
      databasePage.search();
      helper.expectRequest({ limit: 10, useClause: true });
      verifyWindow(0, 10, 1, 14);
      databasePage.changePageSize(50);
      helper.expectRequest({ limit: 50, useClause: true });
      verifyWindow(0, 50, 1, 3);
    });

    it('recovers from a failed retrieval and rebuilds its cache (QM-015, PO-013)', () => {
      cy.then(() => {
        helper.failNext = true;
      });
      databasePage.changePageSize(50);
      cy.wait('@databaseList').its('response.statusCode').should('eq', 500);
      cy.contains('Unable to load the requested results').should('be.visible');
      databasePage.waitUntilReady();
      databasePage.setAttribute('file name', 'Windows');
      databasePage.search();
      helper.expectRequest({ offset: 0, limit: 50, useClause: true });
      verifyWindow(0, 50, 1, 3);
      cy.contains('Unable to load the requested results').should('not.exist');
      databasePage.changePageSize(10);
      verifyWindow(0, 10, 1, 14);
      helper.expectNoAdditionalRequests(3);
    });
  });
});
