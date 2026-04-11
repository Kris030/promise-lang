import type { AstNode, ValidationAcceptor, ValidationChecks } from 'langium';
import type { PromiseLangServices } from './promise-lang-module.js';
import * as ast from '../../gen/language/generated/ast.js';
import { isErrorTy, TypeService } from './types.js';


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
        Expression: [
            validator.validateExpressionTypes,
        ],
        NamedPromiseDeclaration: [
            validator.validateNamedPromiseDeclaration,
        ],
    };

    registry.register(checks, validator);
}

export class PromiseLangValidator {

    private readonly types: TypeService;

    constructor(types: TypeService) {
        this.types = types;
    }

    // TODO: no struct member loop

    // FIXME: NamedPromiseDeclaration for all expressions...?
    validateNamedPromiseDeclaration(d: ast.NamedPromiseDeclaration, accept: ValidationAcceptor) {
        if (ast.isNamedPromiseDeclaration(d)) {
            if (!d.ty)
                accept('error', 'no ty for named promise declaration????', { node: d });
        } else
            console.log(`validateNamedPromiseDeclaration for ${(d as AstNode).$type}????`);
    }

    validateExpressionTypes(e: ast.Expression, accept: ValidationAcceptor) {
        if (isErrorTy(this.types.getType(e)))
            accept('error', 'expression has error type', { node: e });
    }

    validateStructLiteralMembers(lit: ast.StructLiteral, accept: ValidationAcceptor): void {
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
                accept('error', 'duplicated member in struct literal', { node: lm });
                continue;
            }

            litMemDeclRefs.push(ref);
        }

        const tyMems = lit.ty.ref?.members;
        if (!tyMems)
            return;

        for (const m of tyMems) {
            if (!litMemDeclRefs.includes(m))
                accept('error', `missing member in struct literal (${m.name})`, { node: lit });
        }
    }
} 
}

// false + 10 + 20

// function exprToZ3<Name extends string>(expr: Expression, ctx: Z3Context<Name>, solver: Z3Solver<Name>): Arith<Name> | Bool<Name> | null {
//     if (isPrefixUnaryExpr(expr)) {
//         const inner = exprToZ3(expr.expr, ctx, solver);

//         if (!inner)
//             return null;

//         switch (expr.op) {
//             case '!': return ctx.Not(inner);
//             case '+': return inner;
//             case '-': return inner.neg();
//             case '~': return;
//         }
//     }

//     return null;
// }
