import { createPromiseLangServices } from 'promise-lang-language';
import { buildVerifiable } from './build-verifiable.js';
import { NodeFileSystem } from 'langium/node';
import * as vscode from 'vscode';

export default async function executeVerifiableCommand() {
    const services = createPromiseLangServices(NodeFileSystem).PromiseLang;

    const v = await buildVerifiable(services);
    if (!v)
        return;

    let res;

    try {
        res = await services.VerificationService.executeVerifiable(v.verifiable);
    } catch (e) {
        vscode.window.showErrorMessage(`Error executing verifiable: ${e}`);
        return;
    }

    if (!res) {
        vscode.window.showInformationMessage('No result from executing verifiable');
        return;
    }

    // to json but ast nodes contain circular references, so we only print [ASTNode] for them
    // nodes always are in properties named 'node'
    const ress = JSON.stringify(res, (key, value) => {
        if (key === 'node' && value && typeof value === 'object')
            return '[ASTNode]';
        else
            return value;
    }, 2);

    const html = `<html><body><pre><code>${ress}</pre></code></body></html>`;

    const wv = vscode.window.createWebviewPanel('', `[${v.fn.name}] Verifiable`, vscode.ViewColumn.Beside);
    wv.webview.html = html;
}
