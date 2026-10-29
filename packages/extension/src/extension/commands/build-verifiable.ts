import { builtinsURI } from '../../../../language/src/workspacemanager.js';
import { builtinSource } from '../../../../language/src/builtins.js';
import { createPromiseLangServices } from 'promise-lang-language';
import * as ast from '../../../../language/out/generated/ast.js';
import { Verifiable } from '../../../../language/src/verify.js';
import { NodeFileSystem } from 'langium/node';
import { AstUtils, CstUtils } from 'langium';
import  * as vscode from 'vscode';

export async function buildVerifiable(services?: ReturnType<typeof createPromiseLangServices>['PromiseLang']): Promise<Verifiable | undefined> {
    const editor = vscode.window.activeTextEditor;

    if (!editor) {
        vscode.window.showErrorMessage('No editor open');
        return;
    }

    if (!services)
        services = createPromiseLangServices(NodeFileSystem).PromiseLang;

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

    const vpr = { start: fn.$cstNode!.range.start, end: cst.range.start };
    const vp = services.VerificationService.getVerificationPoints(fn)
        .filter(vp => CstUtils.inRange(vp.point.node.$cstNode!.range, vpr)).at(-1);

    if (!vp) {
        vscode.window.showInformationMessage('No verification points');
        return;
    }

    return services.VerificationService.buildVerifiable(vp);
}

export default async function buildVerifiableCommand() {
    const v = await buildVerifiable();
    if (!v) {
        vscode.window.showErrorMessage('Couldn\'t build verifiable');
        return;
    }

    const doc = await vscode.workspace.openTextDocument({ content: v.smtLib, language: 'smt' });
    /* const editor = */ await vscode.window.showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.Beside });
}
