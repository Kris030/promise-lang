import { BuiltinFloatTypeNames, builtinIntegerTypeNames, builtinSignedIntegerTypeNames, builtinSizeTypeNames, builtinUnsignedIntegerTypeNames } from './builtins.js';
import { addSat, multSat, parseCharLit, parseFloatLit, parseIntLit, ParseIntT, parseStrLit, StripStringPrefixT, subSat } from './utils.js';
import { PromiseLangServices } from './promise-lang-module.js';
import { isArrayTy, isStructTy } from './types.js';
import * as ast from './generated/ast.js';
import { WorkspaceCache } from 'langium';

export type ConstValue =
    ConstBooleanValue |
    ConstIntegerValue |
    ConstStructValue |
    ConstFloatValue |
    ConstArrayValue |
    ConstCharValue;

export type ConstStructValue = {
    _vty: 'struct';
    ref: ast.StructDeclaration;
    members: { [K: string]: ConstValue; };
};
export type ConstArrayValue = {
    _vty: 'array';
    size: number;
    members: ConstValue[];
};
export type ConstCharValue = {
    _vty: 'char';
    buf: Uint32Array<ArrayBuffer>;
};
export type ConstBooleanValue = {
    _vty: 'boolean';
    val: boolean;
};
export type ConstFloatValue = {
    _vty: 'float';

    type: BuiltinFloatTypeNames;

    neg: boolean;
    whole: number;
    frac: number;
};
export type ConstIntegerValue = {
    _vty: 'integer';
    val: bigint;
};

export const isConstStructValue = (v: ConstValue | undefined | null): v is ConstStructValue => v?._vty === 'struct';
export const isConstArrayValue = (v: ConstValue | undefined | null): v is ConstArrayValue => v?._vty === 'array';
export const isConstCharValue = (v: ConstValue | undefined | null): v is ConstCharValue => v?._vty === 'char';
export const isConstBooleanValue = (v: ConstValue | undefined | null): v is ConstBooleanValue => v?._vty === 'boolean';
export const isConstFloatValue = (v: ConstValue | undefined | null): v is ConstFloatValue => v?._vty === 'float';
export const isConstIntegerValue = (v: ConstValue | undefined | null): v is ConstIntegerValue => v?._vty === 'integer';

const structC = (ref: ast.StructDeclaration, members: ConstStructValue['members']): ConstStructValue => ({
    _vty: 'struct', ref, members,
});

const arrayC = (size: number, members: ConstValue[]): ConstArrayValue => ({
    _vty: 'array', members, size,
});

const charC = (buf: ConstCharValue['buf']): ConstCharValue => ({
    _vty: 'char', buf,
});

const booleanC = (val: boolean): ConstBooleanValue => ({
    _vty: 'boolean', val,
});

const integerC = (val: bigint): ConstIntegerValue => ({
    _vty: 'integer', val,
});

const floatC = (type: BuiltinFloatTypeNames, whole: number, frac: number, neg: boolean): ConstFloatValue => ({
    _vty: 'float', type, whole, frac, neg,
});

function checkNeq(l: ConstValue, r: ConstValue): boolean {
    switch (l._vty) {
        case 'boolean': return l.val !== (r as ConstBooleanValue).val;
        case 'integer': return l.val !== (r as ConstIntegerValue).val;
        case 'float':
            const rf = r as ConstFloatValue;
            return l.type !== rf.type || l.whole !== rf.whole || l.frac !== rf.frac;

        case 'char':
            const rc = r as ConstCharValue;
            return l.buf.byteLength !== rc.buf.byteLength || rc.buf.some((b, i) => b !== rc.buf[i]);

        case 'struct':
            const rs = r as ConstStructValue;
            return Object.entries(l.members).some(([m, v]) => rs.members[m] !== v);

        case 'array':
            const ra = r as ConstArrayValue;
            return l.members.some((v, i) => v !== ra.members[i]);

        default:
            const exhaust: never = l;
            return exhaust;
    }
}

export interface ConstEvaluator {
    // ConstStructValue
    // ConstArrayValue
    // ConstCharValue

