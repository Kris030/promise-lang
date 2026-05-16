import { builtinIntegerTypeNames, builtinNumericTypeNames } from "./builtins.js";
import { isArrayTy, isErrorTy, isFunctionTy, PrimitiveType } from "./types.js";
import { getFloatRoundingMode, getSizeTypeBits, zero } from "./utils.js";
import { PromiseLangServices } from "./promise-lang-module.js";
import { AstNode, AstUtils } from "langium";
import * as ast from './generated/ast.js';

export type Verifiable = string;

// TODO: more?
export type VerificationPoint = {
    point: (
        { t: 'binary', node: ast.BinaryExpr['left'] | ast.BinaryExpr['right'] } |
        { t: 'assign', node: NonNullable<ast.AssignmentStmt['val']> } |
        { t: 'return', node: NonNullable<ast.ReturnStmt['expr']> } |
        { t: 'param', node: ast.CallExprSuffix['args'][number] } |
        { t: 'index', node: ast.IndexExprSuffix['idx'] }
        // { t: 'cast', node: ast.CastExpression['expr'] }
    ),

    promises: ast.PromiseAttachment[],
};

export type VerificationResult = {
    success: boolean,

    reason: string,

    counterExampleTrace: {
        reason: string,
        // TODO: examples
    }[],
};

export interface VerificationService {
    getVerificationPoints(fn: ast.FunctionDefinition): VerificationPoint[];

    // TODO: up to verification point
    buildVerifiable(fn: ast.FunctionDefinition, upTo: VerificationPoint): Verifiable;

    executeVerifiable(ver: Verifiable): VerificationResult;
}

export class UncachedVerificationService implements VerificationService {

    // private ctx: Z3Context<'promise-lang'> = null!;

    private readonly services: PromiseLangServices;

    constructor(services: PromiseLangServices) {
        this.services = services;

        // z3init().then(({ Context, Z3: _ }) => {
        //     this.ctx = Context('promise-lang');
        // });
    }

    executeVerifiable(ver: Verifiable): VerificationResult {
        return null!;
    }

    public getVerificationPoints(fn: ast.FunctionDefinition): VerificationPoint[] {
        const getVer = (e: AstNode): VerificationPoint[] => {

            if (ast.isCallExprSuffix(e)) {
                const t = this.services.TypeService.getExpressionType(e.$container.left);
                const vps: VerificationPoint[] = [];

                if (!isFunctionTy(t))
                    return vps;

                for (let i = 0; i < e.args.length; i++) {
                    const param = t.params[i];
                    if (isErrorTy(param) || !param.promises)
                        continue;

                    vps.push({ point: { t: 'param', node: e.args[i] }, promises: param.promises, });
                }

                return vps;
            }

            if (ast.isIndexExprSuffix(e)) {
                const t = this.services.TypeService.getExpressionType(e.$container.left);

                if (!isArrayTy(t))
                    return [];

                const p = this.services.parser.LangiumParser.parse<ast.PromiseAttachment>(
                    `{ $ < ${t.size}usize }`,
                    { rule: 'AnonymPromiseAttachment' },
                ).value;

                return [{
                    point: { t: 'index', node: e.idx, },
                    promises: [p],
                }];
            }

            /* if (ast.isCastExpression(e)) {
                let promises: ast.PromiseAttachment[];

                const tFrom = this.services.TypeService.getExpressionType(e.expr);
                const tTo = this.services.TypeService.getTySpecType(e.to);

                switch (this.services.TypeService.builtins.castMatrix[]) {
                    case value:

                        break;

                    default:
                        break;
                }
                return [{ point: { t: 'cast', node: e.expr }, promises, }];
            } */

            if (ast.isBinaryExpr(e)) {
                // TODO: overflow?
                const rt = this.services.TypeService.getExpressionType(e.right);

                if (this.services.TypeService.isPrimitiveType(rt, ...builtinNumericTypeNames) && ['%', '/'].includes(e.operator)) {
                    /* const p: ast.PromiseAttachment = {
                        $type: 'PromiseAttachment',
                        $container: null!,
                        attachment: {
                            $type: "AnonymPromiseAttachment",
                            $container: null!,

                            expr: {
                                $type: 'BinaryExpr',
                                left: { $type: 'PromiseSubjectReference', },
                                operator: '!=',
                                right: {
                                    $type: this.services.TypeService.isPrimitiveType(rt, ...builtinIntegerTypeNames) ?
                                        'IntLiteral' : 'FloatLiteral',
                                    val: zero(rt.ref.name),
                                },
                            } as ast.BinaryExpr,
                        } as ast.AnonymPromiseAttachment,
                    }; */

                    const p = this.services.parser.LangiumParser.parse<ast.PromiseAttachment>(
                        `{ $ != ${zero(rt.ref.name)} }`,
                        { rule: 'AnonymPromiseAttachment' },
                    ).value;

                    return [{
                        point: { t: 'binary', node: e.right, },
                        promises: [p],
                    }];
                }

            }

            if (ast.isReturnStmt(e) && e.expr && fn.returnTy.promises.length !== 0) {
                return [{
                    point: { t: 'return', node: e.expr, },
                    promises: fn.returnTy.promises,
                }];
            }

            if (ast.isVariableDeclaration(e)) {
                const t = this.services.TypeService.getReferableDeclType(e);

                if (!isErrorTy(t) && t.promises) {
                    return [{
                        point: { t: 'assign', node: e.initial, },
                        promises: t.promises,
                    }];
                }
            }

            if (ast.isAssignmentStmt(e)) {
                const t = this.services.TypeService.getExpressionType(e.left);

                if (!isErrorTy(t) && t.promises) {
                    return [{
                        point: { t: 'assign', node: e.val, },
                        promises: t.promises,
                    }];
                }
            }

            return [];
        };

        // TODO: optimize
        return AstUtils.streamAllContents(fn)
            .filter(n => AstUtils.getContainerOfType(n, ast.isFunctionDefinition) === fn).flatMap(getVer)
            .toArray();
    }

