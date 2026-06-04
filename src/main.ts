import * as core from "@actions/core";
import { DefaultAzureCredential } from "@azure/identity";

import {
    createGitHubAppAuth,
    normalizeRepositoryTarget,
    type PermissionLevel,
    type Permissions,
    splitRepositoryNames,
} from "./api";
import { createKeyVaultSdkSigner } from "./keyVaultSdkSigner";
import { ensureNativeProxySupport } from "./proxy";

const isPostStateName = "is-post";

const permissionInputNames = [
    "actions",
    "administration",
    "artifact-metadata",
    "attestations",
    "checks",
    "codespaces",
    "contents",
    "custom-properties-for-organizations",
    "dependabot-secrets",
    "deployments",
    "discussions",
    "email-addresses",
    "enterprise-custom-properties-for-organizations",
    "environments",
    "followers",
    "git-ssh-keys",
    "gpg-keys",
    "interaction-limits",
    "issues",
    "members",
    "merge-queues",
    "metadata",
    "organization-administration",
    "organization-announcement-banners",
    "organization-copilot-seat-management",
    "organization-custom-org-roles",
    "organization-custom-properties",
    "organization-custom-roles",
    "organization-events",
    "organization-hooks",
    "organization-packages",
    "organization-personal-access-token-requests",
    "organization-personal-access-tokens",
    "organization-plan",
    "organization-projects",
    "organization-secrets",
    "organization-self-hosted-runners",
    "organization-user-blocking",
    "packages",
    "pages",
    "profile",
    "pull-requests",
    "repository-custom-properties",
    "repository-hooks",
    "repository-projects",
    "secret-scanning-alerts",
    "secrets",
    "security-events",
    "single-file",
    "starring",
    "statuses",
    "team-discussions",
    "vulnerability-alerts",
    "workflows",
] as const;

function requiredValue(value: string | undefined, message: string): string {
    if (!value) {
        throw new Error(message);
    }
    return value;
}

function permissionKeyFromInputName(inputName: string): string {
    return inputName.replaceAll("-", "_");
}

function getPermissions(): Permissions | undefined {
    const permissions: Permissions = {};
    for (const inputName of permissionInputNames) {
        const value = core.getInput(`permission-${inputName}`);
        if (value) {
            permissions[permissionKeyFromInputName(inputName)] = value as PermissionLevel;
        }
    }
    return Object.keys(permissions).length === 0 ? undefined : permissions;
}

function getAppClientId(): string {
    return requiredValue(core.getInput("client-id"), "client-id must be provided");
}

function getDefaultRepository(): { owner: string; repository: string; } {
    const [owner, repository] = (process.env["GITHUB_REPOSITORY"] ?? "").split("/");
    return {
        owner: requiredValue(owner, "GITHUB_REPOSITORY must be set when owner and repositories are omitted"),
        repository: requiredValue(repository, "GITHUB_REPOSITORY must include owner and repository"),
    };
}

function getDefaultOwner(): string {
    return requiredValue(
        process.env["GITHUB_REPOSITORY_OWNER"],
        "GITHUB_REPOSITORY_OWNER must be set when owner is omitted",
    );
}

function getTokenOptions(): {
    owner?: string;
    repositories?: string[];
    enterprise?: string;
    permissions?: Permissions;
} {
    const enterprise = core.getInput("enterprise");
    const owner = core.getInput("owner");
    const repositories = splitRepositoryNames(core.getInput("repositories"));
    const permissions = getPermissions();

    if (enterprise) {
        if (owner || repositories.length > 0) {
            throw new Error("Cannot use 'enterprise' input with 'owner' or 'repositories' inputs");
        }
        return { enterprise, permissions };
    }

    if (!owner && repositories.length === 0) {
        const defaultRepository = getDefaultRepository();
        return { owner: defaultRepository.owner, repositories: [defaultRepository.repository], permissions };
    }

    if (owner && repositories.length === 0) {
        return { owner, permissions };
    }

    return { ...normalizeRepositoryTarget(owner || undefined, repositories, getDefaultOwner()), permissions };
}

function tokenExpiresIn(expiresAt: string): number {
    return Math.round((new Date(expiresAt).getTime() - Date.now()) / 1000);
}

function getGitHubAuth() {
    const keyId = core.getInput("key-id", { required: true });
    return createGitHubAppAuth({
        appClientId: getAppClientId(),
        signer: createKeyVaultSdkSigner(keyId, new DefaultAzureCredential()),
        githubApiUrl: core.getInput("github-api-url") || "https://api.github.com",
    });
}

export async function main(): Promise<void> {
    try {
        ensureNativeProxySupport();
        core.saveState(isPostStateName, "true");

        const githubAuth = getGitHubAuth();
        const installationToken = await githubAuth.getInstallationToken(getTokenOptions());

        core.setSecret(installationToken.token);
        core.setOutput("token", installationToken.token);
        core.setOutput("expires-at", installationToken.expiresAt);
        core.setOutput("installation-id", installationToken.installationId.toString());
        core.setOutput("app-slug", installationToken.appSlug);

        if (!core.getBooleanInput("skip-token-revoke")) {
            core.saveState("token", installationToken.token);
            core.saveState("expiresAt", installationToken.expiresAt);
        }
    } catch (error) {
        core.setFailed(error instanceof Error ? error.message : String(error));
    }
}

export async function post(): Promise<void> {
    try {
        if (core.getBooleanInput("skip-token-revoke")) {
            core.info("Token revocation was skipped");
            return;
        }

        const token = core.getState("token");
        if (!token) {
            core.info("Token is not set");
            return;
        }

        const expiresAt = core.getState("expiresAt");
        if (expiresAt && tokenExpiresIn(expiresAt) < 0) {
            core.info("Token expired, skipping token revocation");
            return;
        }

        ensureNativeProxySupport();
        await getGitHubAuth().revokeToken(token);
        core.info("Token revoked");
    } catch (error) {
        core.warning(`Token revocation failed: ${error instanceof Error ? error.message : String(error)}`);
    }
}

if (core.getState(isPostStateName) === "true") {
    void post();
} else {
    void main();
}
