import { getVerificationPointPreLabeler, getVerificationPointPostLabeler } from "../../../../language/src/utils.js";
import { builtinsURI } from "../../../../language/src/workspacemanager.js";
import { builtinSource } from "../../../../language/src/builtins.js";
import { createPromiseLangServices } from "promise-lang-language";
import * as ast from "../../../../language/out/generated/ast.js";
import { NodeFileSystem } from 'langium/node';
import { AstUtils, CstUtils } from 'langium';
import  * as vscode from 'vscode';

export default async function getVerificationPointsCommand() {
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
            [vp, true, vp.point.node.$cstNode?.offset! - fnOffset],
            [vp, false, vp.point.node.$cstNode?.end! - fnOffset],
        ] as const
    ).sort(([, , a], [, , b]) => a - b);

    const fnTxt = fn.$cstNode?.text!;

    // ...[first vp start]
    let txt = fnTxt.substring(0, inserts[0]![2]);

    for (let i = 0; i < inserts.length; i++) {
        const [vp, isStart, pos] = inserts[i]!;
        const c = isStart ? getVerificationPointPreLabeler(vp, true) : getVerificationPointPostLabeler(vp, true);
        const d = fnTxt.substring(pos, inserts[i + 1]?.[2]);

        txt += `${c}${d}`;
    }

    const html = `<html><body><pre><code>${txt/* .replace(/\n/g, '<br>') */}</pre></code></body></html>`;

    const wv = vscode.window.createWebviewPanel('', `[${fn.name}] Verification points`, vscode.ViewColumn.Beside);
    wv.webview.html = html;
}