    evaluateLiteral(l: ast.BooleanLiteral): ConstBooleanValue;
    evaluateLiteral(l: ast.IntLiteral): ConstIntegerValue;
    evaluateLiteral(l: ast.FloatLiteral): ConstFloatValue;
    evaluateLiteral(l: ast.StructLiteral): ConstStructValue;
    evaluateLiteral(l: ast.ArrayLiteral): ConstArrayValue;
    evaluateLiteral(l: ast.CharLiteral): ConstCharValue;
    evaluateLiteral(l: ast.Literal): ConstValue | null;

    evaluateArraySizeExpression(e: ast.ArraySizeExpression): ConstIntegerValue | null;

    evaluateConstExpr(e: ast.Expression): ConstValue | null;
}

export class UncachedConstEvaluator implements ConstEvaluator {

    private readonly services: PromiseLangServices;

    constructor(services: PromiseLangServices) {
        this.services = services;
    }

    evaluateLiteral(l: ast.BooleanLiteral): ConstBooleanValue;
    evaluateLiteral(l: ast.IntLiteral): ConstIntegerValue;
    evaluateLiteral(l: ast.FloatLiteral): ConstFloatValue;
    evaluateLiteral(l: ast.StructLiteral): ConstStructValue;
    evaluateLiteral(l: ast.ArrayLiteral): ConstArrayValue;
    evaluateLiteral(l: ast.CharLiteral): ConstCharValue;
    evaluateLiteral(l: ast.Literal): ConstValue | null;
    evaluateLiteral(e: ast.Literal): ConstValue | null {
        if (ast.isBooleanLiteral(e)) {
            return booleanC(e.val);
        } else if (ast.isStringLiteral(e)) {
            const sl = parseStrLit(e);

            const arr = new Array<ConstCharValue>(sl.binary.length);
            for (let i = 0; i < arr.length; i++)
                arr[i] = charC(sl.binary.subarray(i, i + 1));

            return arrayC(sl.binary.length, arr);
        } else if (ast.isStructLiteral(e)) {
            if (!e.ty.ref)
                return null;

            return structC(
                e.ty.ref,
                Object.fromEntries(
                    e.members.map(m => [m.member.ref?.name, this.evaluateConstExpr(m.value)])
                )
            );
        } else if (ast.isFloatLiteral(e)) {
            const f = parseFloatLit(e);
            return floatC(f.type, f.whole, f.frac, f.neg);
        } else if (ast.isArrayLiteral(e)) {
            const a = e.elements.map(el => this.evaluateConstExpr(el));
            if (a.includes(null))
                return null;

            if (e.repeat) {
                const c = this.evaluateConstExpr(e.repeat.repeatCount);
                if (!isConstIntegerValue(c))
                    return null;

                const rep = e.repeat.toFill ? a.length - Number(c.val) : Number(c.val) - 1;

                a.length += rep;
                a.fill(a[a.length - rep - 1]!, a.length - rep, a.length);
            }

            return arrayC(e.elements.length, a as ConstValue[]);
        } else if (ast.isCharLiteral(e)) {
            return charC(parseCharLit(e).binary);
        } else if (ast.isIntLiteral(e)) {
            return integerC(parseIntLit(e).num);
        }

        return null;
    }

    public evaluateArraySizeExpression(e: ast.ArraySizeExpression): ConstIntegerValue | null {
        const t = ast.isTySpec(e.subject) ?
            this.services.TypeService.getTySpecType(e.subject) :
            this.services.TypeService.getExpressionType(e.subject);

        if (e.memberRef) {
            if (!(isStructTy(t) && e.memberRef.ref))
                return null;

            const memTy = this.services.TypeService.getTySpecType(e.memberRef.ref.ty);
            if (isArrayTy(memTy) && memTy.size !== undefined)
                return { _vty: 'integer', val: BigInt(memTy.size), };
            else
                return null;
        } else {
            if (isArrayTy(t) && t.size !== undefined)
                return { _vty: 'integer', val: BigInt(t.size), };
            else
                return null;
        }
    }

