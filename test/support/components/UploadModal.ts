import DatabasePage from '../pages/DatabasePage';

export default class UploadModal {
  activate(): void {
    cy.get('#upload-btn').click();
  }

  loadSample(name: string): void {
    this.switchToTab('sample');
    this.loadFile('uploadtab-sample [data-cy=loadSampleFileList]', name);
  }

  loadFromDatabase(name: string): void {
    const databasePage = new DatabasePage();
    this.switchToTab('database');
    databasePage.waitUntilReady();
    // DatabaseReader now requires explicit File Attributes Search.
    // Sample loading below continues using the original sample search field.
    cy.intercept({method: 'GET', pathname: '**/evaluations'}, (request) => {
      if (new URL(request.url).searchParams.has('limit')) {
        request.alias = 'loadDatabaseSearch';
      }
    });
    databasePage.setAttribute('file name', name);
    databasePage.search();
    cy.wait('@loadDatabaseSearch');
    databasePage.loadResult(name);
  }

  loadFile(domElement: string, name: string): void {
    cy.get('[data-cy=fileSearchField]').type(name);
    cy.get(`#${domElement}`).within(() => {
      cy.contains(name).click({force: true});
    });
  }

  switchToTab(tab: string): void {
    cy.get(`#select-tab-${tab}`).click();
  }
}
