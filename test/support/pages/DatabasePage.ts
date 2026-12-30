export default class DatabasePage {
  readonly tableSelector = '[data-cy=loadDatabaseFileList]';

  table(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.get(this.tableSelector);
  }

  /**
   * Wait for the reader to release its loading lock. The date Search button
   * can remain disabled for validation reasons, so use the mode radios.
   */
  waitUntilReady(): void {
    cy.get('[data-cy=databaseFilterCriteria] input[type=radio]').should(
      'not.be.disabled'
    );
  }

  selectFilterCriteria(criteria: 'File Attributes' | 'Date Range'): void {
    this.waitUntilReady();
    cy.contains('[data-cy=databaseFilterCriteria] label', criteria).click();
  }

  attributeField(field: 'file name' | 'group name' | 'tag name'):
    Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.get(
      `[data-cy=fileAttributesFilter] input[placeholder="${field}"]`
    );
  }

  setAttribute(
    field: 'file name' | 'group name' | 'tag name',
    value: string
  ): void {
    this.attributeField(field).clear();
    if (value) {
      this.attributeField(field).type(value);
    }
  }

  selectLogicOperator(operator: 'AND' | 'OR'): void {
    cy.contains('[data-cy=fileAttributesFilter] label', operator).click();
  }

  search(mode: 'attributes' | 'dateRange' = 'attributes'): void {
    const selector =
      mode === 'attributes' ? 'fileAttributesSearch' : 'dateRangeSearch';
    cy.get(`[data-cy=${selector}]`).should('not.be.disabled').click();
  }

  clearAttribute(field: 'file name' | 'group name' | 'tag name'): void {
    this.attributeField(field)
      .closest('.v-input')
      .find('.v-input__icon--clear button')
      .click();
  }

  dateField(field: 'Start' | 'End'): Cypress.Chainable<JQuery<HTMLElement>> {
    const selector = field === 'Start' ? 'filterStartDate' : 'filterEndDate';
    return cy.get(`input[data-cy="${selector}"], [data-cy="${selector}"] input`);
  }

  /**
   * Choose a day in the picker's currently displayed month. Vuetify menus
   * are detached from the reader, so query the picker at document level.
   */
  selectDateDay(field: 'Start' | 'End', day: number): void {
    const picker = field === 'Start' ? 'startDatePicker' : 'endDatePicker';
    this.dateField(field).click();
    cy.get(`[data-cy=${picker}]`).filter(':visible').within(() => {
      cy.contains('button', new RegExp(`^${day}$`)).click();
    });
  }

  clearDates(): void {
    cy.get('[data-cy=dateRangeClear]').click();
  }

  /**
   * The Vuetify 2 footer renders a detached v-select menu.
   */
  changePageSize(size: number): void {
    this.waitUntilReady();
    this.table().find('.v-data-footer__select .v-select').click();
    cy.contains(
      '.v-menu__content.menuable__content__active .v-list-item__title',
      new RegExp(`^${size}$`)
    ).click();
  }

  nextPage(): void {
    this.waitUntilReady();
    this.table().find('.v-data-footer__icons-after button').first().click();
  }

  previousPage(): void {
    this.waitUntilReady();
    this.table().find('.v-data-footer__icons-before button').last().click();
  }

  firstPage(): void {
    this.waitUntilReady();
    this.table().find('.v-data-footer__icons-before button').first().click();
  }

  lastPage(): void {
    this.waitUntilReady();
    this.table().find('.v-data-footer__icons-after button').last().click();
  }

  sortBy(column: 'FILENAME' | 'GROUPS' | 'TAGS' | 'UPLOADED'): void {
    this.waitUntilReady();
    this.table().contains('th', column).click();
  }

  loadResult(name: string): void {
    this.waitUntilReady();
    this.table().contains('td .cursor-pointer', name).click();
  }

  updateResultName(currentName: string, updatedName: string): void {
    this.waitUntilReady();
    this.table()
      .contains('td', currentName)
      .closest('tr')
      .find('[data-cy=edit]')
      .click();
    cy.get('[data-cy=editEvaluationModal]').within(() => {
      cy.get('[data-cy=filename]').clear();
      cy.get('[data-cy=filename]').type(updatedName);
      cy.get('[data-cy=closeAndSaveChanges]').click();
    });
  }

  deleteResult(name: string): void {
    this.waitUntilReady();
    this.table()
      .contains('td', name)
      .closest('tr')
      .find('[data-cy=delete]')
      .click();
    cy.get('[data-cy=deleteConfirm]').click();
  }
}
