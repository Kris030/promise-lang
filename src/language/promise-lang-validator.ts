import { PromiseLangAstType, StructLiteral, StructMemberDeclaration } from '../../gen/language/generated/ast.js';
import type { ValidationAcceptor, ValidationChecks } from 'langium';
import type { PromiseLangServices } from './promise-lang-module.js';

export function registerValidationChecks(services: PromiseLangServices) {
    const validator = services.validation.PromiseLangValidator;
    const registry = services.validation.ValidationRegistry;

    const checks: ValidationChecks<PromiseLangAstType> = {
        StructLiteral: [
            validator.validateStructLiteralMembers,
        ],
    };

    registry.register(checks, validator);
}

export class PromiseLangValidator {

    validateStructLiteralMembers(this: void, lit: StructLiteral, accept: ValidationAcceptor): void {
        const litMems = lit.members;
        const litMemDeclRefs: StructMemberDeclaration[] = [];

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

        if (!lit.ty.ref?.members)
            return;

        for (const m of lit.ty.ref?.members) {
            if (!litMemDeclRefs.includes(m))
                accept("error", `missing member in struct literal (${m.name})`, { node: lit });
        }
    }
} 
