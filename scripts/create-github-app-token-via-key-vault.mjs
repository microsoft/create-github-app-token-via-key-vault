#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";

// Creates a GitHub App installation token by signing a JWT with an Azure Key Vault key.
//
// Requires Node.js 20+ and Azure CLI (`az`).
//
// Required environment variables:
//   APP_CLIENT_ID  GitHub App client ID, or numeric App ID.
//   KEY_ID         Full Azure Key Vault key ID.
//   OWNER          GitHub owner for installation discovery.
//   REPOSITORIES   Comma or newline-separated repository names for the token.
//   PERMISSIONS    Comma or newline-separated permission:level entries using GitHub
//                  REST permission names. Allowed levels: read, write, admin.
//   OUTPUT         Output destination: "github", "azure", or "stdout".
//
// Optional environment variables:
//   AZURE_TOKEN_VARIABLE  Azure Pipelines variable to set when OUTPUT=azure.
//
// Outputs:
//   OUTPUT=github writes token and expires-at to GITHUB_OUTPUT.
//   OUTPUT=azure writes a secret task.setvariable command.
//   OUTPUT=stdout prints the token to stdout for command substitution.
//
// GitHub Actions example:
//   permissions:
//     contents: read
//     id-token: write
//
//   steps:
//     - uses: actions/checkout@v6
//       with:
//         persist-credentials: false
//
//     - uses: azure/login@v2
//       with:
//         client-id: ${{ secrets.AZURE_CLIENT_ID }}
//         tenant-id: ${{ secrets.AZURE_TENANT_ID }}
//         subscription-id: ${{ secrets.AZURE_SUBSCRIPTION_ID }}
//
//     - id: app-token
//       run: node ./scripts/create-github-app-token-via-key-vault.mjs
//       env:
//         APP_CLIENT_ID: ${{ vars.TYPESCRIPT_AUTOMATION_GITHUB_APP_CLIENT_ID }}
//         KEY_ID: ${{ vars.TYPESCRIPT_AUTOMATION_GITHUB_APP_KEY_ID }}
//         OWNER: microsoft
//         REPOSITORIES: TypeScript
//         PERMISSIONS: contents:write,issues:write,pull_requests:write
//         OUTPUT: github
//
//     - run: gh pr edit "$PR_NUMBER" --add-label fixed
//       env:
//         GH_TOKEN: ${{ steps.app-token.outputs.token }}
//         PR_NUMBER: ${{ github.event.pull_request.number }}
//
// Azure Pipelines example:
//   steps:
//     - task: AzureCLI@2
//       inputs:
//         azureSubscription: "TypeScript Public CI"
//         scriptType: bash
//         scriptLocation: inlineScript
//         inlineScript: node scripts/create-github-app-token-via-key-vault.mjs
//       env:
//         APP_CLIENT_ID: $(TYPESCRIPT_AUTOMATION_GITHUB_APP_CLIENT_ID)
//         KEY_ID: $(TYPESCRIPT_AUTOMATION_GITHUB_APP_KEY_ID)
//         OWNER: microsoft
//         REPOSITORIES: |
//           TypeScript
//           typescript-go
//         PERMISSIONS: contents:read,issues:write
//         OUTPUT: azure
//         AZURE_TOKEN_VARIABLE: GITHUB_PAT
//
//     - script: node dist/postGithubIssue
//       env:
//         GITHUB_PAT: $(GITHUB_PAT)
//

/**
 * @param {string} message
 * @returns {never}
 */
function error(message) {
    if (process.env.GITHUB_ACTIONS === "true") {
        console.error(`::error::${message}`);
    }
    else {
        console.error(`error: ${message}`);
    }
    process.exit(1);
}

/**
 * @param {string} name
 * @returns {string}
 */
function requiredEnv(name) {
    const value = process.env[name];
    if (!value) {
        error(`${name} must be set`);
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

/**
 * @param {string} value
 * @returns {string}
 */
function base64ToBase64url(value) {
    return value.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/**
 * @param {string} value
 */
function mask(value) {
    if (value && process.env.GITHUB_ACTIONS === "true") {
        console.error(`::add-mask::${value}`);
    }
}

/**
 * @param {string} value
 * @returns {string[]}
 */
function parseList(value) {
    return value.split(/[\n,]/).map(entry => entry.trim()).filter(Boolean);
}

/**
 * @param {string} key
 */
function validatePermissionName(key) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
        error(`Invalid permission name: ${key}`);
    }
}

/**
 * @param {string} key
 * @param {string} level
 * @returns {"read" | "write" | "admin"}
 */
function validatePermissionLevel(key, level) {
    if (level !== "read" && level !== "write" && level !== "admin") {
        error(`Invalid permission level for ${key}: ${level}`);
    }
    return level;
}

/**
 * @param {string} value
 * @returns {Record<string, "read" | "write" | "admin">}
 */
function parsePermissions(value) {
    /** @type {Record<string, "read" | "write" | "admin">} */
    const permissions = {};
    for (const entry of parseList(value)) {
        const parts = entry.split(":");
        if (parts.length !== 2) {
            error(`Permission entry must include an explicit level: ${entry}`);
        }

        const [rawKey, rawLevel] = parts;
        const key = rawKey.trim();
        validatePermissionName(key);
        const level = validatePermissionLevel(key, rawLevel.trim());
        if (Object.hasOwn(permissions, key)) {
            error(`Duplicate permission: ${key}`);
        }

        permissions[key] = level;
    }

    if (Object.keys(permissions).length === 0) {
        error("PERMISSIONS must contain at least one permission");
    }
    return permissions;
}

/**
 * @param {string} name
 * @param {string} envName
 */
function validateVariableName(name, envName) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        error(`${envName} must be an environment-style variable name`);
    }
}