    createDeclares(variables: Set<string>, el: ast.NamedElementDecl /* , prefix = '' */): string[] {
        const t = this.services.TypeService.getNamedElementDeclType(el);

        // TODO: not just builtins
        if (!this.services.TypeService.isPrimitiveType(t))
            return [];

        let name = el.name; //`${prefix}${el.name}`;
        while (variables.has(name)) {
            name += "'";
        }

        variables.add(name);

        let v: string;
        switch (t.ref.name) {
            case 'unit': return []; // TODO: unit?

            case 'bool': v = `(declare-const ${name} Bool)`; break;
            case 'char': v = `(declare-const ${name} Unicode)`; break;

            case 'f32': v = `(declare-const ${name} Float32)`; break;
            case 'f64': v = `(declare-const ${name} Float64)`; break;

            case 'u8': v = `(declare-const ${name} (_ BitVec 8))`; break;
            case 'u16': v = `(declare-const ${name} (_ BitVec 16))`; break;
            case 'u32': v = `(declare-const ${name} (_ BitVec 32))`; break;
            case 'u64': v = `(declare-const ${name} (_ BitVec 64))`; break;
            case 'u128': v = `(declare-const ${name} (_ BitVec 128))`; break;

            case 'i8': v = `(declare-const ${name} (_ BitVec 8))`; break;
            case 'i16': v = `(declare-const ${name} (_ BitVec 16))`; break;
            case 'i32': v = `(declare-const ${name} (_ BitVec 32))`; break;
            case 'i64': v = `(declare-const ${name} (_ BitVec 64))`; break;
            case 'i128': v = `(declare-const ${name} (_ BitVec 128))`; break;

            case 'usize': v = `(declare-const ${name} (_ BitVec ${getSizeTypeBits()}))`; break;
            case 'isize': v = `(declare-const ${name} (_ BitVec ${getSizeTypeBits()}))`; break;

            default:
                const exhaust: never = t.ref.name;
                return exhaust;
        }

        return [v];
    }

    public buildVerifiable(fn: ast.FunctionDefinition, upTo: ast.Element): Verifiable {
        let asserts: {
            usedVars: Set<ast.NamedElementDecl>,
            assert: string,
        }[] = [];

        const variables = new Set<string>();

        const range = {
            start: fn.$cstNode?.range.start!,
            end: upTo.$cstNode?.range.start!,
        };

        for (const param of fn.parameters) {
            asserts.push({
                usedVars: new Set(), // technically doesn't 'use' the variables
                assert: this.createDeclares(variables, param).join('\n'),
            });
        }

        const inner = (e: ast.Statement | ast.Expression) => {
            if (!CstUtils.inRange(range, e.$cstNode!.range))
                return;

            if (ast.isBlockStmt(e)) {
                for (const s of e.stmts)
                    inner(s);

                return;
            }

            if (ast.isAssignmentStmt(e)) {

                inner(e.left);
                inner(e.val);

                // TODO: simple expr...

                // [var / param] = ...;
                if (ast.isElementReferenceExpr(e.left) && e.left.element.ref) {
                    const r = e.left.element.ref;
                    asserts = asserts.filter(a => !a.usedVars.has(r));
                }

                return;
            }

            if (ast.isVariableDeclaration(e)) {
                inner(e.initial);

                asserts.push({
                    usedVars: new Set(), // technically doesn't 'use' the variables
                    assert: this.createDeclares(variables, e).join('\n'),
                });
                return;
            }

            if (ast.isIfStmt(e)) {
                // if (ast.isPromiseCheckExpr(e.condition) && e.condition.var.element.ref) {
                // asserts.set(e.condition.var.element.ref, `${asserts.get(e.condition.var.element.ref) ?? ''}`);
                // }

                return;
            }
        };

        inner(fn.stmts);

        // const solver = new this.ctx.Solver();
        // void solver;

        return Array.from(asserts.values()).map(a => a.assert).join('\n');
    }

