import type { LanguageClientOptions, ServerOptions } from 'vscode-languageclient/node';
import getVerificationPointsCommand from './commands/get-verification-points.js';
import { PromiseLangLibraryFileSystemProvider } from './builtins-provider.js';
import executeVerifiableCommand from './commands/execute-verifiable.js';
import { LanguageClient, TransportKind } from 'vscode-languageclient/node';
import buildVerifiableCommand from './commands/build-verifiable.js';
import buildCfgCommand from './commands/build-cfg.js';
import * as path from 'node:path';
import * as vscode from 'vscode';

let client: LanguageClient | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
    vscode.commands.registerCommand('promise-lang.toggle-inlay-verification-points', () => {
        client?.sendRequest('toggle-inlay-verification-points');
    });

    vscode.commands.registerCommand('promise-lang.get-verification-points', getVerificationPointsCommand);
    vscode.commands.registerCommand('promise-lang.execute-verifiable', executeVerifiableCommand);
    vscode.commands.registerCommand('promise-lang.build-verifiable', buildVerifiableCommand);
    vscode.commands.registerCommand('promise-lang.build-cfg', buildCfgCommand);

    PromiseLangLibraryFileSystemProvider.register(context);

    client = await startLanguageClient(context);
}

export async function deactivate() {
    await client?.stop();
    client = undefined;
}

async function startLanguageClient(context: vscode.ExtensionContext): Promise<LanguageClient> {
    const serverModule = context.asAbsolutePath(path.join('out', 'language', 'main.cjs'));

    // The debug options for the server
    // --inspect=6009: runs the server in Node's Inspector mode so VS Code can attach to the server for debugging.
    // By setting `process.env.DEBUG_BREAK` to a truthy value, the language server will wait until a debugger is attached.
    const debugOptions = {
        execArgv: [
            '--nolazy',
            `--inspect${process.env.DEBUG_BREAK ? '-brk' : ''}=${process.env.DEBUG_SOCKET || '6009'}`,
        ],
    };

    // If the extension is launched in debug mode then the debug server options are used
    // Otherwise the run options are used
    const serverOptions: ServerOptions = {
        run: { module: serverModule, transport: TransportKind.ipc, },
        debug: { module: serverModule, transport: TransportKind.ipc, options: debugOptions, },
    };

    // Options to control the language client
    const clientOptions: LanguageClientOptions = {
        documentSelector: [
            { scheme: 'builtin', language: 'promise-lang' },
            { scheme: 'file', language: 'promise-lang' },
        ],
        synchronize: {
            // Notify the server about file changes to '.clientrc files contained in the workspace
            fileEvents: vscode.workspace.createFileSystemWatcher('**/.clientrc'),
        },
    };

    // Create the language client and start the client.
    const client = new LanguageClient(
        'promise-lang',
        'Promise Lang',
        serverOptions,
        clientOptions,
    );

    // Start the client. This will also launch the server
    await client.start();

    return client;
}
