import type { LanguageClientOptions, ServerOptions } from 'vscode-languageclient/node.js';
import { LanguageClient, TransportKind } from 'vscode-languageclient/node.js';
import { NodeFileSystem } from 'langium/node';
import { AstUtils, CstUtils } from 'langium';
import * as path from 'node:path';
import * as vscode from 'vscode';

import { createPromiseLangServices } from '../language/promise-lang-module.js';
import { PromiseLangLibraryFileSystemProvider } from './builtinsprovider.js';
import { builtinsURI } from '../language/workspacemanager.js';
import * as ast from '../../gen/language/generated/ast.js';
import { builtinSource } from '../language/builtins.js';
import { Verifiable } from '../language/verify.js';

let client: LanguageClient;

async function getVerificationPointsCommand() {
    const editor = vscode.window.activeTextEditor;

    if (!editor) {
        vscode.window.showErrorMessage('No editor open');
        return;
    }

    const services = createPromiseLangServices(NodeFileSystem).PromiseLang;

    const builtinsDoc = services.shared.workspace.LangiumDocuments.createDocument(builtinsURI, builtinSource);
    const editorDoc = services.shared.workspace.LangiumDocuments.createDocument(editor.document.uri, editor.document.getText());
    await services.shared.workspace.DocumentBuilder.build([builtinsDoc, editorDoc], { validation: false });

    if (!editorDoc.parseResult.value.$cstNode) {
        vscode.window.showErrorMessage('Document couldn\'t be parsed');
        return;
    }

    const offset = editor.document.offsetAt(editor.selection.start);
    const cst = CstUtils.findLeafNodeBeforeOffset(editorDoc.parseResult.value.$cstNode, offset);
    if (!cst) {
        vscode.window.showErrorMessage('No CST node found at cursor');
        return;
    }

    const fn = AstUtils.getContainerOfType(cst.astNode, ast.isFunctionDefinition);
    if (!fn) {
        vscode.window.showErrorMessage('Cursor isn\'t in a function');
        return;
    }

    const vps = services.VerificationService.getVerificationPoints(fn);//.sort(vp => vp.point.$cstNode?.offset ?? 0);
    if (vps.length === 0) {
        vscode.window.showInformationMessage('No verification points in function');
        return;
    }

    const fnOffset = fn.$cstNode?.offset ?? 0;

    const inserts = vps.flatMap(vp =>
        [
            [true, vp.point.$cstNode?.offset! - fnOffset, vp.verifiable],
            [false, vp.point.$cstNode?.end! - fnOffset],
        ] as const
    ).sort(([, a], [, b]) => a - b);

    // const randomColor = (s: string) => s.replace('000000', Math.trunc(Math.random() * 0xffffff).toString(16));

    let aC = 0;
    const a = (v: Verifiable) => `&lt;${aC++} v='${v}'&gt;`;
    const b = () => `&lt;/${--aC}&gt;`;

    const fnTxt = fn.$cstNode?.text!;

    // ...[first vp start]
    let txt = fnTxt.substring(0, inserts[0]![1]);

    for (let i = 0; i < inserts.length; i++) {
        const [isStart, pos, vp] = inserts[i]!;
        const c = isStart ? a(vp) : b();
        const d = fnTxt.substring(pos, inserts[i + 1]?.[1]);

        txt += `${c}${d}`;
    }

    const html = `<html><body><pre><code>${txt/* .replace(/\n/g, '<br>') */}</pre></code></body></html>`;

    const wv = vscode.window.createWebviewPanel('', `[${fn.name}] Verification points`, vscode.ViewColumn.Beside);
    wv.webview.html = html;
}

async function buildVerifiableCommand() {
    const editor = vscode.window.activeTextEditor;

    if (!editor) {
        vscode.window.showErrorMessage('No editor open');
        return;
    }

    const services = createPromiseLangServices(NodeFileSystem).PromiseLang;

    const builtinsDoc = services.shared.workspace.LangiumDocuments.createDocument(builtinsURI, builtinSource);
    const editorDoc = services.shared.workspace.LangiumDocuments.createDocument(editor.document.uri, editor.document.getText());
    await services.shared.workspace.DocumentBuilder.build([builtinsDoc, editorDoc], { validation: false });

    if (!editorDoc.parseResult.value.$cstNode) {
        vscode.window.showErrorMessage('Document couldn\'t be parsed');
        return;
    }

    const offset = editor.document.offsetAt(editor.selection.start);
    const cst = CstUtils.findLeafNodeBeforeOffset(editorDoc.parseResult.value.$cstNode, offset);
    if (!cst) {
        vscode.window.showErrorMessage('No CST node found at cursor');
        return;
    }

    const fn = AstUtils.getContainerOfType(cst.astNode, ast.isFunctionDefinition);
    if (!fn) {
        vscode.window.showErrorMessage('Cursor isn\'t in a function');
        return;
    }

    if (!ast.isElement(cst.astNode)) {
        vscode.window.showInformationMessage('AST node isn\'t an Element???');
        return;
    }

    const v = services.VerificationService.buildVerifiable(fn, cst.astNode);
    const html = `<html><body><pre><code>${v}</pre></code></body></html>`;

    const wv = vscode.window.createWebviewPanel('', `[${fn.name}] Verifiable`, vscode.ViewColumn.Beside);
    wv.webview.html = html;
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
    vscode.commands.registerCommand('promise-lang.get-verification-points', getVerificationPointsCommand);
    vscode.commands.registerCommand('promise-lang.build-verifiable', buildVerifiableCommand);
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
