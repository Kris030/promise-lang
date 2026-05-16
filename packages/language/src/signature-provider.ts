import { PromiseLangServices } from "./promise-lang-module.js";
import { AbstractSignatureHelpProvider } from "langium/lsp";
import { SignatureHelp } from "vscode-languageserver-types";
import { AstNode, CstUtils, MaybePromise, } from "langium";
import { isFunctionTy, typeToString } from "./types.js";
import { CancellationToken } from "vscode-jsonrpc";
import * as ast from './generated/ast.js';

export class PromiseLangSignatureHelper extends AbstractSignatureHelpProvider {

    private readonly services: PromiseLangServices;

    constructor(services: PromiseLangServices) {
        super();

        this.services = services;
    }

    protected override getSignatureFromElement(call: AstNode, _cancelToken: CancellationToken): MaybePromise<SignatureHelp | undefined> {
        if (!ast.isCallExprSuffix(call))
            return undefined;

        const t = this.services.TypeService.getExpressionType(call.$container.left);

        if (!isFunctionTy(t))
            return undefined;

        return {
            signatures: [{
                label: typeToString(t),
                parameters: t.params.map(p => ({
                    label: `${typeToString(p)}`,
                })),
            }],

            activeParameter: CstUtils
                .streamCst(call.$cstNode!)
                .filter(c => c.text === ',')
                .count(),
        };
    }
}
