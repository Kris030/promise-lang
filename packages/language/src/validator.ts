import { isArrayTy, isErrorTy, isFunctionTy, isStructTy, typesCompatible, typeToString } from './types.js';
import { CancellationToken, DiagnosticSeverity, Location } from 'vscode-languageserver';
import { AstUtils, type ValidationAcceptor, type ValidationChecks } from 'langium';
import type { PromiseLangServices } from './promise-lang-module.js';
import type { PromiseLangAstType } from './generated/ast.js';
import { builtinsURI } from './workspacemanager.js';
import { computeReachable } from './controlflow.js';
import { BuiltinTypeNames } from './builtins.js';
import { promiseToString } from './utils.js';
import * as ast from './generated/ast.js';

export function registerValidationChecks(services: PromiseLangServices) {
    const validator = services.validation.Validator;
    const registry = services.validation.ValidationRegistry;

    const fastChecks: ValidationChecks<PromiseLangAstType> = {
        StructDeclaration: [
            validator.validateNoStructMemberLoops,
            validator.validateStructMemberNames,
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
            validator.validateAssignmentLeftAssignable,
            validator.validateAssignmentType,
        ],
        FunctionDefinition: [
            validator.validateNoNativeFunctionsOutsideBuiltins,
            validator.validateNoEffectfulCallInPureContext,
            validator.validateFunctionHasReturn,
            validator.validateNoUnusedVariables,
            validator.validateAllPathsReturn,
            validator.validateNoDeadCode,
            validator.validatePromises,
        ],
        ReturnStmt: [
            validator.validateReturnType,
        ],
        VariableDeclaration: [
            validator.validateNoTopLevelVariableDeclaration,
            validator.validateVariableDeclarationType,
        ],
        NamedPromiseDeclaration: [
            validator.validateNoEffectfulCallInPureContext,
            validator.validatePromiseExprIsBool,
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
            validator.validateNoEffectfulCallInPureContext,
            validator.validatePromiseExprIsBool,
        ],
        IndexExprSuffix: [
            validator.validateIndexExprArgType,
        ],
        AssertStmt: [
            validator.validateAssertStmtBool,
        ],
        Module: [
            validator.validateUniqueTopLevelDeclNames,
        ],
        CreateArrayExpr: [
            validator.validateCreateArrayWithFnType,
        ],
    };

    registry.register(fastChecks, validator);

    // const slowChecks: ValidationChecks<PromiseLangAstType> = {
    //     FunctionDefinition: [
    //         validator.validatePromises,
    //     ],
    // };

    // registry.register(slowChecks, validator, 'slow');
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
                    if ((ty.size ?? 1) > 0)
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

    // TODO: obsolete?
    validateFunctionHasReturn(func: ast.FunctionDefinition, accept: ValidationAcceptor): void {
        if (func.stmts === 'native')
            return;

        const retT = this.services.TypeService.getCallableType(func).ret;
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
        const funcRetTy = this.services.TypeService.getCallableType(func).ret;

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

            if (!typesCompatible(fTy, cTy)) {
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
        if (es.discardReturn)
            return;

        const t = this.services.TypeService.getExpressionType(es.expr);

        if (!isErrorTy(t) && !this.services.TypeService.isPrimitiveType(t, 'unit')) {
            accept('warning', 'unused return value', { node: es });
        }
    }

    validateNamedPromiseAttachmentArgs(a: ast.NamedPromiseAttachment, accept: ValidationAcceptor) {
        if (!a.promise.ref) {
            return;
        }

        const l1 = a.args.length;
        const l2 = a.promise.ref.parameters.length;

        if (l1 !== l2) {
            accept('error', `number of promise arguments (${l1}) doesn't match declaration (${l2})`, { node: a });
        }

        const l = Math.min(l1, l2);
        for (let i = 0; i < l; i++) {
            const t1 = this.services.TypeService.getTySpecType(a.promise.ref.parameters[i].ty);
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

    validateNoNativeFunctionsOutsideBuiltins(fn: ast.FunctionDefinition, accept: ValidationAcceptor) {
        if (fn.stmts === 'native' && AstUtils.getDocument(fn).uri !== builtinsURI) {
            accept('error', 'native functions can\'t be declared outside the builtins library', { node: fn });
        }
    }

    validateNoEffectfulCallInPureContext(fn: ast.FunctionDefinition | ast.NamedPromiseDeclaration | ast.AnonymPromiseAttachment, accept: ValidationAcceptor) {
        const func = ast.isFunctionDefinition(fn);
        if (func && fn.stmts === 'native')
            return;

        const effectfulCtx = func && fn.effectful;

        let noEffectfulCalls = false;
        for (const call of AstUtils.streamAllContents(fn)) {
            if (!ast.isCallExprSuffix(call))
                continue;

            const t = this.services.TypeService.getExpressionType(call.$container.left);
            if (!isFunctionTy(t))
                continue;

            if (!effectfulCtx && t.effectful) {
                accept('error', 'effectful function called in pure context', { node: call.$container });
                noEffectfulCalls = true;
            }
        }

        // TODO: no workie
        if (noEffectfulCalls && func && fn.effectful) {
            accept('warning', 'pure function declared effectful', { node: fn, keyword: 'eff' });
        }
    }

    validateNoUnusedVariables(fn: ast.FunctionDefinition, accept: ValidationAcceptor) {
        if (fn.stmts === 'native')
            return;

        const paramsUsed = new Map<ast.ParameterDeclaration, boolean>(fn.parameters.map(p => [p, p.name[0] === '_']));
        const varsUsed = new Map<ast.VariableDeclaration, boolean>();

        for (const node of AstUtils.streamAllContents(fn)) {
            if (ast.isVariableDeclaration(node) && node.name[0] !== '_') {
                varsUsed.set(node, false);
            } else if (ast.isElementReferenceExpr(node) && node.element.ref && node.element.ref.name[0] !== '_') {
                if (ast.isParameterDeclaration(node.element.ref)) {
                    paramsUsed.set(node.element.ref, true);
                } else if (ast.isVariableDeclaration(node.element.ref)) {
                    varsUsed.set(node.element.ref, true);
                }
            }
        }

        for (const [v, used] of varsUsed.entries()) {
            if (!used) {
                accept('warning', 'unused variable', { node: v, property: 'name' });
            }
        }

        for (const [v, used] of paramsUsed.entries()) {
            if (!used) {
                accept('warning', 'unused parameter', { node: v, property: 'name' });
            }
        }
    }

    validateNoDeadCode(fn: ast.FunctionDefinition, accept: ValidationAcceptor) {
        if (fn.stmts === 'native')
            return;

        const ctrlFlowGrph = this.services.ControlFlowService.build(fn.stmts);

        const reachable = new Set<number>([ctrlFlowGrph.entry]);
        const toVisit = [ctrlFlowGrph.entry];

        while (toVisit.length > 0) {
            const block = ctrlFlowGrph.blocks[toVisit.shift()!];

            for (const e of block.branches) {
                const isReachable = computeReachable(e.reachable, this.services.ConstEvaluator);
                if (isReachable && !reachable.has(e.to)) {
                    reachable.add(e.to);
                    toVisit.push(e.to);
                }
            }
        }

        // TODO: improve logic
        // This doesn't merge adjacent / overlapping blocks or block containing other blocks.
        // It should also mark the whole block / loop ast node as unreachable if all elements of it are.
        for (let i = 0; i < ctrlFlowGrph.blocks.length; i++) {
            const b = ctrlFlowGrph.blocks[i];

            if (reachable.has(i) || b.statements.length === 0 || i === ctrlFlowGrph.entry || i === ctrlFlowGrph.exit)
                continue;

            accept('warning', 'unreachable code', {
                node: b.statements[0].$container!,
                range: {
                    start: b.statements[0].$cstNode!.range.start,
                    end: b.statements[b.statements.length - 1].$cstNode!.range.end,
                },
            });
        }
    }

    async validatePromises(fn: ast.FunctionDefinition, accept: ValidationAcceptor, cancelToken: CancellationToken) {
        // don't run if document has errors
        // TODO: good idea?
        if (AstUtils.getDocument(fn).diagnostics?.some(d => d.severity === DiagnosticSeverity.Error))
            return;

        if (fn.stmts === 'native')
            return;

        const vps = this.services.VerificationService.getVerificationPoints(fn);

        for (const vp of vps) {
            let res;
            try {
                const verifiable = await this.services.VerificationService.buildVerifiable(vp);
                res = await this.services.VerificationService.executeVerifiable(verifiable, { cancelToken, });
            } catch (e) {
                if (e instanceof Error) {
                    accept('error', `error executing verifiable of type ${vp.point.t}: ${e.message}\n${e.stack}`, { node: vp.point.node });
                } else {
                    accept('error', `error executing verifiable of type ${vp.point.t}: ${e}`, { node: vp.point.node });
                }
                continue;
            }

            if (res.success) {
                for (const { node, explanation } of res.remarks) {
                    accept('hint', `promise verified: ${explanation}`, { node: node });
                }
            } else {
                const vpLoc = Location.create(AstUtils.getDocument(vp.point.node).uri.toString(), vp.point.node.$cstNode!.range);
                const relatedInformation = [
                    {
                        message: `verification point type: ${vp.point.t}`,
                        location: vpLoc,
                    },

                    ...vp.promises.map(p => ({
                        message: `promise: ${promiseToString(p)}`,
                        location: vpLoc,
                    })),

                    ...res.counterExampleTrace.map(({ node, explanation, }) => ({
                        location: Location.create(AstUtils.getDocument(node).uri.toString(), node.$cstNode!.range),
                        message: explanation,
                    })),
                ];

                accept('error', res.explanation, {
                    node: vp.point.node,
                    relatedInformation,
                    property: 'name',
                });
            }
        }
    }

    validateAllPathsReturn(fn: ast.FunctionDefinition, accept: ValidationAcceptor) {
        if (fn.stmts === 'native')
            return;

        if (typesCompatible(this.services.TypeService.getCallableType(fn).ret, this.services.TypeService.builtins.all.unit))
            return;

        const ctrlFlowGrph = this.services.ControlFlowService.build(fn.stmts);

        const nonReturningPaths = this.services.ControlFlowService.getNonReturningPaths(ctrlFlowGrph);

        for (const block of nonReturningPaths) {
            if (block.containerNode === 'entry') {
                accept('error', 'not all paths return a value', {
                    node: fn,
                    property: 'name',
                });
            } else {
                accept('error', 'not all paths return a value', {
                    node: block.containerNode,
                });
            };
        }
    }

    validateIndexExprArgType(idx: ast.IndexExprSuffix, accept: ValidationAcceptor) {
        const idxTy = this.services.TypeService.getExpressionType(idx.idx);
        if (!this.services.TypeService.isPrimitiveType(idxTy, 'usize')) {
            accept('error', `index expression must be of type usize, but is ${typeToString(idxTy)}`, { node: idx.idx });
        }
    }

    validateAssignmentLeftAssignable(stmt: ast.AssignmentStmt, accept: ValidationAcceptor) {
        let e = stmt.left;
        while (!ast.isElementReferenceExpr(e)) {
            if (ast.isPostfixExpr(e)) {
                if (ast.isCallExprSuffix(e.suffix)) {
                    accept('error', 'Left hand side of assignment can\'t be a function call', { node: e, });
                }

                e = e.left;
            } else {
                accept('error', 'Left hand side of assignment has to be a postfix expression or an element reference expression', { node: e, });
            }
        }

        if (ast.isCallable(e.element.ref)) {
            accept('error', 'Can\'t assign to a function', { node: stmt, });
        }
    }

    validateAssertStmtBool(stmt: ast.AssertStmt, accept: ValidationAcceptor) {
        if (!this.services.TypeService.isPrimitiveType(this.services.TypeService.getExpressionType(stmt.expr), 'bool')) {
            accept('error', 'assert statement expression is non-boolean', { node: stmt.expr, });
        }
    }

    validateUniqueTopLevelDeclNames(m: ast.Module, accept: ValidationAcceptor) {
        const s = new Set();

        for (const d of m.declarations) {
            if (s.has(d.name)) {
                accept('error', 'Duplicate declaration', { node: d, property: 'name', });
            } else
                s.add(d.name);
        }
    }

    validateCreateArrayWithFnType(c: ast.CreateArrayExpr, accept: ValidationAcceptor) {
        if (!c.withFn)
            return;

        const t = this.services.TypeService.getExpressionType(c.default);

        if (!this.services.TypeService.isValidCreateArrayFnTy(t))
            accept('error', 'create_array_fn requires (idx: usize) -> T', { node: c.default });
    }
}
