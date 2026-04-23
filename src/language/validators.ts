import type { AstNode, ValidationAcceptor, ValidationChecks } from 'langium';

import * as ast from '../../gen/language/generated/ast.js';

import { isArrayTy, isErrorTy, isStructTy, TypeService } from './types.js';
import type { PromiseLangServices } from './promise-lang-module.js';

// import { Arith, Bool, Solver as Z3Solver, init, Context as Z3Context } from 'z3-solver';

export function registerValidationChecks(services: PromiseLangServices) {
    const validator = services.validation.PromiseLangValidator;
    const registry = services.validation.ValidationRegistry;

    const checks: ValidationChecks<ast.PromiseLangAstType> = {
        StructDeclaration: [
            validator.validateNoStructMemberLoops,
            validator.validateStructMemberNames,
        ],
        StructLiteral: [
            validator.validateStructLiteralMembers,
        ],
        // FunctionDefinition: [
        //     validator.validateFunctionPromises,
        // ],
        Expression: [
            validator.validateExpressionTypes,
        ],
        NamedPromiseDeclaration: [
            validator.validateNamedPromiseDeclaration,
        ],
    };

    registry.register(checks, validator);
    // registry.register(checks, validator, 'fast');
    // TODO: registry.register(checks, validator, 'slow');
}

// const { Context: Z3ContextCtr } = await init();

export class PromiseLangValidator {

    private readonly types: TypeService;

    constructor(types: TypeService) {
        this.types = types;
    }

    validateNoStructMemberLoops(initialStruct: ast.StructDeclaration, accept: ValidationAcceptor): void {
        const alreadyVisitedStructs = new Set<ast.StructDeclaration>();
        const toBeProcessedStructs: ast.StructDeclaration[] = [initialStruct];

        while (toBeProcessedStructs.length !== 0) {
            const struct = toBeProcessedStructs.pop()!;
            alreadyVisitedStructs.add(struct);

            for (const m of struct.members) {
                let ty = this.types.getTySpecType(m.ty);

                // resolve array members too, if not 0 sized
                while (isArrayTy(ty)) {
                    if (ty.size > 0)
                        ty = ty.elem;
                    else
                        break;
                }

                if (!isStructTy(ty))
                    continue;

                const ref = ty.ref;

                if (alreadyVisitedStructs.has(ref))
                    accept('error', 'cycle in struct declarations', { node: m });
                else if (!toBeProcessedStructs.includes(ref))
                    toBeProcessedStructs.push(ref);
            }
        }
    }

    validateStructMemberNames(struct: ast.StructDeclaration, accept: ValidationAcceptor): void {
        const ms = new Set<string>();

        for (const m of struct.members) {
            if (ms.has(m.name))
                accept('error', 'struct members must have different names', { node: m });
            else
                ms.add(m.name);
        }
    }

    // FIXME: NamedPromiseDeclaration for all expressions...?
    validateNamedPromiseDeclaration(d: ast.NamedPromiseDeclaration, accept: ValidationAcceptor) {
        if (ast.isNamedPromiseDeclaration(d)) {
            if (!d.ty)
                accept('error', 'no ty for named promise declaration????', { node: d });
        } else
            console.log(`validateNamedPromiseDeclaration for ${(d as AstNode).$type}????`);
    }

    validateExpressionTypes(e: ast.Expression, accept: ValidationAcceptor) {
        if (isErrorTy(this.types.getExpressionType(e)))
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

    validateCallExpression(call: ast.CallExprSuffix, accept: ValidationAcceptor): void {
        void accept;
        void call;

        // const fn = call.$container.left;
    }

    validateFunctionPromises(fn: ast.FunctionDefinition, accept: ValidationAcceptor): void {
        void accept;
        void fn;
        // const ctx = Z3ContextCtr(fn.name);
        // const solver = new ctx.Solver();

        // exprToZ3(undefined!, ctx, solver);
    }
}

// false + 10 + 20
// TODO: z3 as job with timeout

// function exprToZ3<Name extends string>(expr: ast.Expression, ctx: Z3Context<Name>, solver: Z3Solver<Name>): Arith<Name> | Bool<Name> | null {

//     // expr.$cstNode?.text
//     if (ast.isPrefixUnaryExpr(expr)) {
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
