import { ManagedIdentityCredential } from "@azure/identity";
import { CryptographyClient } from "@azure/keyvault-keys";

const defaultRefreshWindowMs = 5 * 60 * 1000;

/**
 * @template T
 * @param {T | null | undefined} value
 * @param {string} message
 * @returns {T}
 */
function assertValue(value, message) {
    if (!value) {
        throw new Error(message);
    }
    return value;
}

/**
 * @param {string} value
 * @returns {string}
 */
function base64url(value) {
    return Buffer.from(value).toString("base64url");
}

/** @param {string[] | string | undefined} repositories */
function splitRepositoryNames(repositories) {
    if (Array.isArray(repositories)) {
        return repositories.map(repo => `${repo}`.trim()).filter(Boolean);
    }
    if (typeof repositories === "string") {
        return repositories.split(/[,\n]/).map(repo => repo.trim()).filter(Boolean);
    }
    return [];
}

/**
 * @param {unknown} value
 * @returns {unknown}
 */
function stableObject(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        return value;
    }

    return Object.fromEntries(
        Object.entries(value)
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([key, entry]) => [key, stableObject(entry)]),
    );
}

/**
 * @param {string} jwt
 * @param {boolean} [json]
 * @returns {Record<string, string>}
 */
function githubHeaders(jwt, json = false) {
    return {
        "Accept": "application/vnd.github+json",
        "Authorization": `Bearer ${jwt}`,
        ...(json ? { "Content-Type": "application/json" } : {}),
        "X-GitHub-Api-Version": "2022-11-28",
    };
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @param {string} property
 * @param {string} failureMessage
 * @returns {number}
 */
function requiredIntegerProperty(value, property, failureMessage) {
    const propertyValue = isRecord(value) ? value[property] : undefined;
    if (typeof propertyValue !== "number" || !Number.isInteger(propertyValue)) {
        throw new Error(failureMessage);
    }
    return propertyValue;
}

/**
 * @param {unknown} value
 * @param {string} property
 * @param {string} failureMessage
 * @returns {string}
 */
function requiredStringProperty(value, property, failureMessage) {
    const propertyValue = isRecord(value) ? value[property] : undefined;
    if (typeof propertyValue !== "string" || !propertyValue) {
        throw new Error(failureMessage);
    }
    return propertyValue;
}

/**
 * @param {string} key
 */
function validatePermissionName(key) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
        throw new Error(`Invalid permission name: ${key}`);
    }
}

/**
 * @param {string} key
 * @param {unknown} level
 * @returns {"read" | "write" | "admin"}
 */
function validatePermissionLevel(key, level) {
    if (level !== "read" && level !== "write" && level !== "admin") {
        throw new Error(`Invalid permission level for ${key}: ${level}`);
    }
    return level;
}

/**
 * @param {unknown} value
 * @returns {Record<string, "read" | "write" | "admin">}
 */
function validatePermissions(value) {
    if (!isRecord(value)) {
        throw new Error("permissions must be an object");
    }

    /** @type {Record<string, "read" | "write" | "admin">} */
    const permissions = {};
    for (const [key, level] of Object.entries(value)) {
        validatePermissionName(key);
        permissions[key] = validatePermissionLevel(key, level);
    }

    if (Object.keys(permissions).length === 0) {
        throw new Error("permissions must contain at least one permission");
    }
    return permissions;
}

/**
 * @param {string | URL} url
 * @param {RequestInit} init
 * @param {string} failureMessage
 * @returns {Promise<unknown>}
 */
async function requestJson(url, init, failureMessage) {
    const response = await fetch(url, init);
    const body = await response.text();
    if (!response.ok) {
        throw new Error(`${failureMessage}: ${response.status} ${response.statusText}`);
    }
    try {
        return JSON.parse(body);
    }
    catch {
        throw new Error(`${failureMessage}: GitHub returned invalid JSON`);
    }
}

/**
 * Creates a GitHub App token provider backed by an Azure Key Vault sign-only key.
 *
 * @param {{
 *   appClientId: string,
 *   keyId: string,
 *   credential?: import("@azure/core-auth").TokenCredential,
 *   defaultOwner?: string,
 *   refreshWindowMs?: number,
 * }} options
 */
