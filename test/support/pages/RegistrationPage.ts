import {CreateUserDto} from '../../../apps/backend/src/users/dto/create-user.dto';

export default class RegistrationPage {
  register(user: CreateUserDto): void {
    this.registerNoSubmit(user);
    cy.waitUntil(() => cy.get('#register').should('not.be.disabled'));
    // Wait for the server's answer to the registration. A test that opens
    // another page right after this call would otherwise race it: the login
    // could run before the user exists.
    cy.intercept({ method: 'POST', pathname: '/users', times: 1 }).as(
      'registration',
    );
    cy.get('#register').click();
    cy.wait('@registration');
  }
  registerNoSubmit(user: CreateUserDto): void {
    cy.visit('/signup');
    cy.get('input[name=firstName]').type(user.firstName);
    cy.get('input[name=lastName]').type(user.lastName);
    cy.get('input[name=email]').type(user.email);
    cy.get('input[name=password]').type(user.password);
    cy.get('input[name=passwordConfirmation]').type(user.passwordConfirmation);
  }
}
