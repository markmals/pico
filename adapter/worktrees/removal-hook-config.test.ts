import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { RemovalHookConfiguration } from "./removal-hook-config.ts";

import { snapshotRemovalConfiguration } from "./removal-hook-config.ts";
import { findWorktrunk } from "./worktrunk.ts";

const roots: string[] = [];
afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

test("Worktrunk can render configured paths after removal snapshot disposal", async () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "pico-hook-render-")));
    roots.push(root);
    const checkout = path.join(root, "repo");
    const userConfig = path.join(root, "user.toml");
    const previous = {
        WORKTRUNK_CONFIG_PATH: process.env.WORKTRUNK_CONFIG_PATH,
        WORKTRUNK_SYSTEM_CONFIG_PATH: process.env.WORKTRUNK_SYSTEM_CONFIG_PATH,
    };
    const env = Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
    );
    for (const args of [
        ["init", "-qb", "main", checkout],
        [
            "-C",
            checkout,
            "-c",
            "user.name=Pico Test",
            "-c",
            "user.email=test@example.invalid",
            "commit",
            "--allow-empty",
            "-qm",
            "initial",
        ],
    ]) {
        const run = Bun.spawnSync(["git", ...args], { env, stdout: "pipe", stderr: "pipe" });
        expect(run.exitCode).toBe(0);
    }
    writeFileSync(userConfig, 'worktree-path = "../custom.{{ branch }}"\n');
    process.env.WORKTRUNK_CONFIG_PATH = userConfig;
    process.env.WORKTRUNK_SYSTEM_CONFIG_PATH = path.join(root, "absent-system.toml");
    let snapshot: RemovalHookConfiguration | undefined;
    try {
        const wt = findWorktrunk();
        snapshot = await snapshotRemovalConfiguration(wt, checkout);
        snapshot.dispose();
        const rendered = Bun.spawnSync(
            [
                wt,
                "-C",
                checkout,
                "step",
                "eval",
                "{{ expected_worktree_path_of_branch('feature') }}",
            ],
            { env: snapshot.env, stdout: "pipe", stderr: "pipe" },
        );
        expect(rendered.exitCode).toBe(0);
        expect(rendered.stdout.toString().trim()).toBe(path.join(root, "custom.feature"));
    } finally {
        snapshot?.dispose();
        for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
});
