const proxyEnvironmentKeys = [
    "https_proxy",
    "HTTPS_PROXY",
    "http_proxy",
    "HTTP_PROXY",
] as const;

function proxyEnvironmentConfigured(): boolean {
    return proxyEnvironmentKeys.some((key) => process.env[key]);
}

function nativeProxySupportEnabled(): boolean {
    return process.env["NODE_USE_ENV_PROXY"] === "1";
}

export function ensureNativeProxySupport(): void {
    if (!proxyEnvironmentConfigured() || nativeProxySupportEnabled()) {
        return;
    }

    throw new Error(
        "A proxy environment variable is set, but Node.js native proxy support is not enabled. Set NODE_USE_ENV_PROXY=1 before running this tool.",
    );
}
