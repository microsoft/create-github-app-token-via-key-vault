# Create GitHub App token via Key Vault

This repository contains two reusable pieces:

1. A GitHub Action that creates a GitHub App installation token by signing the App JWT with an Azure Key Vault key.
2. A small JavaScript library that deployed bots can copy or package to mint/cache the same tokens at runtime.

The goal is to keep the durable GitHub App private key out of GitHub repository secrets and out of bot app settings. Workloads authenticate to Azure, ask Key Vault to sign, and receive only short-lived GitHub installation tokens.

## Action usage

Pass the Azure login inputs below, or call `azure/login` first and omit them. The action assumes the runner can reach Key Vault and that Azure CLI is authenticated before signing.

```yaml
permissions:
  contents: read
  id-token: write

jobs:
  publish:
    runs-on: ${{ vars.PUBLISH_PACKAGES_RUNNER }}
    steps:
      - uses: actions/checkout@v6
        with:
          persist-credentials: false

      - uses: microsoft/create-github-app-token-via-key-vault@v1
        id: app-token
        with:
          azure-client-id: ${{ secrets.AZURE_CLIENT_ID }}
          azure-tenant-id: ${{ secrets.AZURE_TENANT_ID }}
          azure-subscription-id: ${{ secrets.AZURE_SUBSCRIPTION_ID }}
          app-client-id: ${{ vars.TYPESCRIPT_AUTOMATION_GITHUB_APP_CLIENT_ID }}
          key-id: ${{ vars.TYPESCRIPT_AUTOMATION_GITHUB_APP_KEY_ID }}
          owner: microsoft
          repositories: TypeScript-Website
          permission-contents: write
          permission-pull-requests: write
          configure-git: "true"
```

For local workflow testing, replace `microsoft/create-github-app-token-via-key-vault@v1` with the relative path to a checkout of this repository.

## Action inputs

| Input | Required | Description |
| --- | --- | --- |
| `app-client-id` | yes | GitHub App client ID. Numeric App ID also works, but client ID is preferred. |
| `key-id` | yes | Full Azure Key Vault key ID for the imported GitHub App private key. |
| `azure-client-id` | no | Azure client ID for optional `azure/login` before signing. |
| `azure-tenant-id` | no | Azure tenant ID for optional `azure/login` before signing. |
| `azure-subscription-id` | no | Azure subscription ID for optional `azure/login` before signing. |
| `owner` | yes | GitHub owner for the App installation. |
| `repositories` | yes | Comma or newline-separated repository names to include in the installation token. |
| `permission-*` | no | Permission inputs matching `actions/create-github-app-token`, such as `permission-contents`, `permission-issues`, and `permission-pull-requests`. Keep the list in `action.yml` synced from the generated permission inputs in <https://github.com/actions/create-github-app-token/blob/main/action.yml>. |
| `configure-git` | no | If `"true"`, configures local git to use the created token for GitHub operations. |

## Action outputs

| Output | Description |
| --- | --- |
| `token` | GitHub App installation token. Masked in logs. |
| `expires-at` | Installation token expiration timestamp. |

## JavaScript library usage

For deployed bots and Azure Functions, copy or package `lib/github-app-keyvault-auth.mjs`.

```js
import { Octokit } from "octokit";
import { createGitHubAppKeyVaultAuth } from "@microsoft/create-github-app-token-via-key-vault";

const githubAuth = createGitHubAppKeyVaultAuth({
  appClientId: process.env.GITHUB_APP_CLIENT_ID,
  keyId: process.env.GITHUB_APP_KEY_VAULT_KEY_ID,
  defaultOwner: "microsoft",
});

const token = await githubAuth.getToken({
  repositories: ["TypeScript"],
  permissions: {
    actions: "write",
    contents: "read",
    issues: "write",
    pull_requests: "write",
  },
});
const octokit = new Octokit({ auth: token });

await octokit.rest.issues.createComment({
  owner: "microsoft",
  repo: "TypeScript",
  issue_number: 1,
  body: "Hello from the GitHub App",
});
```

For GraphQL clients, `fetch`, or other non-Octokit callers, use the token the same way:

```js
const token = await githubAuth.getToken({
  repositories: ["DefinitelyTyped"],
  permissions: {
    contents: "read",
    issues: "write",
  },
});
```

By default, the library authenticates to Azure with the same managed identity pattern used by `TypeScript-bot-test-triggerer`. The library caches installation IDs and installation tokens. Tokens are refreshed when they are within five minutes of expiration.

## Azure prerequisites

1. Import the GitHub App private key into Azure Key Vault as an RSA key.
2. Prefer non-exportable/HSM-backed key storage where available.
3. Grant the workload identity `sign` access on the key, for example Key Vault Crypto User scoped to the key.
4. For GitHub Actions, configure a federated Azure identity constrained to the repository/workflow/ref that needs tokens.
5. Run workflows on a runner that can reach the Key Vault private endpoint if the vault is private-network-only.

GitHub App private keys download as PKCS#1 PEM files. Convert to PKCS#8 before importing if the Key Vault import command rejects the raw PEM:

```bash
openssl pkcs8 -topk8 -nocrypt -in github-app-private-key.pem -out github-app-private-key.pk8.pem
az keyvault key import \
  --vault-name "$VAULT_NAME" \
  --name "$KEY_NAME" \
  --pem-file github-app-private-key.pk8.pem \
  --ops sign verify
```

The GitHub Action runner needs Azure CLI, curl 7.76 or newer, jq, and openssl.

## GitHub App prerequisites

Install the App only on repositories that need automation. Request the broad App permission set needed across those repositories, then mint each installation token with narrower `permissions` and `repositories` inputs.

Common permission mappings:

| Operation | Token permissions |
| --- | --- |
| Push commits/tags, create releases, repository dispatch | `contents: write` |
| Create/update PRs or request reviewers | `pull_requests: write` |
| Create/update/close issue or PR comments | `issues: write` |
| Dispatch workflows | `actions: write` |
| Inspect workflow runs/artifacts | `actions: read` |

## Contributing

This project welcomes contributions and suggestions. Most contributions require you to agree to a
Contributor License Agreement (CLA) declaring that you have the right to, and actually do, grant us
the rights to use your contribution. For details, visit [Contributor License Agreements](https://cla.opensource.microsoft.com).

When you submit a pull request, a CLA bot will automatically determine whether you need to provide
a CLA and decorate the PR appropriately (for example, status check or comment). Simply follow the instructions
provided by the bot. You only need to do this once across all repos using CLA.

This project has adopted the [Microsoft Open Source Code of Conduct](https://opensource.microsoft.com/codeofconduct/).
For more information, see the [Code of Conduct FAQ](https://opensource.microsoft.com/codeofconduct/faq/) or
contact [opencode@microsoft.com](mailto:opencode@microsoft.com) with any additional questions or comments.

## Trademarks

This project may contain trademarks or logos for projects, products, or services. Authorized use of Microsoft
trademarks or logos is subject to and must follow
[Microsoft's Trademark & Brand Guidelines](https://www.microsoft.com/legal/intellectualproperty/trademarks/usage/general).
Use of Microsoft trademarks or logos in modified versions of this project must not cause confusion or imply Microsoft sponsorship.
Any use of third-party trademarks or logos are subject to those third-party's policies.
