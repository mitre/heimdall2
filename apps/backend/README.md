# Heimdall Backend

Create the database by setting the appropriate environment variables found in `.env-example` in `.env`

Run the following to create, migrate, and seed the database:
* `npm exec --no -- sequelize db:create`
* `npm exec --no -- sequelize db:migrate`
* `npm exec --no -- sequelize db:seed:all`

Run the application `npm run start`
