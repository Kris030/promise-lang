import { PromiseLangServices } from "./promise-lang-module.js";
import { AstNode, CstUtils, MaybePromise } from "langium";
import { AstNodeHoverProvider } from "langium/lsp";
import { typeToString } from "./types.js";
import * as ast from './generated/ast.js';

export class PromiseLangHoverProvider extends AstNodeHoverProvider {

    private services: PromiseLangServices;

    constructor(services: PromiseLangServices) {
        super(services);

        this.services = services;
    }

    private getDeclTitle(node: AstNode) {
        if (ast.isStructDeclaration(node)) {
            return `struct ${node.name}`;
        }

        if (ast.isVariableDeclaration(node)) {
            const t = typeToString(this.services.TypeService.getReferableDeclType(node));
            return `let ${node.name}: ${t}`;
        }

        if (ast.isNamedPromiseDeclaration(node)) {
            const t = typeToString(this.services.TypeService.getTySpecType(node.ty));

            const args = node.parameters.map(a =>
                `${a.name}: ${typeToString(this.services.TypeService.getTySpecType(a.ty))}`
            ).join(', ');

            return `promise ${t} ${node.name}(${args})`;
        }

        if (ast.isFunctionDefinition(node)) {
            const ret = typeToString(this.services.TypeService.getCallableType(node).ret);

            const args = node.parameters.map(a =>
                `${a.name}: ${typeToString(this.services.TypeService.getTySpecType(a.ty))}`
            ).join(', ');

            let s = `fn ${node.name}(${args}) -> ${ret}`;

            if (node.effectful)
                s = `eff ${s}`;

            return s;
        }

        if (ast.isStructMemberDeclaration(node)) {
            const t = typeToString(this.services.TypeService.getTySpecType(node.ty));
            return `${node.name}: ${t}`;
        }

        return null;
    }

    protected override getAstNodeHoverContent(node: AstNode): MaybePromise<string | undefined> {
        if (ast.isExpression(node)) {
            return typeToString(this.services.TypeService.getExpressionType(node));
        }

        const title = this.getDeclTitle(node);
        if (!title)
            return undefined;

        let cst = node.$cstNode;
        let descText = '';

        while (true) {
            const commentBefore = CstUtils.findCommentNode(
                cst,
                ['SL_COMMENT', 'ML_COMMENT'] as ast.PromiseLangTerminalNames[]
            );

            if (commentBefore) {
                descText = `\n${commentBefore.text.substring(2).trim()}${descText}`;
                cst = commentBefore;
            } else
                break;
        }

        return `### ${title}\n\n${descText}`;
    }
}
