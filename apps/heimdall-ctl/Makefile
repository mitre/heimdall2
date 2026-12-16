.DEFAULT_GOAL := build

MODULE := github.com/mitre/heimdall2/apps/heimdall-ctl
BIN := heimdall-ctl
VERSION_FILE ?= ../../VERSION
override VERSION := $(shell sed -e 's/[[:space:]]//g' -e 's/^v//' "$(VERSION_FILE)")
COMMIT ?= $(shell git rev-parse HEAD 2>/dev/null || echo development)
DATE ?= $(shell git show -s --format=%cI HEAD 2>/dev/null || echo unknown)
OUTPUT ?= $(BIN)
LDFLAGS := -s -w \
	-X $(MODULE)/internal/version.Version=$(VERSION) \
	-X $(MODULE)/internal/version.Commit=$(COMMIT) \
	-X $(MODULE)/internal/version.Date=$(DATE)

.PHONY: build build-fips build-linux-amd64 build-linux-arm64 test test-functional test-integration test-e2e test-all lint clean man completions

VERSION_NUMBER := (0|[1-9][0-9]*)
VERSION_IDS := [0-9A-Za-z-]+([.][0-9A-Za-z-]+)*
VERSION_PATTERN := ^v?$(VERSION_NUMBER)[.]$(VERSION_NUMBER)[.]$(VERSION_NUMBER)(-$(VERSION_IDS))?([+]$(VERSION_IDS))?$$

.PHONY: check-version
check-version:
	@LC_ALL=C awk -v pattern='$(VERSION_PATTERN)' 'NR == 1 { sub(/\r$$/, ""); valid = ($$0 ~ pattern) } END { exit !(NR == 1 && valid) }' "$(VERSION_FILE)"

build: check-version
	@mkdir -p "$$(dirname "$(OUTPUT)")"
	CGO_ENABLED=0 go build -mod=readonly -trimpath -buildvcs=false \
	  -ldflags "$(LDFLAGS)" -o "$(OUTPUT)" ./cmd/heimdall-ctl

build-linux-amd64:
	$(MAKE) build GOOS=linux GOARCH=amd64 OUTPUT=$(BIN)-linux-amd64

build-linux-arm64:
	$(MAKE) build GOOS=linux GOARCH=arm64 OUTPUT=$(BIN)-linux-arm64

build-fips: check-version
	GOEXPERIMENT=boringcrypto CGO_ENABLED=1 go build -mod=readonly \
	  -trimpath -buildvcs=false -ldflags "$(LDFLAGS)" \
	  -o $(BIN)-fips ./cmd/heimdall-ctl

test:
	go test ./...

test-functional:
	go test -tags functional -v ./internal/cmd/

test-integration:
	go test -tags integration -v ./internal/cmd/

test-e2e:
	E2E_VM=$(or $(VM),oracle) go test -tags e2e -v -run TestE2E ./internal/cmd/

test-all: test test-functional

lint:
	golangci-lint run ./...

coverage:
	go test -coverprofile=coverage.out ./internal/cmd/
	go tool cover -func=coverage.out | tail -1
	@echo "Open coverage report: go tool cover -html=coverage.out"

man:
	@mkdir -p man/man1
	go run ./cmd/gen-manpages man/man1

completions:
	@mkdir -p completions
	go run ./cmd/heimdall-ctl completion bash > completions/heimdall-ctl.bash
	go run ./cmd/heimdall-ctl completion zsh  > completions/heimdall-ctl.zsh
	go run ./cmd/heimdall-ctl completion fish > completions/heimdall-ctl.fish

clean:
	rm -f $(BIN) $(BIN)-fips $(BIN)-linux-*
	rm -rf man/ completions/ dist/
