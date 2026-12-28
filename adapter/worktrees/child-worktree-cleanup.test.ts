import { SessionManager } from "@oh-my-pi/pi-coding-agent";
import { afterEach, describe, expect, test } from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { waitUntil } from "../server/session-fixture.ts";
import { cleanUpChildWorktrees } from "./child-worktree-cleanup.ts";
import { ChildWorktreeRecords } from "./child-worktree-records.ts";

const roots: string[] = [];
const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
);

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
    const run = Bun.spawnSync(
        ["git", "-c", "user.name=Pico Test", "-c", "user.email=test@example.invalid", ...args],
        { cwd, env, stdout: "pipe", stderr: "pipe" },
    );
    if (run.exitCode !== 0) throw new Error(run.stderr.toString());
    return run.stdout.toString().trim();
}

function fixture() {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "pico-remove-hooks-")));
    roots.push(root);
    const checkout = path.join(root, "parent checkout");
    const worktree = path.join(root, "child checkout");
    const branch = "pico/review-123456";
    mkdirSync(path.join(checkout, ".config"), { recursive: true });
    git(checkout, "init", "-qb", "main");
    writeFileSync(path.join(checkout, "tracked.txt"), "original\n");
    git(checkout, "add", "tracked.txt");
    git(checkout, "commit", "-qm", "initial");
    git(checkout, "worktree", "add", "-qb", branch, worktree);
    const startingCommit = git(worktree, "rev-parse", "HEAD");
    const records = new ChildWorktreeRecords(SessionManager.inMemory(checkout));
    records.add({ repository: checkout, path: worktree, branch, startingCommit });
    const log = path.join(root, "hooks.log");
    const post = path.join(root, "post.log");
    const queries = {
        projects: async () => [],
        children: async () => [{ cwd: worktree, state: "idle", lastReply: "Done." }],
    };
    const hooks = (command: string) => {
        writeFileSync(
            path.join(checkout, ".config/wt.toml"),
            [
                "[pre-remove]",
                `save = '''printf 'pre:%s:%s:%s\\n' "$PWD" {{ branch }} {{ worktree_path }} >> '${log}'; ${command}'''`,
                "[post-remove]",
                `done = '''test ! -d {{ worktree_path }} && printf 'post:%s:%s:%s\\n' "$PWD" {{ branch }} {{ worktree_path }} >> '${post}' '''`,
            ].join("\n"),
        );
    };
    return { checkout, worktree, branch, startingCommit, records, queries, hooks, log, post };
}

const commit = "git -c user.name=Hook -c user.email=hook@example.invalid commit -qm saved";