export function createGitHubAppKeyVaultAuth(options) {
    assertValue(options?.appClientId, "appClientId is required");
    assertValue(options?.keyId, "keyId is required");

    const appClientId = options.appClientId;
    const keyId = options.keyId;
    const credential = options.credential ?? new ManagedIdentityCredential();
    const cryptographyClient = new CryptographyClient(keyId, credential);
    const defaultOwner = options.defaultOwner;
    const refreshWindowMs = options.refreshWindowMs ?? defaultRefreshWindowMs;
    const installationIdCache = new Map();
    const tokenCache = new Map();

    async function createJwt() {
        const now = Math.floor(Date.now() / 1000);
        const iat = now - 60;
        const exp = now + 9 * 60;
        const header = base64url(JSON.stringify({ typ: "JWT", alg: "RS256" }));
        const payload = base64url(JSON.stringify({ iat, exp, iss: appClientId }));
        const signingInput = `${header}.${payload}`;
        const signature = await cryptographyClient.signData("RS256", Buffer.from(signingInput));
        return {
            jwt: `${signingInput}.${Buffer.from(signature.result).toString("base64url")}`,
            expiresAt: new Date(exp * 1000).toISOString(),
        };
    }

    /**
     * @param {{ owner?: string, repository: string }} options
     */
    async function discoverInstallationId(options) {
        const owner = options.owner ?? defaultOwner;
        assertValue(owner, "owner is required to discover installation ID");
        assertValue(options.repository, "repository is required to discover installation ID");

        const cacheKey = `${owner}/${options.repository}`;
        const cached = installationIdCache.get(cacheKey);
        if (cached !== undefined) {
            return cached;
        }

        const { jwt } = await createJwt();
        const installation = await requestJson(`https://api.github.com/repos/${owner}/${options.repository}/installation`, {
            headers: githubHeaders(jwt),
        }, "Could not discover GitHub App installation ID");
        const installationId = requiredIntegerProperty(installation, "id", "GitHub did not return an installation ID");
        installationIdCache.set(cacheKey, installationId);
        return installationId;
    }

    /**
     * @param {{
     *   owner?: string,
     *   repositories?: string[] | string,
     *   repositoryNames?: string[] | string,
     *   permissions: Record<string, "read" | "write" | "admin">,
     * }} options
     */
    async function getInstallationToken(options) {
        const repositoryNames = splitRepositoryNames(options.repositories ?? options.repositoryNames);
        if (repositoryNames.length === 0) {
            throw new Error("At least one repository is required");
        }

        const permissions = validatePermissions(options.permissions);

        const installationId = await discoverInstallationId({
            owner: options.owner,
            repository: repositoryNames[0],
        });
        const cacheKey = JSON.stringify({
            installationId,
            repositories: [...repositoryNames].sort(),
            permissions: stableObject(permissions),
        });
        const cached = tokenCache.get(cacheKey);
        if (cached && Date.now() < new Date(cached.expiresAt).getTime() - refreshWindowMs) {
            return cached;
        }

        const { jwt } = await createJwt();
        const token = await requestJson(`https://api.github.com/app/installations/${installationId}/access_tokens`, {
            method: "POST",
            headers: githubHeaders(jwt, true),
            body: JSON.stringify({
                repositories: repositoryNames,
                permissions,
            }),
        }, "Could not create GitHub App installation token");

        const tokenValue = requiredStringProperty(token, "token", "GitHub did not return an installation token");
        const expiresAt = requiredStringProperty(
            token,
            "expires_at",
            "GitHub did not return an installation token expiration",
        );

        const result = {
            token: tokenValue,
            expiresAt,
            installationId,
            repositories: repositoryNames,
            permissions: isRecord(token) && isRecord(token.permissions) ? token.permissions : permissions,
        };
        tokenCache.set(cacheKey, result);
        return result;
    }

    /**
     * @param {{
     *   owner?: string,
     *   repositories?: string[] | string,
     *   repositoryNames?: string[] | string,
     *   permissions: Record<string, "read" | "write" | "admin">,
     * }} options
     */
    async function getToken(options) {
        return (await getInstallationToken(options)).token;
    }

    return {
        getToken,
    };
}
