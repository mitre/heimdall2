#!/bin/sh
set -e
npm exec --no --workspace heimdall-server -- sequelize db:migrate
npm exec --no --workspace heimdall-server -- sequelize db:seed:all
exec npm run --workspace heimdall-server start
