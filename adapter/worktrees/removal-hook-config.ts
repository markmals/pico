import { z } from "@oh-my-pi/pi-coding-agent";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { folderGitEnv } from "./git.ts";
import { runWorktrunk, WorktrunkError } from "./worktrunk.ts";

const source = z.object({ exists: z.boolean(), config: z.record(z.unknown()).nullable() });
const configuration = z.object({
    user: source,
    project: source,
    system: z.object({ path: z.string().nullable(), exists: z.boolean() }),
});
const command = z.union([z.string(), z.record(z.string())]);
const hook = z.union([command, z.array(command)]);
type Configuration = Record<string, unknown>;

interface SystemConfiguration {
    path: string;
    contents: string | undefined;
}

export interface RemovalHookConfiguration {
    env: NodeJS.ProcessEnv;
    /** Use --config, not an environment override: detached renderers need the original settings. */
    userConfigPath: string;
    preRemoveReceipt: string | undefined;
    assertSystemUnchanged(): void;
    omitPreRemove(): void;
    dispose(): void;
}

export async function snapshotRemovalConfiguration(
    wt: string,
    checkout: string,
): Promise<RemovalHookConfiguration> {
    const selected = await loadConfiguration(wt, checkout);
    const folder = mkdtempSync(path.join(tmpdir(), "pico-removal-hooks-"));
    const dispose = () => rmSync(folder, { recursive: true, force: true });
    try {
        const env = folderGitEnv();
        const originalProjectConfig = env.WORKTRUNK_PROJECT_CONFIG_PATH;
        if (originalProjectConfig !== undefined)
            env.PICO_ORIGINAL_WORKTRUNK_PROJECT_CONFIG_PATH = originalProjectConfig;
        const restoreEnvironment =
            originalProjectConfig === undefined
                ? "unset WORKTRUNK_PROJECT_CONFIG_PATH\n"
                : 'export WORKTRUNK_PROJECT_CONFIG_PATH="$PICO_ORIGINAL_WORKTRUNK_PROJECT_CONFIG_PATH"; unset PICO_ORIGINAL_WORKTRUNK_PROJECT_CONFIG_PATH\n';
        const projects = z.record(z.record(z.unknown())).parse(selected.user.projects ?? {});
        if (selected.user.projects !== undefined) selected.user.projects = projects;
        const scopes = [selected.user, selected.project, ...Object.values(projects)];
        for (const scope of scopes) restoreHookEnvironment(scope, restoreEnvironment);
        const userConfigPath = path.join(folder, "user.toml");
        const projectConfigPath = path.join(folder, "project.toml");
        env.WORKTRUNK_PROJECT_CONFIG_PATH = projectConfigPath;
        const hasPreRemove = scopes.some(scope => scope["pre-remove"] !== undefined);
        const preRemoveReceipt = hasPreRemove
            ? path.join(folder, "pre-remove-complete")
            : undefined;
        if (preRemoveReceipt !== undefined) {
            env.PICO_REMOVAL_RECEIPT = preRemoveReceipt;
            const existing = selected.project["pre-remove"];
            // A final blocking hook stops native removal after the user's hooks, before deletion.
            selected.project["pre-remove"] = [
                ...(existing === undefined ? [] : Array.isArray(existing) ? existing : [existing]),
                ': > "$PICO_REMOVAL_RECEIPT"; exit 1',
            ];
        }
        const save = () => {
            writeFileSync(userConfigPath, Bun.TOML.stringify(selected.user), {
                mode: 0o600,
            });
            writeFileSync(projectConfigPath, Bun.TOML.stringify(selected.project), { mode: 0o600 });
        };
        save();
        return {
            env,
            userConfigPath,
            preRemoveReceipt,
            assertSystemUnchanged() {
                const system = selected.system;
                if (
                    system !== undefined &&
                    readConfigurationSource(system.path) !== system.contents
                ) {
                    throw new WorktrunkError(
                        "Worktrunk's system configuration changed during cleanup. The worktree was kept; retry cleanup with the new configuration.",
                    );
                }
            },
            omitPreRemove() {
                // Empty hooks override the system layer; deleting the keys would reveal it again.
                for (const scope of scopes) scope["pre-remove"] = [];
                save();
            },
            dispose,
        };
    } catch (error) {
        dispose();
        throw error;
    }
}

async function loadConfiguration(
    wt: string,
    checkout: string,
): Promise<{
    user: Configuration;
    project: Configuration;
    system: SystemConfiguration | undefined;
}> {
    const shown = await runWorktrunk(wt, ["-C", checkout, "config", "show", "--format=json"]);
    const selected = configuration.parse(JSON.parse(shown.stdout));
    // config show can fail for approvals or list columns even though both hook sources loaded.
    if (
        (selected.user.exists && selected.user.config === null) ||
        (selected.project.exists && selected.project.config === null)
    ) {
        throw new WorktrunkError(`Could not load removal hook configuration:\n${shown.output}`);
    }
    const systemPath =
        selected.system.path === null ? undefined : path.resolve(checkout, selected.system.path);
    const system =
        systemPath === undefined
            ? undefined
            : {
                  path: systemPath,
                  contents: selected.system.exists ? readFileSync(systemPath, "utf8") : undefined,
              };
    return {
        user:
            selected.user.config ??
            (system?.contents === undefined
                ? {}
                : (Bun.TOML.parse(system.contents) as Configuration)),
        project: selected.project.config ?? {},
        system,
    };
}

function readConfigurationSource(file: string): string | undefined {
    try {
        return readFileSync(file, "utf8");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw error;
    }
}

function restoreHookEnvironment(config: Configuration, prefix: string): void {
    // Detached hooks outlive the snapshot. Nested wt commands must see the original environment.
    const prepend = (entry: z.infer<typeof command>) => {
        if (typeof entry === "string") return prefix + entry;
        return Object.fromEntries(
            Object.entries(entry).map(([name, template]) => [name, prefix + template]),
        );
    };
    for (const name of ["pre-remove", "post-remove"]) {
        if (config[name] === undefined) continue;
        const commands = hook.parse(config[name]);
        config[name] = Array.isArray(commands) ? commands.map(prepend) : prepend(commands);
    }
}
