import DatabasePage from '../pages/DatabasePage';

export default class DatabasePageVerifier {
  readonly databasePage = new DatabasePage();

  displayedFilenames(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.databasePage.table().find('tbody tr td .cursor-pointer');
  }

  verifyPage(page: number, count: number): void {
    this.databasePage.table().contains(`Page ${page} of ${count}`).should('be.visible');
  }

  verifyRows(expected: string[]): void {
    this.displayedFilenames().should(($rows) => {
      expect([...$rows].map(row => row.textContent?.trim())).to.deep.equal(
        expected,
      );
    });
  }

  verifyEmpty(): void {
    this.databasePage.table()
      .contains('No data found - try changing the search filter(s)')
      .should('be.visible');
  }
}
