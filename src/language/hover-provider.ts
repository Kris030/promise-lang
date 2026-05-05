import * as ast from '../../gen/language/generated/ast.js';

import { AstNodeHoverProvider } from "langium/lsp";
import { AstNode, MaybePromise } from "langium";
import { typeToString } from './types.js';
import { PromiseLangServices } from './promise-lang-module.js';

export class PromiseLangHoverProvider extends AstNodeHoverProvider {

    private services: PromiseLangServices;

    constructor(services: PromiseLangServices) {
        super(services);

        this.services = services;
    }

    protected override getAstNodeHoverContent(node: AstNode): MaybePromise<string | undefined> {
        if (ast.isExpression(node)) {
            return typeToString(this.services.TypeService.getExpressionType(node));
        }

        if (ast.isStructDeclaration(node)) {
            return `struct ${node.name}`;
        }

        if (ast.isVariableDeclaration(node)) {
            const t = typeToString(this.services.TypeService.getNamedElementDeclType(node));
            return `let ${node.name}: ${t}`;
        }

        if (ast.isNamedPromiseDeclaration(node)) {
            const t = typeToString(this.services.TypeService.getTySpecType(node.ty));

            const args = node.args.map(a =>
                `${a.name}: ${typeToString(this.services.TypeService.getTySpecType(a.ty))}`
            ).join(', ');

            return `promise ${t} ${node.name}(${args})`;
        }

        if (ast.isFunctionDefinition(node)) {
            const ret = typeToString(this.services.TypeService.getTySpecType(node.returnTy));

            const args = node.parameters.map(a =>
                `${a.name}: ${typeToString(this.services.TypeService.getTySpecType(a.ty))}`
            ).join(', ');

            return `fn ${node.name}(${args}) -> ${ret}`;
        }

        if (ast.isStructMemberDeclaration(node)) {
            const t = typeToString(this.services.TypeService.getTySpecType(node.ty));
            return `${node.name}: ${t}`;
        }

        console.log(node.$type);

        return undefined;
    }
}
