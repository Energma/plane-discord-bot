# plane-discord-bot: rootless Podman management.
#
#   make install     check .env, install deps, run tests, build the image
#   make run         start the bot on Plane's network (restarts unless stopped)
#   make logs        follow the bot's logs
#   make stop        stop and remove the container (the image stays)
.PHONY: help install run stop logs restart status health test check send-sample autostart clean

COMPOSE   := podman compose
CONTAINER := plane-discord-bot
IMAGE     := localhost/plane-discord-bot:latest
# Plane's compose network; override in .env or on the command line.
PLANE_NETWORK ?= $(shell sed -n 's/^PLANE_NETWORK=//p' .env 2>/dev/null)
PLANE_NETWORK := $(or $(PLANE_NETWORK),jira-replacement_default)

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}'

install: .env ## Install deps, run the tests and build the image
	pnpm install --frozen-lockfile
	pnpm test
	podman build -t $(IMAGE) -f Containerfile .
	@podman network exists $(PLANE_NETWORK) || echo "⚠ network $(PLANE_NETWORK) not found: start Plane first or set PLANE_NETWORK (podman network ls)"

run: .env ## Start the bot (detached) on Plane's network
	@podman network exists $(PLANE_NETWORK) || { echo "network $(PLANE_NETWORK) not found: start Plane first or set PLANE_NETWORK"; exit 1; }
	PLANE_NETWORK=$(PLANE_NETWORK) $(COMPOSE) up -d
	@echo "→ logs: make logs   health: make health"

stop: ## Stop and remove the container
	$(COMPOSE) down

logs: ## Follow the bot's logs
	podman logs -f $(CONTAINER)

restart: stop run ## Restart the bot (picks up .env changes)

status: ## Container status and health
	@podman ps -a --filter name=$(CONTAINER) --format 'table {{.Names}}\t{{.Status}}\t{{.Networks}}'

health: ## Ask the bot for its health from inside the container
	@podman exec $(CONTAINER) node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>r.text()).then(console.log)"

test: ## Run the unit tests
	pnpm test

check: ## Typecheck, formatting and tests
	pnpm check

# Runs in a throwaway container on Plane's network, because the bot's port is not published.
# The bot then posts to the configured channel: use a test channel.
send-sample: .env ## Send a signed sample event: make send-sample WS=supa-low EVENT=issue-created
	podman run --rm --network $(PLANE_NETWORK) --env-file .env -v "$(CURDIR)":/app:ro,Z -w /app \
	  docker.io/library/node:22-alpine node --import tsx scripts/send-sample.ts \
	  $(or $(WS),supa-low) $(or $(EVENT),issue-created) http://$(CONTAINER):8080

autostart: ## Start the bot at boot (rootless: podman-restart + lingering for this user)
	systemctl --user enable --now podman-restart.service
	loginctl enable-linger $$USER
	@echo "✓ containers with restart policies come back after a reboot"

clean: stop ## Stop the bot and remove its image
	podman rmi $(IMAGE) || true

.env:
	@echo ".env is missing: cp .env.example .env and fill it in (see README)"; exit 1
