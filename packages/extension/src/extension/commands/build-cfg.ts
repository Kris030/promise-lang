import { builtinsURI } from '../../../../language/src/workspacemanager.js';
import { builtinSource } from '../../../../language/src/builtins.js';
import { dumpCfg } from '../../../../language/src/controlflow.js';
import { createPromiseLangServices } from 'promise-lang-language';
import * as ast from '../../../../language/out/generated/ast.js';
import { NodeFileSystem } from 'langium/node';
import { AstUtils, CstUtils } from 'langium';
import { toString } from 'langium/generate';
import { execFileSync } from 'node:child_process';
import * as vscode from 'vscode';

export default async function buildCfgCommand() {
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

    let html: string;

    if (fn.stmts === 'native') {
        html = `<html><body><p>Function is native, no CFG available.</p></body></html>`;
    } else {
        const cfg = services.ControlFlowService.build(fn.stmts);
        const dot = toString(dumpCfg(cfg));

        try {
            const svg = execFileSync('dot', ['-Tsvg'], {
                input: dot,
                encoding: 'utf8',
            });
            html = `<html><body>${svg}</body></html>`;
        } catch {
            html = `<html><body><p>Could not render Graphviz. Install Graphviz and make sure <code>dot</code> is on PATH.</p><pre><code>${escapeHtml(dot)}</code></pre></body></html>`;
        }
    }

    const panel = vscode.window.createWebviewPanel(
        'promise-lang-cfg',
        `[${fn.name}] CFG`,
        vscode.ViewColumn.Beside,
    );
    panel.webview.html = html;
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}
