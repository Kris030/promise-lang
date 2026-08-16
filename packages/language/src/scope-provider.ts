import { AstUtils, DefaultScopeProvider, EMPTY_SCOPE, ReferenceInfo, Scope } from "langium";
import { PromiseLangServices } from "./promise-lang-module.js";
import { isArrayTy, isStructTy } from "./types.js";
import * as ast from './generated/ast.js';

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

            if (isStructTy(ty)) {
                return this.createScopeForNodes(
                    ty.ref.members.filter(m => isArrayTy(this.services.TypeService.getTySpecType(m.ty)))
                );
            } else
                return EMPTY_SCOPE;
        }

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
