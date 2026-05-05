//@ts-check
import * as esbuild from 'esbuild';

const watch = process.argv.includes('--watch');
const minify = process.argv.includes('--minify');

const ctx = await esbuild.context({
    external: ['vscode'],
    entryPoints: [
        'src/language/runner/lsp-server.ts', 
        'src/extension/main.ts',
        'src/cli/main.ts',
    ],

    outdir: 'dist',
    bundle: true,
    target: "ES2023",
    format: 'cjs',
    outExtension: {
        ".js": ".cjs"
    },

    loader: {
        '.ts': 'ts', // FIXME: wasm doesn't get copied
        '.wasm': 'file',
        '.css': 'css',
    },

    sourcemap: !minify,
    platform: 'node',
    minify,
});

if (watch) {
    await ctx.watch();
} else {
    await ctx.rebuild();
    await ctx.dispose();
}
