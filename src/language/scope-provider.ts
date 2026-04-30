import { AstNode, DefaultScopeProvider, EMPTY_SCOPE, ReferenceInfo, Scope } from "langium";
import { PromiseLangServices } from "./promise-lang-module.js";
import * as ast from "../../gen/language/generated/ast.js";
import { isArrayTy, isStructTy } from "./types.js";

export class PromiseLangScopeProvider extends DefaultScopeProvider {

    private readonly services: PromiseLangServices;

    constructor(services: PromiseLangServices) {
        super(services);

        this.services = services;
    }

    override getScope(context: ReferenceInfo): Scope {
        const cont = context.container;

        if (context.property === 'memberRef' && ast.isArraySizeExpression(cont)) {
            const ty = ast.isTySpec(cont.subject) ?
                this.services.TypeService.getTySpecType(cont.subject) :
                this.services.TypeService.getExpressionType(cont.subject);

            if (isStructTy(ty))
                return this.createScopeForNodes(
                    ty.ref.members.filter(m => isArrayTy(this.services.TypeService.getTySpecType(m.ty)))
                );
            else
                return EMPTY_SCOPE;
        }

        if (ast.isStructLiteralMember(cont) && context.property === 'member') {
            return cont.$container.ty.ref?.members ?
                super.createScopeForNodes(cont.$container.ty.ref?.members) :
                EMPTY_SCOPE;
        } else if (ast.isElementReferenceExpr(cont) && context.property === 'ref') {
            return this.getVariablesInScope(cont);
        } else if (ast.isMemberAccessSuffix(cont)) {
            const ty = this.services.TypeService.getExpressionType(cont.$container.left);

            if (isStructTy(ty))
                return super.createScopeForNodes(ty.ref.members);
            else
                return EMPTY_SCOPE;
        }

        return super.getScope(context);
    }

    private getVariablesInScope(node: AstNode): Scope {
        const scopes: (ast.VariableDeclaration[] | ast.ParameterDeclaration[])[] = [];
        let idx = node.$containerIndex;
        let n = node.$container;

        if (!n)
            return EMPTY_SCOPE;

        do {

            if (ast.isStatement(n)) {
                let stmts;

                if (ast.isIfStmt(n))
                    stmts = n.block.stmts;
                else if (ast.isLoopStmt(n))
                    stmts = n.block.stmts;
                else if (ast.isWhileLoopStmt(n))
                    stmts = n.block.stmts;
                else if (ast.isBlockStmt(n))
                    stmts = n.stmts;

                if (stmts && idx) {
                    const varsInScope = [];
                    for (let i = 0; i < idx; i++) {
                        const stmt = stmts[i];

                        if (ast.isVariableDeclaration(stmt))
                            varsInScope.push(stmt);
                    }

                    scopes.push(varsInScope);
                }
            }

            idx = n.$containerIndex;
            n = n.$container;

            if (!n?.$container)
                return EMPTY_SCOPE;

        } while (!ast.isFunctionDefinition(n));

        scopes.push(n.parameters);

        let scope = undefined;
        for (let i = 1; i < scopes.length; i++)
            scope = this.createScopeForNodes(scopes[scopes.length - i - 1]!, scope);

        return scope ?? EMPTY_SCOPE;
    }
}

