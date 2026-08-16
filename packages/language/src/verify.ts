import { getFloatRoundingMode, getIntTypeBits, getSizeTypeBits, parseCharLit, zero } from "./utils.js";
import { builtinIntegerTypeNames, builtinNumericTypeNames } from "./builtins.js";
import { ArrayType, isArrayTy, isErrorTy, isFunctionTy, PrimitiveType } from "./types.js";
import { PromiseLangServices } from "./promise-lang-module.js";
import { AstNode, AstUtils } from "langium";
import { toString } from "langium/generate";
import { dumpCfg } from "./controlflow.js";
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

                // TODO: array_size for fixed size arrays too?
                const p = this.services.parser.LangiumParser.parse<ast.PromiseAttachment>(
                    `{ $ < ${(t.size ? `${t.size}usize` : `array_size(${e.$container.left.$cstNode?.text})`)} }`,
                    { rule: 'AnonymPromiseAttachment' },
                ).value;

                return [{
                    point: { t: 'index', node: e.idx, },
                    promises: [p],
                }];
            }

            if (ast.isBinaryExpr(e)) {
                // TODO: overflow?
                const rt = this.services.TypeService.getExpressionType(e.right);

                if (this.services.TypeService.isPrimitiveType(rt, ...builtinNumericTypeNames) && ['%', '/'].includes(e.operator)) {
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

            if (ast.isReturnStmt(e) && e.expr && (fn.returnTy?.promises.length ?? 0) !== 0) {
                return [{
                    point: { t: 'return', node: e.expr, },
                    promises: fn.returnTy?.promises ?? [],
                }];
            }

            if (ast.isVariableDeclaration(e)) {
                // there were no actual promises declared, they're inherited from the RHS
                if (!e.ty)
                    return [];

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

            if (ast.isStructLiteralMember(e) && e.member.ref) {
                const t = this.services.TypeService.getReferableDeclType(e.member.ref);

                if (!isErrorTy(t) && t.promises) {
                    return [{
                        point: { t: 'assign', node: e.value, },
                        promises: t.promises,
                    }];
                }
            }

            if (ast.isExpression(e) && ast.isArrayLiteral(e.$container)) {
                const t = (this.services.TypeService.getExpressionType(e.$container) as ArrayType).elem;

                if (!isErrorTy(t) && t.promises) {
                    return [{
                        point: { t: 'assign', node: e, },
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

    public buildVerifiable(fn: ast.FunctionDefinition, upTo: VerificationPoint): Verifiable {
        const ctrlFlowGrph = this.services.ControlFlowService.build(fn, upTo);
        const s = dumpCfg(ctrlFlowGrph);
        return toString(s);
    }

    public unaryExprToSmtLib(
        variables: Map<ast.ReferableDecl, string>,
        expr: ast.PrefixUnaryExpr,
        promiseSubject?: string,
    ): string | null {
        const innerT = this.services.TypeService.getExpressionType(expr);
        const inner = this.exprToSmtLib(variables, expr.expr, promiseSubject);

        if (!inner)
            return null;

        switch (expr.operator) {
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
                const exhaust: never = expr.operator;
                return exhaust;
        }
    }

    public binaryExprToSmtLib(
        variables: Map<ast.ReferableDecl, string>,
        expr: ast.BinaryExpr,
        promiseSubject: string | undefined,
    ): string | null {
        const l = this.exprToSmtLib(variables, expr.left, promiseSubject);
        const r = this.exprToSmtLib(variables, expr.right, promiseSubject);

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

    public literalExprToSmtLib(expr: ast.Literal): string | null {
        if (ast.isIntLiteral(expr)) {
            const num = this.services.ConstEvaluator.evaluateLiteral(expr).val;
            const t = this.services.TypeService.getExpressionType(expr);

            return `(_ bv${getIntTypeBits(t.ref.name)} ${num})`;
        }

        if (ast.isBooleanLiteral(expr)) {
            return expr.val ? 'true' : 'false';
        }

        if (ast.isCharLiteral(expr)) {
            return `(_ Char ${parseCharLit(expr).binary[0]})`;
        }

        /* if (ast.isFloatLiteral(expr)) {
            const t = this.services.TypeService.getExpressionType(expr);
            const num = parseFloatLit(expr);
    
            return `${(num.)}${(t as PrimitiveType<BuiltinNumericTypeNames>).ref.name}`;
        } */

        return null;
    }

    public arraySizeExprToSmtLib(expr: ast.ArraySizeExpression): string | null {
        const num = this.services.ConstEvaluator.evaluateArraySizeExpression(expr)?.val;
        if (!num)
            return null;

        return `(_ bv${getSizeTypeBits()} ${num})`;
    }

    public exprToSmtLib(
        variables: Map<ast.ReferableDecl, string>,
        expr: ast.Expression,
        promiseSubject: string | undefined,
    ): string | null {

        if (ast.isPrefixUnaryExpr(expr)) {
            return this.unaryExprToSmtLib(variables, expr, promiseSubject);
        }

        if (ast.isBinaryExpr(expr)) {
            return this.binaryExprToSmtLib(variables, expr, promiseSubject);
        }

        if (ast.isArraySizeExpression(expr)) {
            return this.arraySizeExprToSmtLib(expr);
        }

        if (ast.isLiteral(expr)) {
            return this.literalExprToSmtLib(expr);
        }

        if (ast.isPromiseSubjectReference(expr)) {
            return promiseSubject ?? null;
        }

        if (ast.isElementReferenceExpr(expr)) {
            if (!expr.element.ref)
                return null;

            return variables.get(expr.element.ref) ?? null;
        }

        return null;
    }
}

// TODO: z3 as job with timeout

const declarePrimitiveVarDecl = (name: string, t: PrimitiveType): string => {

    let v: string;
    switch (t.ref.name) {
        case 'unit': return ''; // TODO: unit?

        case 'bool': v = 'Bool'; break;
        case 'char': v = 'Unicode'; break;

        case 'f32': v = 'Float32'; break;
        case 'f64': v = 'Float64'; break;

        case 'u8':
        case 'i8': v = '(_ BitVec 8)'; break;

        case 'u16':
        case 'i16': v = '(_ BitVec 16)'; break;

        case 'u32':
        case 'i32': v = '(_ BitVec 32)'; break;

        case 'u64':
        case 'i64': v = '(_ BitVec 64)'; break;

        case 'u128':
        case 'i128': v = '(_ BitVec 128)'; break;

        case 'usize': v = `(_ BitVec ${getSizeTypeBits()})`; break;
        case 'isize': v = `(_ BitVec ${getSizeTypeBits()})`; break;

        default:
            const exhaust: never = t.ref.name;
            return exhaust;
    }

    v = `(declare-const ${name} ${v})`;

    return v;
}
