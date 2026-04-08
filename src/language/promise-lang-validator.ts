import type { ValidationAcceptor, ValidationChecks } from 'langium';
import type { PromiseLangServices } from './promise-lang-module.js';
import * as ast from '../../gen/language/generated/ast.js';


export function registerValidationChecks(services: PromiseLangServices) {
    const validator = services.validation.PromiseLangValidator;
    const registry = services.validation.ValidationRegistry;

    const checks: ValidationChecks<ast.PromiseLangAstType> = {
        StructLiteral: [
            validator.validateStructLiteralMembers,
        ],
        FunctionDefinition: [
            validator.validateFunctionPromises,
        ],
    };

    registry.register(checks, validator);
}

export class PromiseLangValidator {

    validateStructLiteralMembers(this: void, lit: ast.StructLiteral, accept: ValidationAcceptor): void {
        const litMems = lit.members;
        const litMemDeclRefs: ast.StructMemberDeclaration[] = [];

        for (let i = 0; i < litMems.length; i++) {
            const lm = litMems[i];

            if (!lm)
                continue;

            const ref = lm.member.ref;

            // we don't need to deal with unsolved refs later
            if (!ref) {
                litMems.splice(i, 1);
                i--;
                continue;
            }

            if (litMemDeclRefs.includes(ref)) {
                accept("error", 'duplicated member in struct literal', { node: lm });
                continue;
            }

            litMemDeclRefs.push(ref);
        }

        const tyMems = lit.ty.ref?.members;
        if (!tyMems)
            return;

        for (const m of tyMems) {
            if (!litMemDeclRefs.includes(m))
                accept("error", `missing member in struct literal (${m.name})`, { node: lit });
        }
    }
} 
