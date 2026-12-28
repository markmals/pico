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
const configPaths = [
    "WORKTRUNK_CONFIG_PATH",
    "WORKTRUNK_PROJECT_CONFIG_PATH",
    "WORKTRUNK_SYSTEM_CONFIG_PATH",
] as const;

type Configuration = Record<string, unknown>;

export interface RemovalHookConfiguration {
    env: NodeJS.ProcessEnv;
    preRemoveReceipt: string | undefined;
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
        const restoreEnvironment =
            configPaths
                .map(name => {
                    const original = env[name];
                    if (original === undefined) return `unset ${name}`;
                    env[`PICO_ORIGINAL_${name}`] = original;
                    return `export ${name}="$PICO_ORIGINAL_${name}"; unset PICO_ORIGINAL_${name}`;
                })
                .join("\n") + "\n";
        const projects = z.record(z.record(z.unknown())).parse(selected.user.projects ?? {});
        if (selected.user.projects !== undefined) selected.user.projects = projects;
        const scopes = [selected.user, selected.project, ...Object.values(projects)];
        for (const scope of scopes) restoreHookEnvironment(scope, restoreEnvironment);
        env.WORKTRUNK_CONFIG_PATH = path.join(folder, "user.toml");
        env.WORKTRUNK_PROJECT_CONFIG_PATH = path.join(folder, "project.toml");
        env.WORKTRUNK_SYSTEM_CONFIG_PATH = path.join(folder, "absent-system.toml");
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
            writeFileSync(env.WORKTRUNK_CONFIG_PATH!, Bun.TOML.stringify(selected.user), {
                mode: 0o600,
            });
            writeFileSync(
                env.WORKTRUNK_PROJECT_CONFIG_PATH!,
                Bun.TOML.stringify(selected.project),
                { mode: 0o600 },
            );
        };
        save();
        return {
            env,
            preRemoveReceipt,
            omitPreRemove() {
                for (const scope of scopes) delete scope["pre-remove"];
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
): Promise<{ user: Configuration; project: Configuration }> {
    const shown = await runWorktrunk(wt, ["-C", checkout, "config", "show", "--format=json"]);
    const selected = configuration.parse(JSON.parse(shown.stdout));
    // config show can fail for approvals or list columns even though both hook sources loaded.
    if (
        (selected.user.exists && selected.user.config === null) ||
        (selected.project.exists && selected.project.config === null)
    ) {
        throw new WorktrunkError(`Could not load removal hook configuration:\n${shown.output}`);
    }
    return {
        user:
            selected.user.config ??
            (selected.system.exists && selected.system.path !== null
                ? (Bun.TOML.parse(readFileSync(selected.system.path, "utf8")) as Configuration)
                : {}),
        project: selected.project.config ?? {},
    };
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
