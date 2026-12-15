# actions
GitHub Action Workflows for Org

Repositories reference these workflows and actions by `@main`. Third-party actions are pinned here, never in the calling repositories.

## Workflows

### build.yml

Builds a Docker image with Buildx and pushes it to GHCR, tagged and labelled by `docker/metadata-action` (which also sets `org.opencontainers.image.source`, linking the package to the repository). Prunes old images afterwards unless `prune_images: false`.

```yaml
jobs:
  build:
    uses: 'trexx/actions/.github/workflows/build.yml@main'
    permissions:
      contents: 'read'
      packages: 'write'
    with:
      # all optional
      images: 'ghcr.io/${{ github.repository }}-capture'
      context: '{{defaultContext}}:server'
      target: 'capture'
      tags: 'type=match,pattern=capture-(.*),group=1'
      flavor: 'latest=true'
      labels: 'org.opencontainers.image.title=capture'
      platforms: 'linux/amd64,linux/arm64'
      push: ${{ github.event_name != 'pull_request' }}
      cache_scope: 'capture'
      prune_images: false
```

Inputs: `images`, `context`, `target`, `tags`, `flavor`, `labels` (also written as annotations on the pushed manifest and index, where ghcr reads a package's description), `platforms`, `push`, `cache_scope`, `cache_write`, `prune_images`.

### container-check.yml

Lints every Dockerfile or Containerfile with [hadolint](https://github.com/hadolint/hadolint) (warnings fail; package version pins and consecutive `RUN`s are not checked, since base images are pinned by digest) and builds the images without pushing them. On pull requests it shows whether the images still lint and build, Renovate's base image updates included, and Renovate waits for it before automerging.

```yaml
on:
  pull_request:
  push:
    branches: [ 'main' ]

jobs:
  check:
    uses: 'trexx/actions/.github/workflows/container-check.yml@main'
    permissions:
      contents: 'read'
    with:
      # all optional
      build_contexts: '[{"context": "web", "file": "Dockerfile"}, {"context": "proxy", "file": "Dockerfile"}]'
      hadolint_ignore: 'DL3003'
```

### rust-check.yml

`cargo fmt --check` (once), `cargo clippy -D warnings` and `cargo test`, on one or more runners.

```yaml
jobs:
  check:
    uses: 'trexx/actions/.github/workflows/rust-check.yml@main'
    permissions:
      contents: 'read'
    with:
      # all optional
      os: '["ubuntu-26.04", "windows-2025"]'
      toolchain: 'stable'
      working_directory: 'proxy'
      cargo_args: '--locked'
      apt_packages: 'libudev-dev'
      fmt: true
      build_release: false
```

### build-rust.yml

On a `v*` tag: checks the tag matches `Cargo.toml`'s version, builds `--release --locked` and attaches `files` to the GitHub release. Needs `contents: write`.

```yaml
jobs:
  build:
    uses: 'trexx/actions/.github/workflows/build-rust.yml@main'
    permissions:
      contents: 'write'
    with:
      files: |
        target/release/app.exe
      runs_on: 'windows-latest' # default
```

### trivy.yml / trivy-fs.yml

Scan the published `ghcr.io/<repo>:latest` image, or the checked-out repository, and upload the results to the Security tab.

`trivy.yml` takes optional `image`, `category` and `sbom`. A second image in one workflow needs its own `category` and `sbom: false`.

### rendered-manifests.yml

Pushes the repository as a signed Flux OCI artifact to `ghcr.io/<owner>/<repo>`.

### release-image.yml

Release button for container images that repackage upstream software. Works out the tag from the upstream version (`version_command`): the version itself, or `<version>-N` when it was released before, as a rebuild. Then it builds and pushes the image with that tag and `latest` (through `build.yml`) and, once that succeeds, creates the tag and GitHub release. With `dry_run` it only works out the tag and builds. It only runs from the default branch.

```yaml
on:
  workflow_dispatch:
    inputs:
      tag:
        description: 'Tag to release (empty: work it out from the Dockerfile)'
        default: ''
      dry_run:
        description: 'Only work out the tag and build'
        type: boolean
        default: false

jobs:
  release:
    uses: 'trexx/actions/.github/workflows/release-image.yml@main'
    permissions:
      contents: 'write'
      packages: 'write'
    with:
      version_command: >-
        sed -n 's/^ENV FOO_VERSION="\([^"]*\)"/\1/p' Dockerfile
      tag: '${{ inputs.tag }}'
      dry_run: ${{ inputs.dry_run }}
```

Inputs: `version_command` (required), `tag`, `dry_run`, `prune_images`.

## Actions

### setup-android

JDK from `gradle/gradle-daemon-jvm.properties`, the given Android SDK packages, and Gradle (caching and wrapper validation). Run it after `actions/checkout` on a GitHub-hosted runner: it uses the SDK the runner image ships (`ANDROID_HOME`) and its `sdkmanager`, and installs only packages the image lacks.

With `ccache: 'true'` it also compiles ndk-build C/C++ through ccache (`NDK_CCACHE`), whose cache is restored on every run and saved only from the default branch. Gradle's build cache cannot hold ndk-build tasks, so this is what keeps native code from being recompiled from scratch on every run. CMake projects pass `-DANDROID_CCACHE=$NDK_CCACHE` themselves.

```yaml
- uses: 'trexx/actions/.github/actions/setup-android@main'
  with:
    packages: 'platforms;android-37.0 build-tools;36.0.0' # optional
    project_directory: 'android' # optional
    ccache: 'true' # optional, default 'false'

# Optional: report the hit rate after the build.
- if: always()
  run: 'ccache --show-stats'
```

### decode-keystore

Writes a base64-encoded keystore secret to `$RUNNER_TEMP/<filename>`. Outputs `path` and `present`; optionally exports the path in `env_var`.

```yaml
- id: 'keystore'
  uses: 'trexx/actions/.github/actions/decode-keystore@main'
  with:
    keystore_base64: '${{ secrets.KEYSTORE_BASE64 }}'
    required: 'false'
    env_var: 'KEYSTORE_FILE'
    missing_message: 'no KEYSTORE_BASE64 secret: falling back to the debug key'
```

### enable-kvm

Lets the runner user open `/dev/kvm`, for emulators and VMs on Linux runners.

```yaml
- uses: 'trexx/actions/.github/actions/enable-kvm@main'
```

### prune-ghcr

Deletes old images from the repository's GHCR package: untagged and broken images, orphaned signatures and attestations, and all but the newest `keep_n_tagged` tagged images. Tags in `exclude_tags` (default `latest`) are never deleted. Needs `packages: write`.

```yaml
- uses: 'trexx/actions/.github/actions/prune-ghcr@main'
  with:
    keep_n_tagged: 2
```

### publish-wiki

Regenerates the repository's GitHub Wiki from a folder of Markdown docs, so the docs stay versioned with the code and the wiki is a read-only copy. Each doc becomes a page named after its `#` heading (the docs folder's `README.md` or `index.md` becomes `Home`); links between docs are rewritten to page names, and links to other repository files (images included) point at them at the current commit. A sidebar listing each top-level folder's landing page and a footer naming the source folder are generated, unless the docs folder has its own `_Sidebar.md` or `_Footer.md`. The wiki is overwritten on every run.

Run it after `checkout`, with `contents: write`. The wiki must be enabled and have one page, created by hand, before the first run (GitHub creates the wiki's repository with its first page). Two docs whose headings give the same page name fail the run; broken links are warned about.

```yaml
on:
  push:
    branches: [ 'main' ]
    paths: [ 'docs/**' ]
  workflow_dispatch:

jobs:
  wiki:
    runs-on: 'ubuntu-26.04'
    permissions:
      contents: 'write'
    concurrency:
      group: 'wiki'
    steps:
      - uses: 'trexx/actions/.github/actions/checkout@main'
      - uses: 'trexx/actions/.github/actions/publish-wiki@main'
        with:
          docs_directory: 'docs' # optional
          dry_run: 'false' # optional; 'true' generates without pushing
```

Output: `changed` (`'true'` when the wiki changed).

## Pinned third-party actions

Repositories use third-party actions only through these wrappers, so every third-party pin lives in this repository and one Renovate PR here updates all of them. Each wrapper passes the upstream action's inputs (with the same defaults) and outputs through unchanged; use it exactly like the upstream action:

```yaml
- uses: 'trexx/actions/.github/actions/checkout@main'
  with:
    submodules: 'recursive'
```

| Wrapper | Upstream |
|---|---|
| `build-push` | [`docker/build-push-action`](https://github.com/docker/build-push-action) |
| `cache` | [`actions/cache`](https://github.com/actions/cache) |
| `cache-nix` | [`nix-community/cache-nix-action`](https://github.com/nix-community/cache-nix-action) |
| `checkout` | [`actions/checkout`](https://github.com/actions/checkout) |
| `create-pull-request` | [`peter-evans/create-pull-request`](https://github.com/peter-evans/create-pull-request) |
| `docker-login` | [`docker/login-action`](https://github.com/docker/login-action) |
| `download-artifact` | [`actions/download-artifact`](https://github.com/actions/download-artifact) |
| `gh-release` | [`softprops/action-gh-release`](https://github.com/softprops/action-gh-release) |
| `golangci-lint` | [`golangci/golangci-lint-action`](https://github.com/golangci/golangci-lint-action) |
| `gradle-wrapper-validation` | [`gradle/actions/wrapper-validation`](https://github.com/gradle/actions) |
| `nix-installer` | [`DeterminateSystems/nix-installer-action`](https://github.com/DeterminateSystems/nix-installer-action) |
| `rust-cache` | [`Swatinem/rust-cache`](https://github.com/Swatinem/rust-cache) |
| `rust-toolchain` | [`dtolnay/rust-toolchain`](https://github.com/dtolnay/rust-toolchain) |
| `setup-go` | [`actions/setup-go`](https://github.com/actions/setup-go) |
| `setup-buildx` | [`docker/setup-buildx-action`](https://github.com/docker/setup-buildx-action) |
| `setup-node` | [`actions/setup-node`](https://github.com/actions/setup-node) |
| `setup-opentofu` | [`opentofu/setup-opentofu`](https://github.com/opentofu/setup-opentofu) |
| `upload-artifact` | [`actions/upload-artifact`](https://github.com/actions/upload-artifact) |

To wrap another action, copy an existing wrapper and replace its inputs, outputs and pinned `uses:` with the upstream action's (from its `action.yml`).

## Renovate preset

`default.json` holds the settings every repository shares:

- Renovate's `config:recommended`: grouping of monorepo and commonly paired packages, crowd-sourced replacements and workarounds, changelog links and merge confidence badges
- the Dependency Dashboard
- plain PR titles ("Update foo to v1.2"), no semantic commit prefixes
- base images pinned by digest (`docker:pinDigests`)
- automerge of digest, minor and patch updates once checks pass. Renovate merges them itself (`platformAutomerge: false`), because no repository requires status checks and GitHub's native auto-merge could otherwise merge a PR whose checks failed. A PR with no status checks at all is never automerged
- weekly lock file maintenance, automerged
- `trexx/**` actions and workflows stay on `main` instead of being pinned

A repository that wants hand-reviewed updates adds its own `packageRules`, e.g. `"matchPackageNames": ["*"], "automerge": false` followed by rules for what may automerge.

```json
{
  "extends": ["github>trexx/actions"]
}
```

`docker.json` adds the settings shared by container image repositories: major image updates.

```json
{
  "extends": ["github>trexx/actions", "github>trexx/actions:docker"]
}
```

Repository-specific settings (custom managers, package rules, groups) stay in each repository's `.github/renovate.json`.
