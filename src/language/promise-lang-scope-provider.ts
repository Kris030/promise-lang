import { ParameterDeclaration, isBlockStmt, isFunctionDefinition, isIfStmt, isLoopStmt, isStatement, isStructLiteralMember, isVariableDeclaration, isWhileLoopStmt, VariableDeclaration, isElementReferenceExpr, isMemberAccessExpr, StructLiteralMember } from "../../gen/language/generated/ast.js";
import { AstNode, DefaultScopeProvider, EMPTY_SCOPE, ReferenceInfo, Scope } from "langium";
import { getType, isStructTy } from "./types.js";

export class PromiseLangScopeProvider extends DefaultScopeProvider {

    override getScope(context: ReferenceInfo): Scope {
        const cont = context.container;

        if (isStructLiteralMember(cont) && context.property === 'member') {
            return cont.$container.ty.ref?.members ?
                super.createScopeForNodes(cont.$container.ty.ref?.members) :
                EMPTY_SCOPE;
        } else if (isElementReferenceExpr(cont) && context.property === 'ref') {
            return this.getVariablesInScope(cont);
        } else if (isMemberAccessExpr(cont)) {
            const ty = getType(cont.$container.left);

            return isStructTy(ty) ?
                super.createScopeForNodes(ty.ref.members) :
                EMPTY_SCOPE;
        }

        return super.getScope(context);
    }

    // TODO: scope computation
    private getVariablesInScope(node: AstNode): Scope {
        const scopes: (VariableDeclaration[] | ParameterDeclaration[])[] = [];
        let idx = node.$containerIndex;
        let n = node.$container;

        if (!n)
            return EMPTY_SCOPE;

        do {

            if (isStatement(n)) {
                let stmts;

                if (isIfStmt(n))
                    stmts = n.block.stmts;
                else if (isLoopStmt(n))
                    stmts = n.block.stmts;
                else if (isWhileLoopStmt(n))
                    stmts = n.block.stmts;
                else if (isBlockStmt(n))
                    stmts = n.stmts;

                if (stmts && idx) {
                    const varsInScope = [];
                    for (let i = 0; i < idx; i++) {
                        const stmt = stmts[i];

                        if (isVariableDeclaration(stmt))
                            varsInScope.push(stmt);
                    }

                    scopes.push(varsInScope);
                }
            }

            idx = n.$containerIndex;
            n = n.$container;

            if (!n?.$container)
                return EMPTY_SCOPE;

        } while (!isFunctionDefinition(n));

        scopes.push(n.parameters);

        let scope = undefined;
        for (let i = 1; i < scopes.length; i++)
            scope = this.createScopeForNodes(scopes[scopes.length - i - 1]!, scope);

        return scope ?? EMPTY_SCOPE;
    }
}

