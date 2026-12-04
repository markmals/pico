# Pico

This project follows the Workbench process. Workbench loads from `.workbench`, a gitignored link that `mise install` restores: when `.workbench` is missing or dangling, the harness loads no Workbench content and tasks that call `workbench` fail.

This file holds only what is true of this project. The process itself comes from the Workbench package.

## First-run setup

Before any other work, check that `.workbench/rules/workbench.md` exists. When it is missing or dangling, or `workbench` is not on `PATH`, this machine is not set up for the project yet:

1. Run `./scripts/bootstrap`. It installs mise if it is missing, trusts `mise.toml`, runs `mise install` (which links `.workbench`) and `mise run setup`, and finishes with `workbench project doctor`. Run without a terminal, it never edits the human's shell startup files.
2. Read what `workbench project doctor` reported. If `agent-shell-path` failed, ask the human before running `./scripts/bootstrap --configure-shell`, or show them the lines its fix gives. If `gh-auth` warned, walk them through `gh auth login`. `mise run doctor` checks again.
3. Stay in this session: read `.workbench/rules/workbench.md` now and follow it, reading each skill it names from `.workbench/skills/<name>/SKILL.md`. Orient with `workbench workflow status`, or `mise exec -- workbench workflow status` while `workbench` is not on this shell's `PATH`.
4. Tell the human that `/reload-plugins` in Claude Code or Oh My Pi (`/restart` in Oh My Pi if that is not enough) loads Workbench's skills and contract without losing this conversation, and that in other harnesses a new session does.

Harnesses without a Workbench plugin declaration, such as Codex, Cursor, or GitHub Copilot, do not load Workbench themselves: read `.workbench/rules/workbench.md` and the skills in `.workbench/skills/` directly.

[`PROTOTYPE.md`](PROTOTYPE.md) is an **implementation brief**, not an approved proposal and not the human's yes to writing one. It is the handoff context the session that builds the adapter starts from: the intended behavior, the acceptance criteria, and the evidence each claim requires. The adapter's work still asks whether a change needs a proposal, and its intent is recorded in a proposal the human approves.

## Platform: Bun ACP adapter and Mac companion app