    public evaluateConstExpr(e: ast.Expression): ConstValue | null {
        if (ast.isLiteral(e)) {
            return this.evaluateLiteral(e);
        } else if (ast.isArraySizeExpression(e)) {
            return this.evaluateArraySizeExpression(e);
        } else if (ast.isPromiseCheckExpr(e)) {
            // TODO: eval promise check at compile time
            return null;
        } else if (ast.isPrefixUnaryExpr(e)) {
            const exp = this.evaluateConstExpr(e.expr);

            switch (e.operator) {

                case '!': return isConstBooleanValue(exp) ? booleanC(!exp.val) : null;
                case '-': return isConstIntegerValue(exp) ? integerC(-exp.val) : null;
                case '+': return isConstIntegerValue(exp) ? integerC(exp.val) : null;
                case '~': return isConstIntegerValue(exp) ? integerC(~exp.val) : null;

                default:
                    const exhaust: never = e.operator;
                    return exhaust;
            }
        } else if (ast.isCastExpression(e)) {
            const exp = this.evaluateConstExpr(e.expr);

            if (!exp)
                return null;

            const toT = this.services.TypeService.getTySpecType(e.to);

            if (isConstIntegerValue(exp)) {
                if (this.services.TypeService.isPrimitiveType(toT, ...builtinUnsignedIntegerTypeNames, ...builtinSignedIntegerTypeNames)) {
                    type Bits = ParseIntT<StripStringPrefixT<'u' | 'i', typeof toT.ref.name>>;

                    const bits = Number(toT.ref.name.substring(1)) as Bits;
                    if (bits < 32) {
                        return integerC(exp.val & ((1n << BigInt(bits)) - 1n));
                    } else
                        throw new Error('TODO: 31+ bits');
                }

                if (this.services.TypeService.isPrimitiveType(toT, ...builtinSizeTypeNames)) {
                    throw new Error('TODO: 31+ bits');
                    // const bits = getSizeTypeBits();
                    // return integerC(exp.val & ((1 << bits) - 1));
                }

                if (this.services.TypeService.isPrimitiveType(toT, 'char')) {

                    const buf = new Uint32Array<ArrayBuffer>(new ArrayBuffer(4));
                    buf.set([Number(exp.val & 0xffffffffn)]);

                    return charC(buf);
                }

                return null;
            } else if (isConstBooleanValue(exp)) {
                if (this.services.TypeService.isPrimitiveType(toT, ...builtinIntegerTypeNames)) {
                    return integerC(exp.val ? 1n : 0n);
                }

                return null;
            } else if (isConstCharValue(exp)) {

                return null;
            } else
                return null;

        } else if (ast.isPostfixExpr(e)) {
            const exp = this.evaluateConstExpr(e.left);
            if (!exp)
                return null;

            if (ast.isMemberAccessSuffix(e.suffix)) {
                return isConstStructValue(exp) && e.suffix.member.ref?.name ?
                    exp.members[e.suffix.member.ref.name] ?? null : null;
            }

            if (ast.isCallExprSuffix(e.suffix)) {
                throw Error('can\'t call functions in constant expressions');
            }

            if (ast.isIndexExprSuffix(e.suffix)) {
                if (!isConstArrayValue(exp))
                    throw new Error('only arrays can be indexed');

                const idx = this.evaluateConstExpr(e.suffix.idx);

                if (!isConstIntegerValue(idx))
                    throw new Error('arrays can only be indexed with integers');

                if (idx.val < 0 || idx.val >= exp.size)
                    throw new Error('index out of range');

                return exp.members[Number(idx.val)] ?? null;
            }

            const exhaust: never = e.suffix;
            return exhaust;
        } else if (ast.isBinaryExpr(e)) {
            const l = this.evaluateConstExpr(e.left);
            const r = this.evaluateConstExpr(e.right);

            const lt = this.services.TypeService.getExpressionType(e.left);

            if (!l || !r || l._vty !== r._vty || !this.services.TypeService.isPrimitiveType(lt))
                return null;

            switch (e.operator) {
                case '==': return booleanC(!checkNeq(l, r));
                case '!=': return booleanC(checkNeq(l, r));


                case 'w*':
                case '*': return isConstIntegerValue(l) ? integerC(l.val * (r as ConstIntegerValue).val) : null;
                case 's*':
                    if (!this.services.TypeService.isPrimitiveType(lt, ...builtinIntegerTypeNames))
                        return null;
                    return isConstIntegerValue(l) ? integerC(multSat(lt.ref.name, l.val, (r as ConstIntegerValue).val)) : null;

                case 'w+':
                case '+': return isConstIntegerValue(l) ? integerC(l.val + (r as ConstIntegerValue).val) : null;
                case 's+':
                    if (!this.services.TypeService.isPrimitiveType(lt, ...builtinIntegerTypeNames))
                        return null;
                    return isConstIntegerValue(l) ? integerC(addSat(lt.ref.name, l.val, (r as ConstIntegerValue).val)) : null;

                case 'w-':
                case '-': return isConstIntegerValue(l) ? integerC(l.val - (r as ConstIntegerValue).val) : null;
                case 's-':
                    if (!this.services.TypeService.isPrimitiveType(lt, ...builtinIntegerTypeNames))
                        return null;
                    return isConstIntegerValue(l) ? integerC(subSat(lt.ref.name, l.val, (r as ConstIntegerValue).val)) : null;

                case '%': return isConstIntegerValue(l) ? integerC(l.val % (r as ConstIntegerValue).val) : null;
                case '/': return isConstIntegerValue(l) ? integerC(l.val / (r as ConstIntegerValue).val) : null;
                case '&': return isConstIntegerValue(l) ? integerC(l.val & (r as ConstIntegerValue).val) : null;
                case '|': return isConstIntegerValue(l) ? integerC(l.val | (r as ConstIntegerValue).val) : null;
                case '<<': return isConstIntegerValue(l) ? integerC(l.val << (r as ConstIntegerValue).val) : null;
                case '>>': return isConstIntegerValue(l) ? integerC(l.val >> (r as ConstIntegerValue).val) : null;

                case '^':
                    if (isConstIntegerValue(l))
                        return integerC(l.val ^ (r as ConstIntegerValue).val);
                    else if (isConstBooleanValue(l))
                        return booleanC(l.val !== (r as ConstBooleanValue).val);
                    else
                        return null;


                case '&&': return isConstBooleanValue(l) ? booleanC(l.val && (r as ConstBooleanValue).val) : null;
                case '||': return isConstBooleanValue(l) ? booleanC(l.val || (r as ConstBooleanValue).val) : null;

                case '<': return isConstIntegerValue(l) ? booleanC(l.val < (r as ConstIntegerValue).val) : null;
                case '<=': return isConstIntegerValue(l) ? booleanC(l.val <= (r as ConstIntegerValue).val) : null;
                case '>': return isConstIntegerValue(l) ? booleanC(l.val > (r as ConstIntegerValue).val) : null;
                case '>=': return isConstIntegerValue(l) ? booleanC(l.val >= (r as ConstIntegerValue).val) : null;

                default:
                    const exhaust: never = e.operator;
                    return exhaust;
            }

        } else
            return null;
    }
}

