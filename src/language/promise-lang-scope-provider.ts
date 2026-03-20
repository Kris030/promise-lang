import { } from "../../gen/language/generated/ast.js";
import { DefaultScopeProvider, ReferenceInfo, Scope } from "langium";

export class PromiseLangScopeProvider extends DefaultScopeProvider {

    override getScope(context: ReferenceInfo): Scope {
        return super.getScope(context);
    }
}
