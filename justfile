# Common commands for developing and building rout. `just` lists them.

set windows-shell := ["powershell.exe", "-NoLogo", "-NoProfile", "-Command"]

manifest := "src-tauri/Cargo.toml"

# Where the app keeps its database (same path for dev and installed builds)
db := config_directory() / "com.joshcunninghum.rout" / "rout.db"

# List the recipes
default:
    @just --list

# Install JS dependencies exactly as locked
[group('dev')]
install:
    bun install --frozen-lockfile

# Start the app: Nuxt on :3000 and the Tauri window (also applies pending migrations)
[group('dev')]
up: routd
    bun tauri dev

# Download the text models that are built into routd (skips the ones already there)
[group('dev')]
models:
    bun scripts/fetch-models.ts

# Download the AutoHotkey that runs the spaces (only on Windows, skips it when it's already there)
[group('dev')]
ahk:
    bun scripts/fetch-ahk.ts

# Build routd, the program that runs the spaces and does the searching, next to the app
[group('dev')]
routd: models ahk
    bun scripts/build-routd.ts

# Serve only the UI in a browser (no Tauri, so no database)
[group('dev')]
web:
    bun run dev

# Create a migration from changes to app/lib/db/schema.ts, e.g. `just db-generate add_flows`
[group('db')]
db-generate name:
    bunx drizzle-kit generate --name {{name}}

# Create an empty migration to write by hand (data changes, backfills)
[group('db')]
db-custom name:
    bunx drizzle-kit generate --custom --name {{name}}

# Check the migration files for conflicts
[group('db')]
db-check:
    bunx drizzle-kit check

# List the migrations applied to the local database
[group('db')]
db-status:
    sqlite3 -readonly -box "{{db}}" "SELECT name, datetime(applied_at / 1000, 'unixepoch', 'localtime') AS applied_at FROM __drizzle_migrations ORDER BY name"

# Open the local database in the sqlite3 shell
[group('db')]
db-shell:
    sqlite3 "{{db}}"

# Print the path of the local database
[group('db')]
db-path:
    @echo "{{db}}"

# Delete the local database; `just up` recreates it (close the app first)
[group('db')]
[unix]
[confirm("Delete the local rout database and everything in it?")]
db-reset:
    rm -f "{{db}}" "{{db}}-wal" "{{db}}-shm"

# Delete the local database; `just up` recreates it (close the app first)
[group('db')]
[windows]
[confirm("Delete the local rout database and everything in it?")]
db-reset:
    Remove-Item -Force -ErrorAction SilentlyContinue "{{db}}", "{{db}}-wal", "{{db}}-shm"

# Serve the docs (docs/, VitePress) at http://127.0.0.1:8003
[group('docs')]
[working-directory: 'docs']
docs:
    bun install --frozen-lockfile
    bun run dev

# Build the docs, failing on a dead link
[group('docs')]
[working-directory: 'docs']
docs-build:
    bun install --frozen-lockfile
    bun run build

# Lint the frontend
[group('check')]
lint:
    bun run lint

# Lint and fix what can be fixed automatically
[group('check')]
lint-fix:
    bunx eslint . --fix

# Typecheck the frontend
[group('check')]
typecheck:
    bun run typecheck

# Frontend unit tests (pass a file or filter to narrow them down)
[group('check')]
test *args:
    bunx vitest run {{args}}

# Frontend unit tests in watch mode
[group('check')]
test-watch *args:
    bunx vitest {{args}}

# Write the AHK script that checks on Windows how scripts run (src-tauri/target/selftest)
[group('check')]
selftest:
    bunx vite-node --config vitest.config.ts scripts/build-selftest.ts

# Rust unit tests
[group('check')]
test-rust *args:
    cargo test --workspace --manifest-path {{manifest}} {{args}}

# Clippy over the Rust code
[group('check')]
clippy:
    cargo clippy --workspace --manifest-path {{manifest}}

# Format the Rust code
[group('check')]
fmt:
    cargo fmt --all --manifest-path {{manifest}}

# Run every check: lint, typecheck, migrations, TS tests, Rust tests
[group('check')]
check: lint typecheck db-check test test-rust

# Build the release app and installers for this OS
[group('build')]
[unix]
build: models
    bun scripts/licenses.ts
    bun scripts/build-routd.ts --release
    bun tauri build --config src-tauri/tauri.bundle.conf.json

# Build the release app and installers for this OS
[group('build')]
[windows]
build: models ahk
    bun scripts/licenses.ts
    bun scripts/build-routd.ts --release
    bun tauri build --config src-tauri/tauri.bundle.conf.json --config src-tauri/tauri.bundle.windows.conf.json

# Write the next release with Claude, and push it as a draft (stops when the last commit is released already)
[group('release')]
release:
    @bun scripts/release.ts

# Build the newest release on Windows, upload the files and publish it. `--try` only builds what is checked out
[group('release')]
release-build *args:
    @bun scripts/release-build.ts {{args}}

# Install the rout that was built last and check it with AutoHotkey (takes over the mouse and keyboard, asks first)
[group('release')]
[windows]
check-windows:
    @powershell.exe -NoLogo -NoProfile -ExecutionPolicy RemoteSigned -File scripts/check-windows.ps1

# Remove build output (Nuxt and the Rust target folder)
[group('build')]
[unix]
clean:
    rm -rf .nuxt .output
    cargo clean --manifest-path {{manifest}}
    bunx nuxt prepare

# Remove build output (Nuxt and the Rust target folder)
[group('build')]
[windows]
clean:
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue .nuxt, .output
    cargo clean --manifest-path {{manifest}}
    bunx nuxt prepare
