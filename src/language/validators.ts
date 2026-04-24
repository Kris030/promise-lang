import { AstUtils, type ValidationAcceptor, type ValidationChecks } from 'langium';

import * as ast from '../../gen/language/generated/ast.js';

import { isArrayTy, isErrorTy, isFunctionTy, isStructTy, typesCompatible, TypeService, typeToString } from './types.js';
import type { PromiseLangServices } from './promise-lang-module.js';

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
        Expression: [
            validator.validateExpressionTypes,
        ],
        AssignmentStmt: [
            validator.validateAssignmentType,
        ],
        FunctionDefinition: [
            validator.validateFunctionHasReturn,
        ],
        ReturnStmt: [
            validator.validateReturnType,
        ],
        VariableDeclaration: [
            validator.validateNoTopLevelVariableDeclaration,
            validator.validateVariableDeclarationType,
        ],
        NamedPromiseDeclaration: [
            validator.validateNamedPromiseReturnType,
        ],
        CallExprSuffix: [
            validator.validateCallExpressionArgTypes,
        ],
    };

    registry.register(checks, validator);
    // registry.register(checks, validator, 'fast');
    // TODO: registry.register(checks, validator, 'slow');
}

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

    validateAssignmentType(ass: ast.AssignmentStmt, accept: ValidationAcceptor): void {
        const tyl = this.types.getExpressionType(ass.left);
        const tyr = this.types.getExpressionType(ass.val);

        if (!typesCompatible(tyl, tyr)) {
            accept(
                'error',
                `can't assign value of type ${typeToString(tyl)} to variable of type ${typeToString(tyr)}`,
                { node: ass }
            );
        }
    }

    validateFunctionHasReturn(func: ast.FunctionDefinition, accept: ValidationAcceptor): void {
        if (typesCompatible(this.types.getTySpecType(func.returnTy), this.types.builtins.all.unit))
            return;

        if (!AstUtils.streamAllContents(func).find(ast.isReturnStmt))
            accept('error', 'function has no return statement', { node: func.returnTy });
    }

    validateReturnType(ret: ast.ReturnStmt, accept: ValidationAcceptor) {
        const func = AstUtils.getContainerOfType(ret, ast.isFunctionDefinition);
        if (!func)
            return;

        const retTy = ret.expr ? this.types.getExpressionType(ret.expr) : this.types.builtins.all.unit;
        const funcRetTy = this.types.getTySpecType(func.returnTy);

        if (!typesCompatible(funcRetTy, retTy))
            accept('error', `function has return type ${typeToString(funcRetTy)}, not ${typeToString(retTy)}`, { node: ret });
    }

    validateNamedPromiseReturnType(np: ast.NamedPromiseDeclaration, accept: ValidationAcceptor) {
        const ty = this.types.getExpressionType(np.expr);

        if (!typesCompatible(this.types.builtins.all.bool, ty))
            accept('error', `promises have to be boolean predicates, but expression has has return type ${typeToString(ty)}`, { node: np.expr });
    }

    validateNoTopLevelVariableDeclaration(varDecl: ast.VariableDeclaration, accept: ValidationAcceptor): void {
        if (ast.isModule(varDecl.$container))
            accept('error', 'variables can\'t be declared in the module scope', { node: varDecl });
    }

    validateVariableDeclarationType(varDecl: ast.VariableDeclaration, accept: ValidationAcceptor): void {
        const eTy = this.types.getExpressionType(varDecl.initial);
        const vTy = this.types.getTySpecType(varDecl.ty);

        if (!typesCompatible(vTy, eTy))
            accept('error', `variable has type ${typeToString(vTy)} but is assigned ${typeToString(eTy)}`, { node: varDecl });
    }

    validateCallExpressionArgTypes(call: ast.CallExprSuffix, accept: ValidationAcceptor): void {
        const ft = this.types.getExpressionType(call.$container.left);
        if (!isFunctionTy(ft)) {
            accept('error', 'calling non-function expression', { node: call.$container.$container! });
            return;
        }

        if (ft.params.length !== call.args.length)
            accept('error', 'calling with different argument count', { node: call.$container.$container! });

        const c = Math.min(call.args.length, ft.params.length);
        for (let i = 0; i < c; i++) {
            const cTy = this.types.getExpressionType(call.args[i]!);
            const fTy = ft.params[i]!;

            if (!typesCompatible(cTy, fTy)) {
                accept(
                    'error',
                    `invalid argument type ${typeToString(cTy)}, should be ${typeToString(fTy)}`,
                    { node: call.args[i]! }
                );
            }
        }
    }

    validateFunctionPromises(fn: ast.FunctionDefinition, accept: ValidationAcceptor): void {
        void accept;
        void fn;
    }
}
