import { AstUtils, type ValidationAcceptor, type ValidationChecks } from 'langium';
import type { PromiseLangServices } from './promise-lang-module.js';
import type { PromiseLangAstType } from './generated/ast.js';
import * as ast from './generated/ast.js';
import { BuiltinTypeNames } from './builtins.js';
import { isArrayTy, isErrorTy, isFunctionTy, isStructTy, typesCompatible, typeToString } from './types.js';

export function registerValidationChecks(services: PromiseLangServices) {
    const validator = services.validation.Validator;
    const registry = services.validation.ValidationRegistry;

    const checks: ValidationChecks<PromiseLangAstType> = {
        StructDeclaration: [
            validator.validateNoStructMemberLoops,
            validator.validateStructMemberNames,
            validator.validateNoDeclDuplication,
        ],
        StructLiteral: [
            validator.validateStructLiteralMembers,
            validator.validateNoBuiltinStructLiteral,
        ],
        StructLiteralMember: [
            validator.validateStructLiteralMemberTypes,
        ],
        Expression: [
            validator.validateExpressionTypes,
        ],
        AssignmentStmt: [
            validator.validateAssignmentType,
        ],
        FunctionDefinition: [
            validator.validateFunctionHasReturn,
            validator.validateNoDeclDuplication,
        ],
        ReturnStmt: [
            validator.validateReturnType,
        ],
        VariableDeclaration: [
            validator.validateNoTopLevelVariableDeclaration,
            validator.validateVariableDeclarationType,
        ],
        NamedPromiseDeclaration: [
            validator.validatePromiseExprIsBool,
            validator.validateNoDeclDuplication,
        ],
        CallExprSuffix: [
            validator.validateCallExpressionArgTypes,
        ],
        ExpressionStmt: [
            validator.validateUnusedReturn,
        ],
        NamedPromiseAttachment: [
            validator.validateNamedPromiseAttachmentArgs
        ],
        AnonymPromiseAttachment: [
            validator.validatePromiseExprIsBool,
        ]
    };

    registry.register(checks, validator);
}

export class PromiseLangValidator {

    private readonly services: PromiseLangServices;

    constructor(services: PromiseLangServices) {
        this.services = services;
    }

    validateNoDeclDuplication(
        d: ast.StructDeclaration | ast.FunctionDefinition | ast.NamedPromiseDeclaration,
        accept: ValidationAcceptor
    ): void {
        const module = AstUtils.getContainerOfType(d, ast.isModule);

    // if (!d.$document)
        if (!module)
            return;

        const dupl = AstUtils.streamAllContents(module) //d.$document.parseResult.value)
            .filter(n => n.$type === d.$type)
            .find(n => n !== d && (n as typeof d).name === d.name);

        if (dupl) {
            const ty = d.$type === 'StructDeclaration' ? 'struct' : (d.$type === 'FunctionDefinition' ? 'function' : 'promise');
            accept('error', `duplicate ${ty} declaration`, { node: d });
        }
    }

