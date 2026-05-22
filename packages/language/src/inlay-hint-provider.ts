import { getVerificationPointPostLabeler, getVerificationPointPreLabeler } from "./utils.js";
import { AbstractInlayHintProvider, InlayHintAcceptor } from "langium/lsp";
import { PromiseLangServices } from "./promise-lang-module.js";
import { InlayHintKind, } from "vscode-languageserver";
import { AstNode, AstUtils, CstUtils } from "langium";
import { typeToString } from "./types.js";
import * as ast from "./generated/ast.js";

export class PromiseLangInlayHintProvider extends AbstractInlayHintProvider {

    private services: PromiseLangServices;

    public showVerificationPoints: boolean;

    constructor(services: PromiseLangServices) {
        super();

        this.showVerificationPoints = true; // TODO: false
        this.services = services;
    }

    override computeInlayHint(node: AstNode, acceptor: InlayHintAcceptor): void {
        if (ast.isVariableDeclaration(node) && !node.ty) {
            if (!node.$cstNode?.range.start)
                return;

            const position = CstUtils.flattenCst(node.$cstNode).toArray()[1]?.range.end;
            if (!position)
                return;

            const t = this.services.TypeService.getReferableDeclType(node);
            const label = `: ${typeToString(t)}`;

            acceptor({
                position,
                label,
                kind: InlayHintKind.Type,
                textEdits: [{
                    range: { start: position, end: position },
                    newText: label,
                }]
            });
        }

        if (this.showVerificationPoints) {
            const fn = AstUtils.getContainerOfType(node, ast.isFunctionDefinition);

            if (!fn)
                return;

            const vp = this.services.VerificationService.getVerificationPoints(fn)
                .find(vp => vp.point.node === node);

            if (vp && vp.point.node.$cstNode) {
                const a = getVerificationPointPreLabeler(vp, false);
                const b = getVerificationPointPostLabeler(vp, false);

                acceptor({
                    position: vp.point.node.$cstNode.range.start,
                    label: a,
                    tooltip: a,
                });

                acceptor({
                    position: CstUtils.getPreviousNode(CstUtils.getNextNode(vp.point.node.$cstNode, true)!)!.range.end,
                    label: b,
                    tooltip: b,
                });
            }
        }
    }
}