    public exprToSmtLib(
        variables: Map<ast.ReferableDecl, string>,
        expr: ast.Expression,
        promiseSubject?: string,
    ): string | null {
        if (ast.isPrefixUnaryExpr(expr)) {
            const innerT = this.services.TypeService.getExpressionType(expr);
            const inner = this.exprToSmtLib(variables, expr.expr);

            if (!inner)
                return null;

            switch (expr.op) {
                case '~': return `(bvnot ${inner})`;
                case '!': return `(not ${inner})`;

                case '+': return inner;

                case '-':
                    if (this.services.TypeService.isPrimitiveType(innerT, 'f32', 'f64')) {
                        return `(fp.neg ${getFloatRoundingMode()} ${inner})`;
                    } else if (this.services.TypeService.isPrimitiveType(innerT, ...builtinIntegerTypeNames)) {
                        return `(bvneg ${inner})`;
                    } else
                        return null;

                default:
                    const exhaust: never = expr.op;
                    return exhaust;
            }
        }

        if (ast.isBinaryExpr(expr)) {
            const l = this.exprToSmtLib(variables, expr.left);
            const r = this.exprToSmtLib(variables, expr.right);

            const t = this.services.TypeService.getExpressionType(expr);

            if (l || !r)
                return null;

            switch (expr.operator) {
                case '+':
                    if (this.services.TypeService.isPrimitiveType(t, 'f32', 'f64')) {
                        return `(fp.add ${getFloatRoundingMode()} ${l} ${r})`;
                    } else if (this.services.TypeService.isPrimitiveType(t, ...builtinIntegerTypeNames)) {
                        return `(bvadd ${l} ${r})`;
                    } else
                        return null;

                case '-':
                    if (this.services.TypeService.isPrimitiveType(t, 'f32', 'f64')) {
                        return `(fp.sub ${getFloatRoundingMode()} ${l} ${r})`;
                    } else if (this.services.TypeService.isPrimitiveType(t, ...builtinIntegerTypeNames)) {
                        return `(bvsub ${l} ${r})`;
                    } else if (this.services.TypeService.isPrimitiveType(t, ...builtinIntegerTypeNames)) {
                        return `(bvsub ${l} ${r})`;
                    } else
                        return null;

                case '*':
                    if (this.services.TypeService.isPrimitiveType(t, 'f32', 'f64')) {
                        return `(fp.mul ${getFloatRoundingMode()} ${l} ${r})`;
                    } else if (this.services.TypeService.isPrimitiveType(t, ...builtinIntegerTypeNames)) {
                        return `(bvsub ${l} ${r})`;
                    } else
                        return null;

                case '/':
                    if (this.services.TypeService.isPrimitiveType(t, 'f32', 'f64')) {
                        return `(fp.div ${getFloatRoundingMode()} ${l} ${r})`;
                    } else if (this.services.TypeService.isPrimitiveType(t, ...builtinIntegerTypeNames)) {
                        return `(bvsub ${l} ${r})`;
                    } else
                        return null;

                case '!=': return `(not (= ${l} ${r}))`;
                case '==': return `(= ${l} ${r})`;

                case '&&': return `(and ${l} ${r})`;
                case '||': return `(or ${l} ${r})`;

                // TODO: int (signed / unsigned) / float / char
                case '<': return `(< ${l} ${r})`;
                case '>': return `(> ${l} ${r})`;
                case '<=': return `(<= ${l} ${r})`;
                case '>=': return `(>= ${l} ${r})`;

                case '^': return `(^ ${l} ${r})`;
                case '%': return `(% ${l} ${r})`;

                case '|': return `(bvor ${l} ${r})`;
                case '&': return `(bvnot ${l} ${r})`;

                // signed / unsigned
                case '<<': return `(bvshift ${l} ${r})`;
                case '>>': return `(bvshift ${l} ${r})`;

                default:
                    const exhaust: never = expr.operator;
                    return exhaust;
            }
        }

        if (ast.isPromiseSubjectReference(expr) && promiseSubject) {
            return promiseSubject;
        }

        if (ast.isElementReferenceExpr(expr) && expr.element.ref) {
            return variables.get(expr.element.ref) ?? null;
        }

        return null;
    }
}

// TODO: z3 as job with timeout