export class CachedConstEvaluator implements ConstEvaluator {
    private readonly uncached: UncachedConstEvaluator;

    private readonly exprCache: WorkspaceCache<ast.Expression, ConstValue | null>;

    constructor(services: PromiseLangServices) {
        this.exprCache = new WorkspaceCache(services.shared);
        this.uncached = new UncachedConstEvaluator(services);
    }

    evaluateLiteral(l: ast.BooleanLiteral): ConstBooleanValue;
    evaluateLiteral(l: ast.IntLiteral): ConstIntegerValue;
    evaluateLiteral(l: ast.FloatLiteral): ConstFloatValue;
    evaluateLiteral(l: ast.StructLiteral): ConstStructValue;
    evaluateLiteral(l: ast.ArrayLiteral): ConstArrayValue;
    evaluateLiteral(l: ast.CharLiteral): ConstCharValue;
    evaluateLiteral(l: ast.Literal) {
        return this.exprCache.get(l, () => this.uncached.evaluateLiteral(l)) as ConstValue | null;
    }

    evaluateArraySizeExpression(e: ast.ArraySizeExpression) {
        return this.exprCache.get(e, () => this.uncached.evaluateArraySizeExpression(e)) as ConstIntegerValue | null;
    }

    evaluateConstExpr(e: ast.Expression) {
        return this.exprCache.get(e, () => this.uncached.evaluateConstExpr(e)) as ConstValue | null;
    }
}
