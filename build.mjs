import esbuild from "esbuild";

const replaceUndiciPlugin = {
    name: "replace-undici",
    setup(build) {
        build.onLoad({ filter: /undici\/index\.js$/ }, () => {
            return {
                contents: "export class ProxyAgent {}",
            };
        });
    },
};

const commonOptions = {
    bundle: true,
    logLevel: "info",
    platform: "node",
    target: "node24",
};

await esbuild.build({
    ...commonOptions,
    entryPoints: ["src/main.ts"],
    outfile: "dist/index.cjs",
    plugins: [replaceUndiciPlugin],
});

await esbuild.build({
    ...commonOptions,
    entryPoints: ["src/cli.ts"],
    outfile: "dist/cli.cjs",
});
