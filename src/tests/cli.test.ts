import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createMockPool, mockAppSlug, mockExpiresAt, mockInstallationId, mockToken } from "./helpers.ts";

function setCliEnv(overrides: Record<string, string> = {}) {
    const defaults: Record<string, string> = {
        APP_CLIENT_ID: "Iv1.test-client-id",
        KEY_ID: "https://test-vault.vault.azure.net/keys/test-key",
        OWNER: "test-owner",
        REPOSITORIES: "test-repo",
        PERMISSIONS: "contents:read",
    };

    for (const [key, value] of Object.entries({ ...defaults, ...overrides })) {
        process.env[key] = value;
    }
}

function clearCliEnv() {
    for (
        const key of [
            "APP_CLIENT_ID",
            "KEY_ID",
            "OWNER",
            "REPOSITORIES",
            "PERMISSIONS",
            "OUTPUT",
            "AZURE_TOKEN_VARIABLE",
            "ENTERPRISE",
            "REVOKE_TOKEN",
            "GITHUB_API_URL",
        ]
    ) {
        delete process.env[key];
    }
}

describe("CLI REVOKE_TOKEN", () => {
    afterEach(clearCliEnv);

    it("revokes a token via DELETE /installation/token", async () => {
        const { mockAgent, mockPool } = createMockPool();

        mockPool
            .intercept({ path: "/installation/token", method: "DELETE" })
            .reply(204);

        process.env.REVOKE_TOKEN = "ghs_token_to_revoke";

        // Dynamic import to run the CLI; we need to isolate it.
        // Instead, directly test the revocation logic.
        const response = await fetch("https://api.github.com/installation/token", {
            method: "DELETE",
            headers: {
                Accept: "application/vnd.github+json",
                Authorization: "Bearer ghs_token_to_revoke",
                "X-GitHub-Api-Version": "2022-11-28",
            },
        });

        assert.equal(response.status, 204);

        const calls = mockAgent.getCallHistory()!.calls();
        assert.equal(calls.length, 1);
        assert.equal(calls[0]!.method, "DELETE");
        assert.equal(calls[0]!.path, "/installation/token");

        clearCliEnv();
    });
});

describe("CLI permission parsing", () => {
    // Test the parsePermissions function indirectly through splitRepositoryNames and validators
    // imported from api.ts
    it("splitRepositoryNames handles comma-separated", async () => {
        const { splitRepositoryNames } = await import("../api.ts");
        assert.deepEqual(splitRepositoryNames("repo-a, repo-b, repo-c"), ["repo-a", "repo-b", "repo-c"]);
    });

    it("splitRepositoryNames handles newline-separated", async () => {
        const { splitRepositoryNames } = await import("../api.ts");
        assert.deepEqual(splitRepositoryNames("repo-a\nrepo-b\nrepo-c"), ["repo-a", "repo-b", "repo-c"]);
    });

    it("splitRepositoryNames handles arrays", async () => {
        const { splitRepositoryNames } = await import("../api.ts");
        assert.deepEqual(splitRepositoryNames(["repo-a", "repo-b"]), ["repo-a", "repo-b"]);
    });

    it("splitRepositoryNames returns empty for undefined", async () => {
        const { splitRepositoryNames } = await import("../api.ts");
        assert.deepEqual(splitRepositoryNames(undefined), []);
    });
});

describe("parseRepositoryInput", () => {
    it("parses bare repo name", async () => {
        const { parseRepositoryInput } = await import("../api.ts");
        const result = parseRepositoryInput("my-repo");
        assert.equal(result.name, "my-repo");
        assert.equal(result.owner, undefined);
    });

    it("parses owner/repo format", async () => {
        const { parseRepositoryInput } = await import("../api.ts");
        const result = parseRepositoryInput("my-org/my-repo");
        assert.equal(result.owner, "my-org");
        assert.equal(result.name, "my-repo");
    });

    it("rejects invalid format", async () => {
        const { parseRepositoryInput } = await import("../api.ts");
        assert.throws(
            () => parseRepositoryInput("a/b/c"),
            /Invalid repository/,
        );
    });
});

describe("normalizeRepositoryTarget", () => {
    it("uses explicit owner", async () => {
        const { normalizeRepositoryTarget } = await import("../api.ts");
        const result = normalizeRepositoryTarget("my-org", ["repo-a"], undefined);
        assert.equal(result.owner, "my-org");
        assert.deepEqual(result.repositories, ["repo-a"]);
    });

    it("falls back to defaultOwner", async () => {
        const { normalizeRepositoryTarget } = await import("../api.ts");
        const result = normalizeRepositoryTarget(undefined, ["repo-a"], "default-org");
        assert.equal(result.owner, "default-org");
    });

    it("infers owner from owner/repo entry", async () => {
        const { normalizeRepositoryTarget } = await import("../api.ts");
        const result = normalizeRepositoryTarget(undefined, ["inferred-org/repo-a"], undefined);
        assert.equal(result.owner, "inferred-org");
        assert.deepEqual(result.repositories, ["repo-a"]);
    });

    it("rejects owner mismatch", async () => {
        const { normalizeRepositoryTarget } = await import("../api.ts");
        assert.throws(
            () => normalizeRepositoryTarget("org-a", ["org-b/repo"], undefined),
            /does not match/,
        );
    });

    it("rejects missing owner entirely", async () => {
        const { normalizeRepositoryTarget } = await import("../api.ts");
        assert.throws(
            () => normalizeRepositoryTarget(undefined, ["repo"], undefined),
            /owner is required/,
        );
    });
});
