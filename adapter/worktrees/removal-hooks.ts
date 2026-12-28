import { existsSync } from "node:fs";

import { snapshotRemovalConfiguration } from "./removal-hook-config.ts";
import { removeWorktree, WorktrunkError } from "./worktrunk.ts";

export interface RemovalHooks {
    runPreRemove(): Promise<void>;
    remove(): Promise<void>;
    dispose(): void;
}

/** Keeps Worktrunk responsible for hook context while pausing before the final safety check. */
export async function prepareRemovalHooks(
    wt: string,
    request: { checkout: string; worktree: string },
): Promise<RemovalHooks> {
    const snapshot = await snapshotRemovalConfiguration(wt, request.checkout);
    const removal = { ...request, force: false, userConfigPath: snapshot.userConfigPath };
    return {
        async runPreRemove() {
            snapshot.assertSystemUnchanged();
            if (snapshot.preRemoveReceipt === undefined) return;
            try {
                await removeWorktree(wt, removal, snapshot.env);
            } catch (error) {
                if (existsSync(snapshot.preRemoveReceipt)) return;
                throw error;
            }
            throw new WorktrunkError("Worktrunk did not stop at Pico's pre-remove safety check.");
        },
        async remove() {
            snapshot.assertSystemUnchanged();
            snapshot.omitPreRemove();
            await removeWorktree(wt, removal, snapshot.env);
        },
        dispose: snapshot.dispose,
    };
}
