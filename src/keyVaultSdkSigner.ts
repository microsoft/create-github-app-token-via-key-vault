import type { TokenCredential } from "@azure/core-auth";
import { CryptographyClient } from "@azure/keyvault-keys";

import type { GitHubAppJwtSigner } from "./api";

function base64url(value: Uint8Array): string {
    return Buffer.from(value).toString("base64url");
}

export function createKeyVaultSdkSigner(keyId: string, credential: TokenCredential): GitHubAppJwtSigner {
    if (!keyId) {
        throw new Error("keyId is required");
    }
    if (!credential) {
        throw new Error("credential is required");
    }

    const cryptographyClient = new CryptographyClient(keyId, credential);
    return {
        async sign(signingInput: string): Promise<string> {
            const signature = await cryptographyClient.signData("RS256", Buffer.from(signingInput));
            return base64url(signature.result);
        },
    };
}
