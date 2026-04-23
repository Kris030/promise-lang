import { AstNode, DefaultScopeProvider, EMPTY_SCOPE, LangiumCoreServices, ReferenceInfo, Scope } from "langium";
import * as ast from "../../gen/language/generated/ast.js";
import { TypeService, isStructTy } from "./types.js";

export class PromiseLangScopeProvider extends DefaultScopeProvider {

    private tys: TypeService;

    constructor(services: LangiumCoreServices, tys: TypeService) {
        super(services);
        this.tys = tys;
    }

    override getScope(context: ReferenceInfo): Scope {
        const cont = context.container;

        if (ast.isStructLiteralMember(cont) && context.property === 'member') {
            return cont.$container.ty.ref?.members ?
                super.createScopeForNodes(cont.$container.ty.ref?.members) :
                EMPTY_SCOPE;
        } else if (ast.isElementReferenceExpr(cont) && context.property === 'ref') {
            return this.getVariablesInScope(cont);
        } else if (ast.isMemberAccessSuffix(cont)) {
            // TODO: $container is generic ASTNode
            const ty = this.tys.getExpressionType((cont.$container as ast.PostfixExpr).left);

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

