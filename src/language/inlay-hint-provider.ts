import * as ast from "../../gen/language/generated/ast.js";

import { AbstractInlayHintProvider, InlayHintAcceptor } from "langium/lsp";
import { PromiseLangServices } from "./promise-lang-module.js";
import { InlayHintKind, } from "vscode-languageserver";
import { AstNode, CstUtils, } from "langium";
import { typeToString } from "./types.js";

export class PromiseLangInlayHintProvider extends AbstractInlayHintProvider {

    private services: PromiseLangServices;

    constructor(services: PromiseLangServices) {
        super();
        this.services = services;
    }

    override computeInlayHint(node: AstNode, acceptor: InlayHintAcceptor): void {
        if (ast.isVariableDeclaration(node) && !node.ty) {
            if (!node.$cstNode?.range.start)
                return;

            const position = CstUtils.flattenCst(node.$cstNode).toArray()[1]?.range.end;
            if (!position)
                return;

            const t = typeToString(this.services.TypeService.getNamedElementDeclType(node));

            acceptor({
                position,
                label: `: ${t}`,
                kind: InlayHintKind.Type,
            });
        }
    }
}
