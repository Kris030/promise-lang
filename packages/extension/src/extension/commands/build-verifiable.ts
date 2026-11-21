import { VpProvided } from '../../../../language/src/inlay-hint-provider.js';
import { builtinsURI } from '../../../../language/src/workspacemanager.js';
import { VerificationPoint } from '../../../../language/src/verify.js';
import { builtinSource } from '../../../../language/src/builtins.js';
import { createPromiseLangServices } from 'promise-lang-language';
import * as ast from '../../../../language/out/generated/ast.js';
import { NodeFileSystem } from 'langium/node';
import { file as tmpFile } from 'tmp-promise';
import { AstUtils, CstUtils } from 'langium';
import { close, write } from 'node:fs';
import { basename } from 'node:path';
import { } from 'node:fs/promises';
import * as vscode from 'vscode';

type VPos = {
    uri: vscode.Uri;
    pos: vscode.Position;
    offset: number;
    type?: VerificationPoint['point']['t'];
};

async function getVP(
    vpPos?: VPos,
    services?: ReturnType<typeof createPromiseLangServices>['PromiseLang'],
): Promise<VerificationPoint | undefined> {
    const editor = vscode.window.activeTextEditor;

    if (!editor) {
        vscode.window.showErrorMessage('No editor open');
        return;
    }

    vpPos ??= {
        uri: editor.document.uri,
        pos: editor.selection.start,
        offset: editor.document.offsetAt(editor.selection.start),
    };

    if (!services)
        services = createPromiseLangServices(NodeFileSystem).PromiseLang;

    const builtinsDoc = services.shared.workspace.LangiumDocuments.createDocument(builtinsURI, builtinSource);
    const editorDoc = await services.shared.workspace.LangiumDocuments.getOrCreateDocument(vpPos.uri);
    if (!editorDoc) {
        vscode.window.showErrorMessage('Document not found in workspace');
        return;
    }

    await services.shared.workspace.DocumentBuilder.build([builtinsDoc, editorDoc], { validation: false });

    if (!editorDoc.parseResult.value.$cstNode) {
        vscode.window.showErrorMessage('Document couldn\'t be parsed');
        return;
    }

    const cst = CstUtils.findLeafNodeBeforeOffset(editorDoc.parseResult.value.$cstNode, vpPos.offset);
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

    const vps = services.VerificationService.getVerificationPoints(fn);
    const vp = vps
        .filter(vp => {
            if (vpPos.type !== undefined && vpPos.type !== vp.point.t)
                return false;

            const r = vp.point.node.$cstNode!.range;

            const range = new vscode.Range(
                r.start.line, r.start.character,
                r.end.line, r.end.character,
            );

            return range.contains(vpPos.pos);
        })
        .at(-1);

    if (!vp) {
        vscode.window.showInformationMessage('No verification points');
        return;
    }

    return vp;
}

export default async function buildVerifiableCommand(vpProvided?: VpProvided) {
    // const simplified = (await vscode.window.showQuickPick(['Yes', 'No'], {
    //     prompt: 'Simplify the SMT-LIB formula using Z3?',
    //     placeHolder: 'Yes or No',
    // })) === 'Yes';

    const options = { simplify: /* simplified */ false };

    const services = createPromiseLangServices(NodeFileSystem).PromiseLang;

    const vPos = vpProvided && {
        pos: new vscode.Position(vpProvided.pos.line, vpProvided.pos.character),
        uri: vscode.Uri.parse(vpProvided.uri),
        offset: vpProvided.offset,
        type: vpProvided.type,
    };

    const vp = await getVP(vPos, services);

    if (!vp)
        return;

    const v = await services.VerificationService.buildVerifiable(vp, options);
    if (!v) {
        vscode.window.showErrorMessage('Couldn\'t build verifiable');
        return;
    }

    const d = new Date().toLocaleString('sv-SE', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    });
    const tmpF = await tmpFile({
        template: `pl-verifiable-${basename(AstUtils.getDocument(vp.point.node).uri.fsPath)}-${vp.fn.name}-${d}-XXXXXX.smt2`,
        keep: true,
    });

    write(tmpF.fd, v.smtLib, () => close(tmpF.fd));

    // const doc = await vscode.workspace.openTextDocument({ content: v.smtLib, language: 'smt' });
    /* const editor = */ await vscode.window.showTextDocument(vscode.Uri.file(tmpF.path), { preview: false, viewColumn: vscode.ViewColumn.Beside });
}
