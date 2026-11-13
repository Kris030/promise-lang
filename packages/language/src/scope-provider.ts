import { AstUtils, DefaultScopeProvider, EMPTY_SCOPE, ReferenceInfo, Scope } from 'langium';
import { PromiseLangServices } from './promise-lang-module.js';
import { isArrayTy, isStructTy } from './types.js';
import * as ast from './generated/ast.js';

export class PromiseLangScopeProvider extends DefaultScopeProvider {

    private readonly services: PromiseLangServices;

    constructor(services: PromiseLangServices) {
        super(services);

        this.services = services;
    }

    override getScope(context: ReferenceInfo): Scope {
        const cont = context.container;

        // in case of element references, only include the lexically last instance in the scope to allow for variable shadowing
        // if (ast.isElementReferenceExpr(cont)) {
        //     if (!cont.$cstNode) {
        //         // m.set(n.name, n);
        //         // continue;
        //         throw new Error("????");
        //     }

        //     const m = new Map<string, ast.ReferableDecl>();
        //     const ns = [
        //         ...super.getScope(context)
        //             .getAllElements()
        //             .map(d => d.node)
        //             .filter((n): n is ast.ReferableDecl & { $cstNode: CstNode } =>
        //                 ast.isReferableDecl(n) &&
        //                 n.$cstNode !== undefined &&
        //                 (ast.isModule(n.$container) || n.$cstNode.offset <= cont.$cstNode!.offset)
        //             )
        //     ];

        //     for (const n of ns) {
        //         const no = m.get(n.name);

        //         // not old node is after new node
        //         if (!(no && no.$cstNode!.offset > n.$cstNode.offset)) {
        //             m.set(n.name, n);
        //         }
        //     }

        //     return this.createScopeForNodes(
        //         [...m.values()]//.sort((a, b) => (a.$cstNode?.offset ?? -2) - (b.$cstNode?.offset ?? -1))
        //     );
        // }

        // array_size(<expr/type>::member)
        if (context.property === 'memberRef' && ast.isArraySizeExpression(cont)) {
            const ty = ast.isTySpec(cont.subject) ?
                this.services.TypeService.getTySpecType(cont.subject) :
                this.services.TypeService.getExpressionType(cont.subject);

            if (isStructTy(ty)) {
                return this.createScopeForNodes(
                    ty.ref.members.filter(m => isArrayTy(this.services.TypeService.getTySpecType(m.ty)))
                );
            } else
                return EMPTY_SCOPE;
        }

        // in sruct literals, provide the members of the struct type: Vec2 { x: ..., y: ... }
        if (ast.isStructLiteralMember(cont) && context.property === 'member') {
            return cont.$container.ty.ref?.members ?
                this.createScopeForNodes(cont.$container.ty.ref?.members) :
                EMPTY_SCOPE;
        } else if (ast.isMemberAccessSuffix(cont)) {
            const ty = this.services.TypeService.getExpressionType(cont.$container.left);

            if (isStructTy(ty))
                return this.createScopeForNodes(ty.ref.members);
            else
                return EMPTY_SCOPE;
        }

        // if we're in a promise attachment in a struct member, allow to refer to other members
        const structMember = AstUtils.getContainerOfType(cont, ast.isStructMemberDeclaration);
        if (structMember && AstUtils.getContainerOfType(cont, ast.isPromiseAttachment)) {
            return this.createScope(
                super.getScope(context)
                    .getAllElements()
                    .filter(r => r.node !== structMember)
            );
        }

        return super.getScope(context);
    }
}
