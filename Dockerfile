# ubi9/nodejs-24-minimal:1 -- Node 24.22.1 on UBI 9.8.
ARG BASE_CONTAINER=registry.access.redhat.com/ubi9/nodejs-24-minimal@sha256:0a082f10b090968d6b738cdf060400df845c1ac579858428c79645f9938dd338

FROM $BASE_CONTAINER AS builder

ARG NODE_ENV=production
ENV NODE_ENV=$NODE_ENV

# The registry npm installs from. npm also fetches the lock file's
# registry.npmjs.org addresses from it (npm's replace-registry-host default).
# YARNREPO_MIRROR is the old name of NPM_REGISTRY. It still works when
# NPM_REGISTRY is not given; the release after this one removes it.
ARG NPM_REGISTRY
ARG YARNREPO_MIRROR
ENV npm_config_registry=${NPM_REGISTRY:-${YARNREPO_MIRROR:-https://registry.npmjs.org}}
# Cypress is a development dependency that the image never runs.
ENV CYPRESS_INSTALL_BINARY=0

USER 0
WORKDIR /src

# python3/make/compiler is a requirement for node-gyp
RUN microdnf install -y python3 make gcc-c++ && \
    microdnf clean all && \
    rm -rf /mnt/rootfs/var/cache/* /mnt/rootfs/var/log/dnf* /mnt/rootfs/var/log/yum.*

COPY package.json package-lock.json tsconfig.json postcss.config.js ./
COPY apps/backend/package.json apps/backend/tsconfig.* ./apps/backend/
COPY apps/frontend/package.json apps/frontend/tsconfig.* ./apps/frontend/
COPY libs/hdf-converters/package.json libs/hdf-converters/tsconfig.* ./libs/hdf-converters/
COPY libs/inspecjs/package.json libs/inspecjs/tsconfig.* ./libs/inspecjs/
COPY libs/common/package.json libs/common/tsconfig.json ./libs/common/
COPY libs/password-complexity/package.json ./libs/password-complexity/

# The build tools are development dependencies: install all, build, then
# remove the development dependencies.
RUN npm ci --include=dev --strict-allow-scripts --engine-strict

COPY apps ./apps
COPY libs ./libs
RUN npm run build && npm prune --omit=dev

FROM $BASE_CONTAINER AS app

EXPOSE 3000

ARG NODE_ENV=production
ENV NODE_ENV=$NODE_ENV

USER 0
WORKDIR /app

COPY --from=builder --chown=1001 /src/package.json ./
COPY --from=builder --chown=1001 /src/apps/backend/package.json apps/backend/

# npm puts the backend's packages in the root node_modules; the backend's own
# node_modules holds only the versions that differ from the root ones.
COPY --from=builder --chown=1001 /src/node_modules node_modules
COPY --from=builder --chown=1001 /src/apps/backend/node_modules apps/backend/node_modules
COPY --from=builder --chown=1001 /src/apps/backend/.sequelizerc apps/backend/
COPY --from=builder --chown=1001 /src/apps/backend/db apps/backend/db
COPY --from=builder --chown=1001 /src/apps/backend/config apps/backend/config
COPY --from=builder --chown=1001 /src/apps/backend/migrations apps/backend/migrations
COPY --from=builder --chown=1001 /src/apps/backend/seeders apps/backend/seeders

COPY --from=builder --chown=1001 /src/libs/password-complexity/ libs/password-complexity

COPY --from=builder --chown=1001 /src/apps/backend/dist apps/backend/dist
COPY --from=builder --chown=1001 /src/dist/ dist/

COPY --chmod=755 cmd.sh /usr/local/bin/

USER 1001

CMD ["/usr/local/bin/cmd.sh"]