Pico is two programs. One is a Bun/TypeScript [ACP](https://agentclientprotocol.com) agent that exposes an [OMP](https://omp.sh) SDK agent to Sesh. The other is a native macOS app that installs, configures and inspects it, so the user never opens a terminal. **The adapter's core turn path exists** ([proposal 0001](proposals/0001-acp-adapter-core.md), guide [`guides/running-pico-in-sesh.md`](guides/running-pico-in-sesh.md)). It speaks ACP over stdio, runs OMP SDK sessions with the curated tool roster, reports every tool call (a successful `todo` call as the ACP plan it changes, [proposal 0006](proposals/0006-todo-plan-updates.md)), cancels turns, and offers model and thinking-level selection. Background `bash` jobs run inside the turn that started them, each reported in the `bash` call that started it, with `wait` to block on them; cancelling or disconnecting kills them ([proposal 0008](proposals/0008-background-bash-jobs.md)). It also handles ACP load, list and resume over Pico-owned history ([proposal 0004](proposals/0004-session-restoration.md)). **Pico owns its configuration** ([proposal 0007](proposals/0007-pico-owned-configuration.md)): a versioned `settings.json` holding model/thinking defaults, whether slow commands move to the background, and non-secret provider credential references, read and written only through `pico`'s agent-first commands (`pico --help`). **Pico owns its credentials** in the login Keychain ([proposal 0009](proposals/0009-pico-credentials-and-provider-login.md)): agent-driven URL login, private API-key stdin, explicit provider selection, and disconnect/delete commands. A changed credential selection applies to every session's next provider request without changing its model or thinking level. Pico sessions read no OMP credential store, settings file, `models.yml`, extension or OMP-only prompt source. **The Mac app connects Models and the Settings file row** through `pico`'s commands: it loads the real catalog, saves model/reasoning defaults with revision checks, and shows the actual settings path. Other configuration controls remain visibly unconnected; sample mode has been removed. Broader child-session workflows and Autonomous sessions remain follow-up work tracked in Beads.

The adapter ships as `pico`, a Bun single-file executable ([proposal 0002](proposals/0002-pico-homebrew-distribution.md)). Users install it with `brew install markmals/tap/pico`, a formula in the public tap `markmals/homebrew-tap` whose bottles the tap's CI builds. Homebrew is Pico's install path. `pico` keeps its extracted native addons, non-secret credential index, model cache and private agent-continuation history in `~/Library/Application Support/Pico`; credential payloads stay in Keychain. Sesh retains the conversation UI and its own client-side history.

[`PROTOTYPE.md`](PROTOTYPE.md) is the implementation brief: the behavior to build, the acceptance criteria, and the evidence each claim requires. It is input to proposal development — the baseline and much of the grounding are already in it — not a substitute for the proposal. [`VISION.md`](VISION.md) carries the purpose and the deliberate exclusions.

The Mac app has a System Settings-style window built from `app/` by the `Pico` target: six pane layouts, back/forward history, sidebar search across every setting, and `pico://settings` links. Its Models pane and General's Settings file row use the settings/model command contract ([proposal 0007](proposals/0007-pico-owned-configuration.md), Beads `pico-bfk.5`). The app does not parse the settings file, hold credentials, implement provider discovery itself, or contact Sesh. Providers & Accounts remains `pico-bfk.7`, using the credential/provider/auth contract from [proposal 0009](proposals/0009-pico-credentials-and-provider-login.md). Issue #12's full app acceptance and #7's Autonomous acceptance remain outstanding.

### Where the APIs come from

The OMP side is the published SDK, `@oh-my-pi/pi-coding-agent`, documented at [omp.sh/docs/sdk](https://omp.sh/docs/sdk). Use public exports only; the brief says what to do when a needed hook is missing from them. The installed package's type declarations outrank any summary, including this one. Pico runs it on OMP's built-in defaults: `Settings.isolated` with Pico's policy, a model registry that ignores `models.yml`, and OMP's own configuration providers disabled.

The ACP side is the official TypeScript SDK and the protocol at [agentclientprotocol.com](https://agentclientprotocol.com). Implement against the version actually negotiated with the client and against the SDK's types, not against a remembered shape of the protocol.

Sesh is a client you can run. Its tool names, its MCP surface, its child-session behavior, and its rendering are observed from the running application, never assumed. The References section of [`PROTOTYPE.md`](PROTOTYPE.md) lists the documentation for all three sides.

The Mac app is Swift 6 against Apple's own frameworks: SwiftUI, with AppKit where SwiftUI cannot express the control. No webview shell, no cross-platform UI toolkit. Target the API documented for the deployment floor rather than fencing off something newer.

Provider configuration uses public OMP SDK authentication and model-registry APIs. Use its OAuth/device flows and API-key support; offer only models and reasoning levels available through the configured engine. Do not build a second provider integration layer or assume every provider offers a live catalog endpoint. Existing credentials remain user-owned, and Sesh setup uses its supported GUI/API path with permission.

### Layout

| Path | What lives there |
| --- | --- |
| `PROTOTYPE.md` | the implementation brief for the adapter and the Mac app |
| `adapter/` | the ACP adapter: `pico.ts` (the compiled entry point: arguments, data directory, native addon), `main.ts` and stdout isolation, `cli/` (the command registry, parser, help, schema, search and output contract, with `commands/` for the handlers that need OMP), `settings/` (the settings file and its atomic saves), `server/` (ACP requests, attachments, config options, the session factory), `history/` (journals, ownership, listing), `events/` (live and replayed ACP updates), `engine/` (OMP session construction, isolated settings, model catalog, tool roster, MCP, write bridge), `smoke/` (the real-credential smoke run, the offline executable check and its fake LM Studio server) |
| `adapter/credentials/`, `native/keychain/` | Keychain-backed SDK store, non-secret index and refresh leases, provider discovery and agent login; the synchronous macOS Node-API bridge and its pinned Node-API headers |
| `app/` | the Mac app's Swift, with its Swift Testing files beside the code as `*Tests.swift`: `PicoApp.swift`; `Navigation/` (the window, sidebar, toolbar, menu commands, and back/forward history); `Settings/` (destinations' settings items and locations); `Search/` and `Links/` (sidebar search and `pico://` links); `Panes/` (the six settings-pane layouts); `Shared/` (rows and icon tiles); and `Localizable.xcstrings`, the string catalog the compiler extracts into |
| `tools/` | zero-dependency TypeScript scripts run by Bun, with their tests: the adapter launcher writer, `build-pico.ts`, which compiles `pico` and generates the third-party notices, and the Keychain bridge's build and verification |
| `LICENSE`, `THIRD-PARTY-NOTICES.md` | Pico's MIT license, and the generated notices for everything `pico` bundles |
| `.agents/` | this project's own skills and rules, which harnesses load beside Workbench's, and its commit scopes |
| `.claude/settings.json`, `.omp/config.yml` | the harness declarations that load the Workbench package from `.workbench` |
| `scripts/bootstrap` | the first command after cloning: mise, the pinned tools, `mise run setup`, then `workbench project doctor` |
| `mise.toml` | the task graph — every routine command |
| `hk.pkl` | every git hook |
| `.github/workflows/` | `ci.yml` runs `mise run check` and the macOS checks; `workbench.yml` checks commit subjects and change files on pull requests; `prepare-release.yml` and `release.yml` release with Knope |
| `knope.toml`, `.changeset/`, `CHANGELOG.md` | the release configuration, the pending change files, and the changelog |
| `.env.schema` | the environment variables credentialed tasks read, declared for Varlock |
| `tsconfig.json` | strict TypeScript for the whole repository |
| `Project.swift` | the Mac app's project definition: target, sources and resources under `app/`, bundle identifier, deployment target, build settings |
| `Tuist.swift` | marks the repository root for Tuist |
| `Config/Version.xcconfig` | the app's version and build number; Knope writes `MARKETING_VERSION` in the release pull request |
| `.swift-format` | the Swift formatter's configuration |

The adapter lives in `adapter/`, with tests beside the code. `mise run acp:launcher` writes `.build/pico-acp`, the development launcher that runs from source; `mise run pico:build` compiles `.build/pico`, the executable the Homebrew formula ships. The app's sources live in `app/`, and `Project.swift` points the `Pico` target at them with globs, so a file added there is picked up by the next generation. `mise run macos:build` compiles the Debug app into `.build/macos`, and `mise run macos:run` opens it.

### Commands

Every tool runs through a mise task; `package.json` has no `scripts` block. Beyond the task interface every Workbench project has (`setup`, `check`, `fmt`, `status`, `validate`, `doctor` and the `beads:*` tasks):

| Task | Does |
| --- | --- |
| `mise run deps:install` | install dependencies from the committed lockfile |
| `mise run lint` | lint with Oxlint, applying safe fixes |
| `mise run typecheck` | type-check with `tsc` in strict mode |
| `mise run test` | run the tooling, skill-helper and adapter suites with Bun |
| `mise run acp:launcher` | write `.build/pico-acp`, the executable Sesh launches |
| `mise run acp:smoke` | drive `.build/pico-acp` through a real ACP session with the selected Pico credentials |
| `mise run acp:tck` | check `.build/pico-acp` against the ACP compatibility kit |
| `mise run pico:build` | compile `.build/pico`; fails when `THIRD-PARTY-NOTICES.md` no longer matches what it bundles (rerun `bun tools/build-pico.ts --outfile .build/pico --write-notices`) |
| `mise run pico:verify` | run `.build/pico` offline with a scratch home and a fake LM Studio server: version, the `pico` commands (discovery, the settings round trip, a refused change), initialize, a session on the saved default, tool execution, restart, list, load replay and resume with saved context |
| `mise run pico:smoke` | drive `.build/pico` through a real ACP session with the selected Pico credentials |
| `mise run pico:tck` | check `.build/pico` against the ACP compatibility kit |
| `mise run keychain:build` | compile the synchronous Keychain addon with Xcode's compiler |
| `mise run keychain:verify` | exercise native Keychain operations under unique synthetic service names, including no-dialog failure |
| `mise run pico:keychain-verify` | verify source/compiled SDK refresh persistence, restart and executable-replacement access without real credentials |
| `mise run macos:generate` | generate `Pico.xcodeproj` and `Pico.xcworkspace` from `Project.swift` |
| `mise run macos:open` | generate the project and open it in Xcode |
| `mise run macos:fmt` | format the Swift manifests and `app/` in place |
| `mise run macos:lint` | check the formatting of the Swift manifests and `app/` without rewriting it |
| `mise run macos:build` | build the Debug `Pico.app` into `.build/macos` |
| `mise run macos:run` | build the app and `.build/pico`, then open this checkout's app with `-PicoExecutable` pointing at that executable |
| `mise run macos:test` | build the app and run the native `PicoTests` suite |
| `mise run macos:check` | the native gate: formatting, generation, the build settings `xcodebuild` resolves, a Debug build of the app, and the native tests |
| `mise run macos:clean` | remove the generated project and Tuist's artifacts |
| `mise run release` | tag `v<version>` and publish the GitHub release; only `release.yml` runs it |

`mise run check` runs the Bun suites and `macos:check`, then `hk check --all` and `mise run validate`. The native check skips on non-macOS hosts, so Linux retains the workflow gate. CI's macOS job runs `macos:check` and `pico:verify` on the `xcode-27` runner image: building the app's macOS 27 floor needs the macOS 27 SDK, which `macos-latest` does not carry.

There is no `dev` or `start` task; the development launcher runs from source. Releases go through Knope. `prepare-release.yml` keeps a release pull request open on the `release` branch, showing the next version and its changelog entry. Merging it runs `release.yml`, which runs the gate and the macOS checks on the merged commit and then tags `v<version>` and publishes the GitHub release. The Homebrew formula follows by hand: a pull request to `markmals/homebrew-tap` moves `Formula/pico.rb` to the new tag and revision, the tap's CI builds the bottles, and labelling that pull request `pr-pull` publishes them. Merging the release pull request and that label are both publishing, so each needs the human's explicit confirmation.

Choose a change file's type by semantic versioning: `major` for a change that removes or breaks behavior users rely on, `minor` for new behavior, `patch` for a fix. While the version is 0.x, Knope applies `major` as a minor bump and `minor` as a patch bump.

### Runtime

Bun is the only JavaScript/TypeScript runtime, package manager, and test runner required by this repository. It runs `tools/`, skill helpers, the ACP adapter, and their tests. The Bun lockfile and exact dependency versions remain committed.

Existing `node:*` imports, including `node:test`, use Bun's compatibility implementations and do not require an external Node executable. Preserve supported APIs rather than rewriting working filesystem or subprocess code for a naming change. Use Bun for helper subprocesses and force package CLI execution through Bun so installed `node` shebangs cannot select a system runtime.

`tools/write-launcher.ts` is the tooling pattern: small modules, exported pure functions, and colocated behavioral tests.

Bun leaves lifecycle scripts for the transitive `onnxruntime-node` and `protobufjs` dependencies blocked; the package imports work with those scripts blocked, and `mise run setup` grants no blanket script trust. Optional native features have not been exercised — establish what a given feature needs before unblocking anything.

### Native app

One macOS target, `Pico`, bundle identifier `me.malstrom.pico`, deployment target macOS 27. No iOS target or Mac Catalyst. Swift 6 uses complete strict concurrency and `ExistentialAny`. The prototype does not configure App Sandbox integration or an entitlements file; the app reads and changes Pico's configuration by running `pico`'s commands ([proposal 0007](proposals/0007-pico-owned-configuration.md)).

`Project.swift` is the source of truth; Tuist generates the Xcode project from it and the generated `.xcodeproj` and `.xcworkspace` are ignored. Tuist is pinned in `mise.toml` and installs on macOS only; `swift`, `swift format`, `xcodebuild` and `xcrun` come from the selected Xcode rather than from mise. Nothing is Developer ID signed or notarized: the app's `CODE_SIGNING_ALLOWED` is `NO`, and `pico` carries only Bun's ad-hoc signature. Developer ID signing and notarization wait for a paid Apple Developer Program membership.

The app's configured deployment floor is macOS 27, the floor Mark chose for it ([proposal 0005](proposals/0005-mac-app-ui-workspace.md)). It belongs to the app alone: `pico`, the Homebrew executable, keeps its own supported range, and the packaged engine's compatibility with any floor remains unverified. Building the app therefore needs an Xcode carrying the macOS 27 SDK, which is why CI's macOS job names the `xcode-27` runner image instead of `macos-latest`.

The fixed-width window, fixed sidebar, back/forward history, search, and `pico://settings` links come from [proposal 0005](proposals/0005-mac-app-ui-workspace.md). Models and the Settings file row now use real command results. The app resolves `pico` from the `-PicoExecutable` launch argument or the standard Homebrew paths; it loads settings and models on window opening and entry to Models. Sample mode, its provider pages and logos, and simulated registration actions are gone. Remaining configuration controls are unconnected stubs. [`guides/refining-the-mac-app-ui.md`](guides/refining-the-mac-app-ui.md) describes the app's behavior and limits.

[`PROTOTYPE.md`](PROTOTYPE.md#native-macos-configuration-app) carries the app's design: the System Settings layout, the CodexBar-shaped provider and account configuration, what the app bundles, and how configuration reaches a session. It is the one place that design lives. Do not restate it here, in a second brief, or in a new skill.

### Preview

Pico's adapter preview is an installable or runnable stdio executable that the human launches from a real Sesh session and exercises. The companion app's preview is the build opened by `mise run macos:run`, using this checkout's compiled `pico`. Exercise model saves, reloading, and file-location actions as well as navigation and layout. A generated Xcode project or screenshot alone is not a working preview. A green `mise run check` proves the repository gate passes, not that either program functions.

### Hard rules

- **Never fabricate a capability.** A tool the adapter advertises must do what its description says, and a feature that is not implemented is absent from the tool list rather than present and inert. The app's remaining UI scaffold ([proposal 0005](proposals/0005-mac-app-ui-workspace.md)) may show visibly unconnected controls — disabled, or reading “Not connected”, and announced that way to accessibility clients too. Sample mode has been removed. A control must not report a value it does not have, or a save, sign-in, connection or other operational success it did not perform.
- **Never fall back silently.** When a model, a tool, a session, or a transport fails, the failure reaches the client with its cause. A stub that returns a plausible success is worse than an error.
- **Every agent-requested tool execution and delegated session is visible through ACP.** Report a shell operation's subprocess activity within its tool call rather than inventing separate calls for engine internals. A call whose entire effect is ACP plan state, today only a successful `todo`, is visible as that plan rather than as a tool call; a failed or cancelled one is still a tool call ([proposal 0006](proposals/0006-todo-plan-updates.md)).
- **Never rewrite the user's global OMP configuration, credentials, or existing terminal sessions.** Pico's sessions run on OMP's built-in defaults, Pico's fixed policy, and Pico's own settings. Remote provider credentials come only from explicit Pico Keychain references; terminal OMP credentials and ambient credential chains are not a fallback ([proposal 0009](proposals/0009-pico-credentials-and-provider-login.md)). Keep secrets out of ordinary files and diagnostics. Registering or changing the user's active Sesh agent still needs permission.
- **Never claim the prototype works without running it.** The evidence is a real Sesh session driving this adapter, exercising the behavior, and the output read in the same turn ([`.agents/rules/adapter-evidence.md`](.agents/rules/adapter-evidence.md)).
- **Never add Python or JavaScript eval, a built-in language server or automatic LSP hooks, or OMP's native task, agent and workpool delegation.** [`VISION.md`](VISION.md) carries the reasoning. Code intelligence comes from the user's own `intellisense` CLI through a visible execution tool, and delegation goes through real Sesh child sessions.
- **No build-tool wrappers.** Oxfmt, Oxlint, tsc, Bun and Tuist are invoked directly by mise tasks, and `swift format` comes from the selected Xcode. Do not add ESLint, Prettier, Biome, SwiftLint, a second Swift formatter, a `scripts` block, or a second task graph.
- **Scripts are TypeScript with zero dependencies**, with their tests beside them. No shell or Python scripts. The one exception is `scripts/bootstrap`, the POSIX shell script `workbench project init` writes, which must run before Bun or mise exists.
- **Never edit the generated `.xcodeproj` or `.xcworkspace`.** The next generation overwrites them and they are not in git. Change `Project.swift`.
- **Never add Swift source whose only purpose is to make something build.** A type added to fill a file, or a view that exists so a target compiles, is worse than no file. The remaining UI scaffold ([proposal 0005](proposals/0005-mac-app-ui-workspace.md)) is a deliberate exception: real, runnable layouts whose unconnected controls are described as such. Sample mode is no longer part of the app.
- **Never manufacture credentials or model availability.** Use public OMP SDK authentication and model-registry APIs through `pico`, with explicit GUI feedback when a supported account or model is unavailable.
- **Never invent a Sesh registration API.** Register through the path Sesh supports, with the user's permission, or leave registration to the user.
- **Never hand-edit `MARKETING_VERSION` or the `version` in `package.json`.** Knope writes both, from the change files, in the release pull request.

## Project skills and rules

`.agents/skills/` holds this project's own skills, which harnesses load beside Workbench's:

- Reasoning: `engineering-for-change` (how a design absorbs change, and whether an abstraction earns its cost), `compiling-agent-goals` (a written brief a fresh agent can execute), and `writing-escalation-briefs` (a decision that belongs to the human).
- Craft: `reviewing-code`, `simplifying-code`, `hardening-changes`, `verifying-invariants`, and `writing-technical-prose`.
- The Mac app: the Swift, SwiftUI, AppKit, App Intents, testing, localization, documentation and packaging skills, and `prototyping-apple-app-design`.

There is no skill for the adapter's platform; the ACP, OMP SDK and Sesh documentation the adapter is built against is listed in [`PROTOTYPE.md`](PROTOTYPE.md). A skill for this platform is itself a change that needs a proposal.

`.agents/rules/` holds this project's rules beside Workbench's: [`adapter-boundaries.md`](.agents/rules/adapter-boundaries.md) (where protocol code ends and engine and domain code begin) and [`adapter-evidence.md`](.agents/rules/adapter-evidence.md) (what proves the adapter works). `.agents/commit-scopes` lists the commit scopes this project adds to Workbench's.