describe("proposal.0010 changes made during pre-remove hooks", () => {
    test("a detached HEAD commit created by the hook keeps its worktree and content", async () => {
        const f = fixture();
        f.hooks(
            `git switch --quiet --detach && printf 'saved\\n' > saved.txt && git add saved.txt && ${commit}`,
        );

        const result = await cleanUpChildWorktrees(f.records, f.queries);

        expect(existsSync(f.worktree)).toBe(true);
        expect(git(f.worktree, "rev-parse", "HEAD")).not.toBe(f.startingCommit);
        expect(readFileSync(path.join(f.worktree, "saved.txt"), "utf8")).toBe("saved\n");
        expect(git(f.checkout, "rev-parse", f.branch)).toBe(f.startingCommit);
        expect(result.removals).toEqual([]);
        expect(existsSync(f.post)).toBe(false);
        expect(f.records.open).toEqual([]);
        await cleanUpChildWorktrees(f.records, f.queries);
        expect(readFileSync(f.log, "utf8")).toBe(`pre:${f.worktree}:${f.branch}:${f.worktree}\n`);
    });

    for (const [change, command, filename] of [
        [
            "branch commit",
            `printf 'saved\\n' > saved.txt && git add saved.txt && ${commit}`,
            "saved.txt",
        ],
        ["branch switch", "git switch --quiet -c saved", "tracked.txt"],
        ["untracked file", "printf 'saved\\n' > saved.txt", "saved.txt"],
        ["staged file", "printf 'saved\\n' > saved.txt && git add saved.txt", "saved.txt"],
        ["tracked edit", "printf 'saved\\n' > tracked.txt", "tracked.txt"],
    ] as const) {
        test(`a ${change} made by the hook keeps the worktree`, async () => {
            const f = fixture();
            f.hooks(command);

            const result = await cleanUpChildWorktrees(f.records, f.queries);

            expect(existsSync(path.join(f.worktree, filename))).toBe(true);
            expect(result.removals).toEqual([]);
            expect(existsSync(f.post)).toBe(false);
            expect(f.records.open).toEqual([]);
        });
    }

    test("unchanged removal runs the parent's hooks once with the child context", async () => {
        const f = fixture();
        f.hooks("true");

        const result = await cleanUpChildWorktrees(f.records, f.queries);

        expect(result.removals).toEqual([
            {
                worktree: {
                    repository: f.checkout,
                    path: f.worktree,
                    branch: f.branch,
                    startingCommit: f.startingCommit,
                },
            },
        ]);
        expect(existsSync(f.worktree)).toBe(false);
        expect(git(f.checkout, "branch", "--list", f.branch)).toBe("");
        expect(readFileSync(f.log, "utf8")).toBe(`pre:${f.worktree}:${f.branch}:${f.worktree}\n`);
        expect(await waitUntil(() => existsSync(f.post))).toBe(true);
        expect(readFileSync(f.post, "utf8")).toBe(`post:${f.checkout}:${f.branch}:${f.worktree}\n`);
    });

    test("post-remove commit variables still describe the removed child after the parent advances", async () => {
        const f = fixture();
        const metadata = path.join(path.dirname(f.checkout), "removed-commit");
        writeFileSync(
            path.join(f.checkout, ".config/wt.toml"),
            [
                "[post-remove]",
                `commit = '''printf '%s %s' {{ commit }} {{ short_commit }} > '${metadata}' '''`,
            ].join("\n"),
        );
        git(f.checkout, "commit", "--allow-empty", "-qm", "parent advanced");
        const shortCommit = git(f.checkout, "rev-parse", "--short", f.startingCommit);

        await cleanUpChildWorktrees(f.records, f.queries);

        expect(await waitUntil(() => existsSync(metadata))).toBe(true);
        expect(readFileSync(metadata, "utf8")).toBe(`${f.startingCommit} ${shortCommit}`);
    });

    test("a competing git switch cannot detach HEAD during the final removal", async () => {
        const f = fixture();
        const actualWt = Bun.which("wt", { PATH: process.env.PATH ?? "" });
        expect(actualWt).not.toBeNull();
        const commands = path.join(path.dirname(f.checkout), "commands");
        const attempted = path.join(commands, "attempt.json");
        mkdirSync(commands);
        const wrapper = path.join(commands, "wt");
        writeFileSync(
            wrapper,
            `#!${process.execPath}
const args = process.argv.slice(2);
if (args.includes("remove")) {
    const attempt = Bun.spawnSync(["git", "-C", ${JSON.stringify(f.worktree)}, "switch", "--detach"], { stdout: "pipe", stderr: "pipe" });
    await Bun.write(${JSON.stringify(attempted)}, JSON.stringify({ code: attempt.exitCode, error: attempt.stderr.toString() }));
}
const run = Bun.spawnSync([${JSON.stringify(actualWt)}, ...args], { stdin: "ignore", stdout: "inherit", stderr: "inherit" });
process.exit(run.exitCode);
`,
        );
        chmodSync(wrapper, 0o700);
        const previousPath = process.env.PATH;
        process.env.PATH = `${commands}:${previousPath ?? ""}`;
        try {
            const result = await cleanUpChildWorktrees(f.records, f.queries);
            const attempt = JSON.parse(readFileSync(attempted, "utf8"));
            expect(attempt.code).not.toBe(0);
            expect(attempt.error).toMatch(/(?:HEAD|index)\.lock/);
            expect(result.removals[0]?.error).toBeUndefined();
            expect(existsSync(f.worktree)).toBe(false);
        } finally {
            if (previousPath === undefined) delete process.env.PATH;
            else process.env.PATH = previousPath;
        }
    });

    test("an existing git lock is retained and cleanup releases only the lock it owns", async () => {
        const f = fixture();
        const headLock = `${git(f.worktree, "rev-parse", "--git-path", "HEAD")}.lock`;
        const indexLock = `${git(f.worktree, "rev-parse", "--git-path", "index")}.lock`;
        writeFileSync(indexLock, "other writer");

        const result = await cleanUpChildWorktrees(f.records, f.queries);

        expect(result.removals[0]?.error).toContain("EEXIST");
        expect(readFileSync(indexLock, "utf8")).toBe("other writer");
        expect(existsSync(headLock)).toBe(false);
        expect(existsSync(f.worktree)).toBe(true);
        expect(f.records.open).toHaveLength(1);
        rmSync(indexLock);
        const retried = await cleanUpChildWorktrees(f.records, f.queries);
        expect(retried.removals[0]?.error).toBeUndefined();
        expect(existsSync(f.worktree)).toBe(false);
    });

    test("post-remove keeps Worktrunk's legacy worktree variable", async () => {
        const f = fixture();
        writeFileSync(
            path.join(f.checkout, ".config/wt.toml"),
            `post-remove = '''printf '%s' {{ worktree }} > '${f.post}' '''\n`,
        );

        const result = await cleanUpChildWorktrees(f.records, f.queries);

        expect(result.removals[0]?.error).toBeUndefined();
        expect(await waitUntil(() => existsSync(f.post), 1000)).toBe(true);
        expect(readFileSync(f.post, "utf8")).toBe(f.worktree);
    });

    test("a linked parent selects its hooks but post-remove runs in the primary checkout", async () => {
        const f = fixture();
        const parent = path.join(path.dirname(f.checkout), "linked parent");
        git(f.checkout, "worktree", "add", "-qb", "parent", parent);
        mkdirSync(path.join(parent, ".config"));
        writeFileSync(
            path.join(parent, ".config/wt.toml"),
            `post-remove = '''printf '%s:%s:%s' "$PWD" {{ target }} {{ target_worktree_path }} > '${f.post}' '''\n`,
        );
        const records = new ChildWorktreeRecords(SessionManager.inMemory(parent));
        records.add({
            repository: parent,
            path: f.worktree,
            branch: f.branch,
            startingCommit: f.startingCommit,
        });

        await cleanUpChildWorktrees(records, f.queries);

        expect(await waitUntil(() => existsSync(f.post), 1000)).toBe(true);
        expect(readFileSync(f.post, "utf8")).toBe(`${f.checkout}:main:${f.checkout}`);
    });

    test("pre-remove cannot replace the selected project post-remove hook", async () => {
        const f = fixture();
        const config = path.join(f.checkout, ".config/wt.toml");
        f.hooks(`printf '\\n' > '${config}'`);

        const result = await cleanUpChildWorktrees(f.records, f.queries);

        expect(result.removals[0]?.error).toBeUndefined();
        expect(await waitUntil(() => existsSync(f.post), 1000)).toBe(true);
        expect(readFileSync(f.post, "utf8")).toBe(`post:${f.checkout}:${f.branch}:${f.worktree}\n`);
    });

    test("pre-remove cannot replace the selected user post-remove hook", async () => {
        const f = fixture();
        const userConfig = path.join(path.dirname(f.checkout), "user.toml");
        writeFileSync(userConfig, `post-remove = '''printf 'user' > '${f.post}' '''\n`);
        writeFileSync(
            path.join(f.checkout, ".config/wt.toml"),
            `pre-remove = '''printf '\\n' > '${userConfig}' '''\n`,
        );
        const previous = process.env.WORKTRUNK_CONFIG_PATH;
        process.env.WORKTRUNK_CONFIG_PATH = userConfig;
        try {
            const result = await cleanUpChildWorktrees(f.records, f.queries);
            expect(result.removals[0]?.error).toBeUndefined();
            expect(await waitUntil(() => existsSync(f.post), 1000)).toBe(true);
            expect(readFileSync(f.post, "utf8")).toBe("user");
        } finally {
            if (previous === undefined) delete process.env.WORKTRUNK_CONFIG_PATH;
            else process.env.WORKTRUNK_CONFIG_PATH = previous;
        }
    });

    test("post-remove does not inherit the primary branch's upstream", async () => {
        const f = fixture();
        git(f.checkout, "remote", "add", "origin", f.checkout);
        git(f.checkout, "update-ref", "refs/remotes/origin/main", f.startingCommit);
        git(f.checkout, "branch", "--set-upstream-to=origin/main", "main");
        writeFileSync(
            path.join(f.checkout, ".config/wt.toml"),
            `post-remove = '''printf '%s:%s' {% if upstream is defined %}{{ upstream }}{% else %}none{% endif %} {{ branch }} > '${f.post}' '''\n`,
        );

        const result = await cleanUpChildWorktrees(f.records, f.queries);

        expect(result.removals[0]?.error).toBeUndefined();
        expect(await waitUntil(() => existsSync(f.post), 1000)).toBe(true);
        expect(readFileSync(f.post, "utf8")).toBe(`none:${f.branch}`);
    });

    test("background post-remove commands retain the original configuration environment", async () => {
        const f = fixture();
        const userConfig = path.join(path.dirname(f.checkout), "user.toml");
        const release = path.join(path.dirname(f.checkout), "release");
        writeFileSync(userConfig, 'worktree-path = "../custom.{{ branch }}"\n');
        writeFileSync(
            path.join(f.checkout, ".config/wt.toml"),
            `post-remove = '''while [ ! -f '${release}' ]; do sleep 0.01; done; wt config show --format=json > '${f.post}' '''\n`,
        );
        const previous = process.env.WORKTRUNK_CONFIG_PATH;
        process.env.WORKTRUNK_CONFIG_PATH = userConfig;
        try {
            const result = await cleanUpChildWorktrees(f.records, f.queries);
            expect(result.removals[0]?.error).toBeUndefined();
            writeFileSync(release, "");
            expect(
                await waitUntil(
                    () => existsSync(f.post) && readFileSync(f.post, "utf8").includes('"system"'),
                    2000,
                ),
            ).toBe(true);
            const shown = JSON.parse(readFileSync(f.post, "utf8"));
            expect(shown.user.path).toBe(userConfig);
            expect(shown.user.config["worktree-path"]).toBe("../custom.{{ branch }}");
        } finally {
            writeFileSync(release, "");
            if (previous === undefined) delete process.env.WORKTRUNK_CONFIG_PATH;
            else process.env.WORKTRUNK_CONFIG_PATH = previous;
        }
    });

    for (const [kind, invalid] of [
        ["syntax", "[invalid"],
        ["type", "worktree-path = []"],
    ] as const) {
        test(`an invalid system configuration (${kind}) keeps the worktree despite a valid user file`, async () => {
            const f = fixture();
            f.hooks(":");
            const userConfig = path.join(path.dirname(f.checkout), "user.toml");
            const systemConfig = path.join(path.dirname(f.checkout), "system.toml");
            writeFileSync(userConfig, 'worktree-path = "../custom.{{ branch }}"\n');
            writeFileSync(systemConfig, invalid);
            const previous = {
                WORKTRUNK_CONFIG_PATH: process.env.WORKTRUNK_CONFIG_PATH,
                WORKTRUNK_SYSTEM_CONFIG_PATH: process.env.WORKTRUNK_SYSTEM_CONFIG_PATH,
            };
            process.env.WORKTRUNK_CONFIG_PATH = userConfig;
            process.env.WORKTRUNK_SYSTEM_CONFIG_PATH = systemConfig;
            try {
                const result = await cleanUpChildWorktrees(f.records, f.queries);
                expect(result.removals[0]?.error).toContain("system.toml");
                expect(existsSync(f.worktree)).toBe(true);
                expect(f.records.open).toHaveLength(1);
                expect(existsSync(f.log)).toBe(false);
                expect(existsSync(f.post)).toBe(false);
            } finally {
                for (const [key, value] of Object.entries(previous)) {
                    if (value === undefined) delete process.env[key];
                    else process.env[key] = value;
                }
            }
        });
    }

    test("a changed system hook configuration keeps the worktree until the next attempt", async () => {
        const f = fixture();
        f.hooks(":");
        const root = path.dirname(f.checkout);
        const userConfig = path.join(root, "user.toml");
        const systemConfig = path.join(root, "system.toml");
        const systemLog = path.join(root, "system.log");
        writeFileSync(userConfig, 'worktree-path = "../custom.{{ branch }}"\n');
        writeFileSync(
            systemConfig,
            `pre-remove = '''printf 'ran\\n' >> '${systemLog}'; printf '\\n' > '${systemConfig}' '''\n`,
        );
        const previous = {
            WORKTRUNK_CONFIG_PATH: process.env.WORKTRUNK_CONFIG_PATH,
            WORKTRUNK_SYSTEM_CONFIG_PATH: process.env.WORKTRUNK_SYSTEM_CONFIG_PATH,
        };
        process.env.WORKTRUNK_CONFIG_PATH = userConfig;
        process.env.WORKTRUNK_SYSTEM_CONFIG_PATH = systemConfig;
        try {
            const result = await cleanUpChildWorktrees(f.records, f.queries);
            expect(result.removals[0]?.error).toContain("system configuration changed");
            expect(existsSync(f.worktree)).toBe(true);
            expect(existsSync(f.post)).toBe(false);
            expect(readFileSync(systemLog, "utf8")).toBe("ran\n");
            const retried = await cleanUpChildWorktrees(f.records, f.queries);
            expect(retried.removals[0]?.error).toBeUndefined();
            expect(existsSync(f.worktree)).toBe(false);
            expect(readFileSync(systemLog, "utf8")).toBe("ran\n");
            expect(await waitUntil(() => existsSync(f.post), 1000)).toBe(true);
        } finally {
            for (const [key, value] of Object.entries(previous)) {
                if (value === undefined) delete process.env[key];
                else process.env[key] = value;
            }
        }
    });

    test("a malformed approvals file does not block an already approved removal", async () => {
        const f = fixture();
        f.hooks(":");
        const approvals = path.join(path.dirname(f.checkout), "approvals.toml");
        writeFileSync(approvals, "[invalid");
        const previous = process.env.WORKTRUNK_APPROVALS_PATH;
        process.env.WORKTRUNK_APPROVALS_PATH = approvals;
        try {
            const result = await cleanUpChildWorktrees(f.records, f.queries);
            expect(result.removals[0]?.error).toBeUndefined();
            expect(existsSync(f.worktree)).toBe(false);
            expect(f.records.open).toEqual([]);
            expect(await waitUntil(() => existsSync(f.post), 1000)).toBe(true);
        } finally {
            if (previous === undefined) delete process.env.WORKTRUNK_APPROVALS_PATH;
            else process.env.WORKTRUNK_APPROVALS_PATH = previous;
        }
    });

    test("a failed pre-remove hook keeps the worktree and record for a retry", async () => {
        const f = fixture();
        f.hooks("echo cannot-save >&2; exit 7");

        const result = await cleanUpChildWorktrees(f.records, f.queries);

        expect(result.removals[0]?.error).toContain("cannot-save");
        expect(existsSync(f.worktree)).toBe(true);
        expect(f.records.open.map(record => record.path)).toEqual([f.worktree]);
        expect(existsSync(f.post)).toBe(false);
    });
});