    validateNoStructMemberLoops(initialStruct: ast.StructDeclaration, accept: ValidationAcceptor): void {
        const alreadyVisitedStructs = new Set<ast.StructDeclaration>();
        const toBeProcessedStructs: ast.StructDeclaration[] = [initialStruct];

        while (toBeProcessedStructs.length !== 0) {
            const struct = toBeProcessedStructs.pop()!;
            alreadyVisitedStructs.add(struct);

            for (const m of struct.members) {
                let ty = this.services.TypeService.getTySpecType(m.ty);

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
        if (isErrorTy(this.services.TypeService.getExpressionType(e))) {
            accept('error', 'expression has error type', { node: e });
        }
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
        const tyl = this.services.TypeService.getExpressionType(ass.left);
        const tyr = this.services.TypeService.getExpressionType(ass.val);

        if (!typesCompatible(tyl, tyr)) {
            accept(
                'error',
                `can't assign value of type ${typeToString(tyl)} to variable of type ${typeToString(tyr)}`,
                { node: ass }
            );
        }
    }

    validateFunctionHasReturn(func: ast.FunctionDefinition, accept: ValidationAcceptor): void {
        const retT = this.services.TypeService.getFunctionType(func).ret;
        if (typesCompatible(retT, this.services.TypeService.builtins.all.unit))
            return;

        if (!AstUtils.streamAllContents(func).find(ast.isReturnStmt))
            accept('error', 'function has no return statement', { node: func.returnTy! });
    }

    validateReturnType(ret: ast.ReturnStmt, accept: ValidationAcceptor) {
        const func = AstUtils.getContainerOfType(ret, ast.isFunctionDefinition);
        if (!func)
            return;

        const retTy = ret.expr ? this.services.TypeService.getExpressionType(ret.expr) : this.services.TypeService.builtins.all.unit;
        const funcRetTy = this.services.TypeService.getFunctionType(func).ret;

        if (!typesCompatible(funcRetTy, retTy))
            accept('error', `function has return type ${typeToString(funcRetTy)}, not ${typeToString(retTy)}`, { node: ret });
    }

    validatePromiseExprIsBool(np: ast.NamedPromiseDeclaration | ast.AnonymPromiseAttachment, accept: ValidationAcceptor) {
        const ty = this.services.TypeService.getExpressionType(np.expr);

        if (!typesCompatible(this.services.TypeService.builtins.all.bool, ty))
            accept('error', `promises have to be boolean predicates, but expression has has return type ${typeToString(ty)}`, { node: np.expr });
    }

    validateNoTopLevelVariableDeclaration(varDecl: ast.VariableDeclaration, accept: ValidationAcceptor): void {
        if (ast.isModule(varDecl.$container))
            accept('error', 'variables can\'t be declared in the module scope', { node: varDecl });
    }

    validateVariableDeclarationType(varDecl: ast.VariableDeclaration, accept: ValidationAcceptor): void {
        if (!varDecl.ty)
            return;

        const eTy = this.services.TypeService.getExpressionType(varDecl.initial);
        const vTy = this.services.TypeService.getTySpecType(varDecl.ty);

        if (!typesCompatible(vTy, eTy))
            accept('error', `variable has type ${typeToString(vTy)} but is assigned ${typeToString(eTy)}`, { node: varDecl });
    }

    validateCallExpressionArgTypes(call: ast.CallExprSuffix, accept: ValidationAcceptor): void {
        const ft = this.services.TypeService.getExpressionType(call.$container.left);
        if (!isFunctionTy(ft)) {
            accept('error', 'calling non-function expression', { node: call.$container.$container! });
            return;
        }

        if (ft.params.length !== call.args.length) {
            accept('error', 'calling with different argument count', { node: call.$container.$container! });
        }

        const c = Math.min(call.args.length, ft.params.length);
        for (let i = 0; i < c; i++) {
            const cTy = this.services.TypeService.getExpressionType(call.args[i]!);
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

    validateStructLiteralMemberTypes(mem: ast.StructLiteralMember, accept: ValidationAcceptor): void {
        if (!mem.member.ref?.ty)
            return;

        const originalTy = this.services.TypeService.getTySpecType(mem.member.ref.ty);
        const litMemTy = this.services.TypeService.getExpressionType(mem.value);

        if (!typesCompatible(originalTy, litMemTy)) {
            accept(
                'error',
                `struct literal member type (${typeToString(litMemTy)}) doesn't match expected (${typeToString(originalTy)})`,
                { node: mem }
            );
        }
    }

    validateNoBuiltinStructLiteral(sl: ast.StructLiteral, accept: ValidationAcceptor) {
        if (
            sl.ty.ref?.name &&
            sl.ty.ref.name in this.services.TypeService.builtins.all &&
            (sl.ty.ref.name as BuiltinTypeNames) != 'unit'
        ) {
            accept('error', 'Builtins can\'t be created with struct literal expressions', { node: sl });
        }
    }

    validateUnusedReturn(es: ast.ExpressionStmt, accept: ValidationAcceptor) {
        if (!es.discardReturn && !this.services.TypeService.isPrimitiveType(this.services.TypeService.getExpressionType(es.expr), 'unit')) {
            accept('warning', 'unused return value', { node: es });
        }
    }

    validateNamedPromiseAttachmentArgs(a: ast.NamedPromiseAttachment, accept: ValidationAcceptor) {
        if (!a.promise.ref) {
            return;
        }

        const l1 = a.args.length;
        const l2 = a.promise.ref.args.length;

        if (l1 !== l2) {
            accept('error', `number of promise arguments (${l1}) doesn't match declaration (${l2})`, { node: a });
        }

        const l = Math.min(l1, l2);
        for (let i = 0; i < l; i++) {
            const t1 = this.services.TypeService.getTySpecType(a.promise.ref.args[i].ty);
            const t2 = this.services.TypeService.getExpressionType(a.args[i]);

            if (!typesCompatible(t1, t2)) {
                accept(
                    'error',
                    `invalid argument type ${typeToString(t2)}, should be ${typeToString(t1)}`,
                    { node: a.args[i] }
                );
            }
        }
    }
}