/**
 * @typedef {{ command: string, argsPrefix: string[] }} CommandSpec
 */

/** @type {CommandSpec | undefined} */
let cachedAzCommand;

/**
 * @returns {CommandSpec}
 */
function azCommand() {
    if (cachedAzCommand) {
        return cachedAzCommand;
    }

    if (process.platform !== "win32") {
        cachedAzCommand = { command: "az", argsPrefix: [] };
        return cachedAzCommand;
    }

    /**
     * @param {string} command
     * @returns {boolean}
     */
    function commandExists(command) {
        try {
            execFileSync("where.exe", [command], {
                encoding: "utf8",
                stdio: ["ignore", "ignore", "ignore"],
            });
            return true;
        }
        catch {
            return false;
        }
    }

    for (const command of ["az.exe", "az.cmd", "az.bat", "az"]) {
        if (commandExists(command)) {
            cachedAzCommand = command.endsWith(".exe")
                ? { command, argsPrefix: [] }
                : { command: process.env.ComSpec || "cmd.exe", argsPrefix: ["/d", "/s", "/c", command] };
            return cachedAzCommand;
        }
    }

    error("Azure CLI (`az`) was not found on PATH");
}

/**
 * @param {string} keyId
 * @param {string} digest
 * @returns {string}
 */
function azKeySign(keyId, digest) {
    const { command, argsPrefix } = azCommand();
    try {
        return execFileSync(command, [
            ...argsPrefix,
            "keyvault",
            "key",
            "sign",
            "--id",
            keyId,
            "--algorithm",
            "RS256",
            "--digest",
            digest,
            "--query",
            "signature",
            "--output",
            "tsv",
            "--only-show-errors",
        ], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
        }).trim();
    }
    catch (err) {
        if (err && typeof err === "object") {
            if ("code" in err && err.code === "ENOENT") {
                error("Azure CLI (`az`) was not found on PATH");
            }
            if ("status" in err && typeof err.status === "number") {
                error(`Azure Key Vault signing failed with exit code ${err.status}`);
            }
        }
        error("Azure Key Vault signing failed");
    }
}

/**
 * @param {string} appClientId
 * @param {string} keyId
 * @returns {string}
 */
function createJwt(appClientId, keyId) {
    const now = Math.floor(Date.now() / 1000);
    const iat = now - 60;
    const exp = now + 9 * 60;
    const header = base64url(JSON.stringify({ typ: "JWT", alg: "RS256" }));
    const payload = base64url(JSON.stringify({ iat, exp, iss: appClientId }));
    const signingInput = `${header}.${payload}`;
    const digest = createHash("sha256").update(signingInput).digest("base64");
    const signature = azKeySign(keyId, digest);
    if (!signature) {
        error("Azure Key Vault did not return a signature");
    }
    return `${signingInput}.${base64ToBase64url(signature)}`;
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
        error(failureMessage);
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
        error(failureMessage);
    }
    return propertyValue;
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
        error(`${failureMessage}: ${response.status} ${response.statusText}`);
    }

    try {
        return JSON.parse(body);
    }
    catch {
        error(`${failureMessage}: GitHub returned invalid JSON`);
    }
}

async function main() {
    const appClientId = requiredEnv("APP_CLIENT_ID");
    const keyId = requiredEnv("KEY_ID");
    const owner = requiredEnv("OWNER");
    const repositories = parseList(requiredEnv("REPOSITORIES"));
    const permissions = parsePermissions(requiredEnv("PERMISSIONS"));
    const output = requiredEnv("OUTPUT");
    const azureTokenVariable = output === "azure" ? requiredEnv("AZURE_TOKEN_VARIABLE") : undefined;

    if (repositories.length === 0) {
        error("REPOSITORIES must contain at least one repository");
    }
    if (output !== "github" && output !== "azure" && output !== "stdout") {
        error('OUTPUT must be "github", "azure", or "stdout"');
    }
    if (azureTokenVariable) {
        validateVariableName(azureTokenVariable, "AZURE_TOKEN_VARIABLE");
    }

    const jwt = createJwt(appClientId, keyId);

    const firstRepository = repositories[0];
    const installation = await requestJson(`https://api.github.com/repos/${owner}/${firstRepository}/installation`, {
        headers: githubHeaders(jwt),
    }, "Could not discover GitHub App installation ID");

    const installationId = requiredIntegerProperty(installation, "id", "GitHub did not return an installation ID");

    const tokenResponse = await requestJson(`https://api.github.com/app/installations/${installationId}/access_tokens`, {
        method: "POST",
        headers: githubHeaders(jwt, true),
        body: JSON.stringify({ repositories, permissions }),
    }, "Could not create GitHub App installation token");

    const token = requiredStringProperty(tokenResponse, "token", "GitHub did not return an installation token");
    const expiresAt = requiredStringProperty(
        tokenResponse,
        "expires_at",
        "GitHub did not return an installation token expiration",
    );

    mask(token);

    if (output === "github") {
        const githubOutput = requiredEnv("GITHUB_OUTPUT");
        appendFileSync(githubOutput, `token=${token}\nexpires-at=${expiresAt}\n`);
    }
    else if (output === "azure") {
        if (!azureTokenVariable) {
            error("OUTPUT=azure requires AZURE_TOKEN_VARIABLE to be set");
        }
        process.stdout.write(`##vso[task.setvariable variable=${azureTokenVariable};isSecret=true]${token}\n`);
    }
    else {
        process.stdout.write(`${token}\n`);
    }
}

await main();
