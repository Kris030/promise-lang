import { DefaultScopeProvider, EMPTY_SCOPE, ReferenceInfo, Scope } from "langium";
import { isStructLiteralMember, StructLiteralMember } from "../../gen/language/generated/ast.js";

export class PromiseLangScopeProvider extends DefaultScopeProvider {

    override getScope(context: ReferenceInfo): Scope {

        if (isStructLiteralMember(context.container)) {
            const cont = context.container as StructLiteralMember;
            if (context.property === 'member') {
                if (cont.$container.ty.ref?.members)
                    return super.createScopeForNodes(cont.$container.ty.ref?.members);
                else
                    return EMPTY_SCOPE;
            }
        }


        return super.getScope(context);
    }
}
