import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createGitHubAppAuth } from "../api.ts";
import {
    createMockPool,
    createTestAuth,
    mockAccessToken,
    mockAppSlug,
    mockExpiresAt,
    mockInstallationId,
    mockOrgInstallation,
    mockRepoInstallation,
    mockSigner,
    mockToken,
} from "./helpers.ts";

describe("createGitHubAppAuth", () => {
    it("getToken returns a token for owner + repository", async () => {
        const { mockPool } = createMockPool();
        const auth = createTestAuth(mockPool, "test-owner", "test-repo");

        const token = await auth.getToken({
            owner: "test-owner",
            repositories: ["test-repo"],
            permissions: { contents: "read" },
        });

        assert.equal(token, mockToken);
    });

    it("getInstallationToken returns full token info", async () => {
        const { mockPool } = createMockPool();
        const auth = createTestAuth(mockPool, "test-owner", "test-repo");

        const result = await auth.getInstallationToken({
            owner: "test-owner",
            repositories: ["test-repo"],
            permissions: { contents: "read" },
        });

        assert.equal(result.token, mockToken);
        assert.equal(result.expiresAt, mockExpiresAt);
        assert.equal(result.installationId, mockInstallationId);
        assert.equal(result.appSlug, mockAppSlug);
        assert.deepEqual(result.repositories, ["test-repo"]);
    });

    it("discovers org installation when owner set without repositories", async () => {
        const { mockPool } = createMockPool();
        mockOrgInstallation(mockPool, "test-org");
        mockAccessToken(mockPool);

        const auth = createGitHubAppAuth({
            appClientId: "Iv1.test-client-id",
            signer: mockSigner,
        });

        const token = await auth.getToken({ owner: "test-org" });
        assert.equal(token, mockToken);
    });

    it("falls back to user installation when org returns 404", async () => {
        const { mockAgent, mockPool } = createMockPool();

        mockPool
            .intercept({ path: "/orgs/test-user/installation", method: "GET" })
            .reply(404, { message: "Not Found" }, { headers: { "content-type": "application/json" } });
        mockPool
            .intercept({ path: "/users/test-user/installation", method: "GET" })
            .reply(200, { id: mockInstallationId, app_slug: mockAppSlug }, {
                headers: { "content-type": "application/json" },
            });
        mockAccessToken(mockPool);

        const auth = createGitHubAppAuth({
            appClientId: "Iv1.test-client-id",
            signer: mockSigner,
        });

        const token = await auth.getToken({ owner: "test-user" });
        assert.equal(token, mockToken);

        const paths = mockAgent.getCallHistory()!.calls().map((c) => c.path);
        assert.ok(paths.includes("/orgs/test-user/installation"));
        assert.ok(paths.includes("/users/test-user/installation"));
    });

    it("discovers enterprise installation", async () => {
        const { mockPool } = createMockPool();

        mockPool
            .intercept({ path: "/enterprises/test-enterprise/installation", method: "GET" })
            .reply(200, { id: mockInstallationId, app_slug: mockAppSlug }, {
                headers: { "content-type": "application/json" },
            });
        mockAccessToken(mockPool);

        const auth = createGitHubAppAuth({
            appClientId: "Iv1.test-client-id",
            signer: mockSigner,
        });

        const token = await auth.getToken({ enterprise: "test-enterprise" });
        assert.equal(token, mockToken);
    });

    it("rejects enterprise combined with owner", async () => {
        const { mockPool } = createMockPool();
        const auth = createTestAuth(mockPool, "x", "y");

        await assert.rejects(
            auth.getToken({ enterprise: "e", owner: "o" }),
            /Cannot use 'enterprise'/,
        );
    });

    it("rejects enterprise combined with repositories", async () => {
        const { mockPool } = createMockPool();
        const auth = createTestAuth(mockPool, "x", "y");

        await assert.rejects(
            auth.getToken({ enterprise: "e", repositories: ["r"] }),
            /Cannot use 'enterprise'/,
        );
    });

    it("rejects missing appClientId", () => {
        assert.throws(
            () => createGitHubAppAuth({ appClientId: "", signer: mockSigner }),
            /appClientId is required/,
        );
    });

    it("rejects missing signer", () => {
        assert.throws(
            () => createGitHubAppAuth({ appClientId: "id", signer: undefined as any }),
            /signer is required/,
        );
    });

    it("validates permission levels", async () => {
        const { mockPool } = createMockPool();
        const auth = createTestAuth(mockPool, "o", "r");

        await assert.rejects(
            auth.getToken({ owner: "o", repositories: ["r"], permissions: { contents: "invalid" as any } }),
            /Invalid permission level/,
        );
    });

    it("validates permission names", async () => {
        const { mockPool } = createMockPool();
        const auth = createTestAuth(mockPool, "o", "r");

        await assert.rejects(
            auth.getToken({ owner: "o", repositories: ["r"], permissions: { "bad name!": "read" } }),
            /Invalid permission name/,
        );
    });

    it("rejects owner mismatch in repository names via normalizeRepositoryTarget", async () => {
        const { normalizeRepositoryTarget } = await import("../api.ts");
        assert.throws(
            () => normalizeRepositoryTarget("owner-a", ["owner-b/repo"], undefined),
            /does not match/,
        );
    });

    it("parses owner/repo format in repositories via normalizeRepositoryTarget", async () => {
        const { mockPool } = createMockPool();
        const { normalizeRepositoryTarget } = await import("../api.ts");

        const result = normalizeRepositoryTarget("my-org", ["my-org/my-repo"], undefined);
        assert.equal(result.owner, "my-org");
        assert.deepEqual(result.repositories, ["my-repo"]);

        // Now use the normalized values with the API
        mockRepoInstallation(mockPool, "my-org", "my-repo");
        mockAccessToken(mockPool);

        const auth = createGitHubAppAuth({
            appClientId: "Iv1.test-client-id",
            signer: mockSigner,
        });

        const token = await auth.getToken({ owner: result.owner, repositories: result.repositories });
        assert.equal(token, mockToken);
    });

    it("uses defaultOwner when owner is omitted", async () => {
        const { mockPool } = createMockPool();
        mockRepoInstallation(mockPool, "default-org", "some-repo");
        mockAccessToken(mockPool);

        const auth = createGitHubAppAuth({
            appClientId: "Iv1.test-client-id",
            signer: mockSigner,
            defaultOwner: "default-org",
        });

        const token = await auth.getToken({ repositories: ["some-repo"] });
        assert.equal(token, mockToken);
    });

    it("revokeToken calls DELETE /installation/token", async () => {
        const { mockAgent, mockPool } = createMockPool();

        mockPool
            .intercept({ path: "/installation/token", method: "DELETE" })
            .reply(204);

        const auth = createGitHubAppAuth({
            appClientId: "Iv1.test-client-id",
            signer: mockSigner,
        });

        await auth.revokeToken("ghs_some_token");

        const calls = mockAgent.getCallHistory()!.calls();
        assert.equal(calls.length, 1);
        assert.equal(calls[0]!.method, "DELETE");
        assert.equal(calls[0]!.path, "/installation/token");
    });

    it("retries on 500 errors", async () => {
        const { mockPool } = createMockPool();

        // First attempt: 500
        mockPool
            .intercept({ path: "/repos/o/r/installation", method: "GET" })
            .reply(500, "Internal Server Error");
        // Second attempt: success
        mockRepoInstallation(mockPool, "o", "r");
        mockAccessToken(mockPool);

        const auth = createGitHubAppAuth({
            appClientId: "Iv1.test-client-id",
            signer: mockSigner,
        });

        const token = await auth.getToken({
            owner: "o",
            repositories: ["r"],
        });
        assert.equal(token, mockToken);
    });

    it("does not retry on 4xx errors", async () => {
        const { mockPool } = createMockPool();

        mockPool
            .intercept({ path: "/repos/o/r/installation", method: "GET" })
            .reply(403, "Forbidden");

        const auth = createGitHubAppAuth({
            appClientId: "Iv1.test-client-id",
            signer: mockSigner,
        });

        await assert.rejects(
            auth.getToken({ owner: "o", repositories: ["r"] }),
            /403/,
        );
    });

    it("works with custom githubApiUrl", async () => {
        const { mockPool } = createMockPool("https://ghe.example.com");

        mockPool
            .intercept({ path: "/api/v3/repos/o/r/installation", method: "GET" })
            .reply(200, { id: mockInstallationId, app_slug: mockAppSlug }, {
                headers: { "content-type": "application/json" },
            });
        mockPool
            .intercept({ path: `/api/v3/app/installations/${mockInstallationId}/access_tokens`, method: "POST" })
            .reply(201, { token: mockToken, expires_at: mockExpiresAt }, {
                headers: { "content-type": "application/json" },
            });

        const auth = createGitHubAppAuth({
            appClientId: "Iv1.test-client-id",
            signer: mockSigner,
            githubApiUrl: "https://ghe.example.com/api/v3",
        });

        const token = await auth.getToken({ owner: "o", repositories: ["r"] });
        assert.equal(token, mockToken);
    });

    it("caches installation discovery across calls", async () => {
        const { mockPool } = createMockPool();
        mockRepoInstallation(mockPool, "o", "r");
        // Two token mints, but only one installation lookup
        mockAccessToken(mockPool);
        mockAccessToken(mockPool);

        const auth = createGitHubAppAuth({
            appClientId: "Iv1.test-client-id",
            signer: mockSigner,
            refreshWindowMs: 0,
        });

        const t1 = await auth.getToken({ owner: "o", repositories: ["r"] });
        const t2 = await auth.getToken({ owner: "o", repositories: ["r"] });
        assert.equal(t1, mockToken);
        assert.equal(t2, mockToken);
    });

    it("returns cached token when not expired", async () => {
        const { mockAgent, mockPool } = createMockPool();
        mockRepoInstallation(mockPool, "o", "r");
        // Only one access token mock — second call should use cache
        mockAccessToken(mockPool);

        const auth = createGitHubAppAuth({
            appClientId: "Iv1.test-client-id",
            signer: mockSigner,
        });

        const t1 = await auth.getToken({ owner: "o", repositories: ["r"] });
        const t2 = await auth.getToken({ owner: "o", repositories: ["r"] });
        assert.equal(t1, mockToken);
        assert.equal(t2, mockToken);
    });

    it("throws on invalid JSON response", async () => {
        const { mockPool } = createMockPool();

        mockPool
            .intercept({ path: "/repos/o/r/installation", method: "GET" })
            .reply(200, "not json", { headers: { "content-type": "text/plain" } });

        const auth = createGitHubAppAuth({
            appClientId: "Iv1.test-client-id",
            signer: mockSigner,
        });

        await assert.rejects(
            auth.getToken({ owner: "o", repositories: ["r"] }),
            /invalid JSON/,
        );
    });

    it("throws on failed revocation", async () => {
        const { mockPool } = createMockPool();

        mockPool
            .intercept({ path: "/installation/token", method: "DELETE" })
            .reply(401, "Unauthorized");

        const auth = createGitHubAppAuth({
            appClientId: "Iv1.test-client-id",
            signer: mockSigner,
        });

        await assert.rejects(
            auth.revokeToken("ghs_bad_token"),
            /Could not revoke/,
        );
    });

    it("re-throws non-404 errors during org installation lookup", async () => {
        const { mockPool } = createMockPool();

        // 403 is not retryable and not 404, so it should re-throw immediately
        mockPool
            .intercept({ path: "/orgs/o/installation", method: "GET" })
            .reply(403, "Forbidden");

        const auth = createGitHubAppAuth({
            appClientId: "Iv1.test-client-id",
            signer: mockSigner,
        });

        await assert.rejects(
            auth.getToken({ owner: "o" }),
            /403/,
        );
    });
});
