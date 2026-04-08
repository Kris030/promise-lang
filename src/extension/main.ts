import type { LanguageClientOptions, ServerOptions } from 'vscode-languageclient/node.js';
import { LanguageClient, TransportKind } from 'vscode-languageclient/node.js';
import { PromiseLangLibraryFileSystemProvider } from './builtinsprovider.js';
import type * as vscode from 'vscode';
import * as path from 'node:path';

let client: LanguageClient;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
    PromiseLangLibraryFileSystemProvider.register(context);

    client = createPromiseLangClient(context);
    await client.start();
}

export async function deactivate(): Promise<void> {
    if (client)
        await client.stop();
}

function createPromiseLangClient(context: vscode.ExtensionContext): LanguageClient {
    const serverModule = context.asAbsolutePath(path.join('dist', 'language', 'runner', 'lsp-server.cjs'));
    // The debug options for the server
    // --inspect=6009: runs the server in Node's Inspector mode so VS Code can attach to the server for debugging.
    // By setting `process.env.DEBUG_BREAK` to a truthy value, the language server will wait until a debugger is attached.
    const debugOptions = { execArgv: ['--nolazy', `--inspect${process.env['DEBUG_BREAK'] ? '-brk' : ''}=${process.env['DEBUG_SOCKET'] || '6009'}`] };

    const serverOptions: ServerOptions = {
        run: { module: serverModule, transport: TransportKind.ipc, options: debugOptions },
        debug: { module: serverModule, transport: TransportKind.ipc, options: debugOptions }
    };

    const clientOptions: LanguageClientOptions = {
        documentSelector: [
            { scheme: 'file', language: 'promise-lang' },
            { scheme: 'builtin', language: 'promise-lang' },
        ],
    };

    const client = new LanguageClient(
        'promise-lang',
        'Promise Lang',
        serverOptions,
        clientOptions
    );

    return client;
}
