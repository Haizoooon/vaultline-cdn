.PHONY: help install up down logs restore backup update test typecheck build locales

help:
	@echo "Vaultline CDN"
	@echo "  make install    Generate .env, build and start the stack"
	@echo "  make up         Start the stack"
	@echo "  make down       Stop the stack"
	@echo "  make logs       Follow backend and origin logs"
	@echo "  make test       Run backend unit tests and the integration test"
	@echo "  make typecheck  Type-check backend"
	@echo "  make build      Build frontend and all Docker images"
	@echo "  make locales    Validate translation key parity"
	@echo "  make backup     Back up database and storage"
	@echo "  make restore    Restore a backup (BACKUP=backups/<timestamp>)"
	@echo "  make update     Back up, rebuild and restart"

install:
	./scripts/install.sh

up:
	docker compose up -d

down:
	docker compose down

logs:
	docker compose logs -f backend cdn

typecheck:
	cd backend && npm run typecheck

test: typecheck
	cd backend && npm test
	cd frontend && npm run build
	python3 tests/integration.py

build:
	cd frontend && npm run build
	docker compose build

locales:
	cd frontend && node scripts/check-locales.mjs

backup:
	./scripts/backup.sh

restore:
	./scripts/restore.sh $(BACKUP)

update:
	./scripts/update.sh
