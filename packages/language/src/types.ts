import { BuiltinFloatTypeNames, BuiltinIntegerTypeNames, BuiltinNumericTypeNames, BuiltinSignedIntegerTypeNames, BuiltinSizeTypeNames, builtinTypeNames, BuiltinTypeNames, BuiltinUnsignedIntegerTypeNames } from "./builtins.js";
import { PromiseLangServices } from "./promise-lang-module.js";
import * as ast from './generated/ast.js';
import { AstUtils, WorkspaceCache } from "langium";
import { parseFloatLit, parseIntLit, parseStrLit } from "./utils.js";
import { isConstIntegerValue } from "./eval.js";
import { builtinsURI } from "./workspacemanager.js";

export type TypePromiseAttachment = { promises?: ast.PromiseAttachment[]; };

export type FunctionType = { _ty: 'fn'; params: Type[]; ret: Type; effectful: boolean; } & TypePromiseAttachment;
export type StructType = { _ty: 'struct'; ref: ast.StructDeclaration; } & TypePromiseAttachment;
export type ArrayType = { _ty: 'array'; elem: Type; size?: number; } & TypePromiseAttachment;
export type ErrorType = { _ty: 'error'; };

export type Type = ErrorType | StructType | ArrayType | FunctionType;

export const isFunctionTy = (ty: Type): ty is FunctionType => ty._ty === 'fn';
export const isStructTy = (ty: Type): ty is StructType => ty._ty === 'struct';
export const isArrayTy = (ty: Type): ty is ArrayType => ty._ty === 'array';
export const isErrorTy = (ty: Type): ty is ErrorType => ty._ty === 'error';

export type PrimitiveType<N extends BuiltinTypeNames = BuiltinTypeNames> =
    StructType & { ref: { name: N; members: []; } };

export type CreateArrayFnTy = FunctionType & { params: [PrimitiveType<'usize'>]; };

export interface TypeService {
    isPrimitiveType(t: Type): t is PrimitiveType;
    isPrimitiveType<P extends BuiltinTypeNames[]>(t: Type, ...primitives: P):
        t is PrimitiveType<P[number]>;

    getExpressionType(expr: ast.IntLiteral): PrimitiveType<BuiltinIntegerTypeNames>;
    getExpressionType(expr: ast.FloatLiteral): PrimitiveType<BuiltinFloatTypeNames>;
    getExpressionType(expr: ast.Expression): Type;

    getCreateArrayExprType(expr: ast.CreateArrayExpr): Type;

    getTySpecType(ty: ast.TySpec): Type;

    getReferableDeclType(v: ast.ReferableDecl): Type;
    getCallableType(fn: ast.Callable): FunctionType;

    canCast(from: Type, to: Type): boolean;

    isValidCreateArrayFnTy(t: Type): t is CreateArrayFnTy;

    get builtins(): {
        readonly all: {
            readonly [K in BuiltinTypeNames]: PrimitiveType<K>;
        };

        readonly uN: PrimitiveType<BuiltinUnsignedIntegerTypeNames>[];
        readonly iN: PrimitiveType<BuiltinSignedIntegerTypeNames>[];

        readonly sizes: PrimitiveType<BuiltinSizeTypeNames>[];

        readonly floats: PrimitiveType<BuiltinFloatTypeNames>[];

        readonly integers: PrimitiveType<BuiltinIntegerTypeNames>[];
        readonly numerics: PrimitiveType<BuiltinNumericTypeNames>[];

        readonly castMatrix: {
            unit: [];
            bool: PrimitiveType<BuiltinNumericTypeNames>[];
            char: PrimitiveType<BuiltinNumericTypeNames>[];
            u8: PrimitiveType<BuiltinNumericTypeNames>[];
            u16: PrimitiveType<BuiltinNumericTypeNames>[];
            u32: PrimitiveType<BuiltinNumericTypeNames>[];
            u64: PrimitiveType<BuiltinNumericTypeNames>[];
            u128: PrimitiveType<BuiltinNumericTypeNames>[];
            i8: PrimitiveType<BuiltinNumericTypeNames>[];
            i16: PrimitiveType<BuiltinNumericTypeNames>[];
            i32: PrimitiveType<BuiltinNumericTypeNames>[];
            i64: PrimitiveType<BuiltinNumericTypeNames>[];
            i128: PrimitiveType<BuiltinNumericTypeNames>[];
            usize: PrimitiveType<BuiltinNumericTypeNames>[];
            isize: PrimitiveType<BuiltinNumericTypeNames>[];
            f32: (PrimitiveType<BuiltinIntegerTypeNames> | PrimitiveType<BuiltinFloatTypeNames>)[];
            f64: (PrimitiveType<BuiltinIntegerTypeNames> | PrimitiveType<BuiltinFloatTypeNames>)[];
        };
    };
}

class UncachedTypeService implements TypeService {

    private _builtins?: typeof this.builtins | undefined;

    public get builtins(): TypeService['builtins'] {
        return this._builtins ??= this.createBuiltins();
    }

    private createBuiltins(): typeof this.builtins {
        const builtinsDoc = this.services.shared.workspace.LangiumDocuments.getDocument(builtinsURI);

        const module = AstUtils.getContainerOfType(builtinsDoc?.parseResult.value, ast.isModule);
        if (!module)
            throw new Error('No builtins module');

        const all = Object.fromEntries(
            module.declarations
                .filter(s => ast.isStructDeclaration(s) && builtinTypeNames.includes(s.name as BuiltinTypeNames))
                .map(s => [s.name, { _ty: 'struct', ref: s } as Type])
        ) as typeof this.builtins.all;

        const uN = [all.u8, all.u16, all.u32, all.u64, all.u128];
        const iN = [all.i8, all.i16, all.i32, all.i64, all.i128];
        const sizes = [all.usize, all.isize];
        const integers = [...uN, ...iN, ...sizes];

        const floats = [all.f32, all.f64];
        const numerics = [...integers, ...floats];

        return {
            all,

            uN,
            iN,

            floats,
            sizes,

            integers,

            numerics,

            // key: from, value: to
            castMatrix: {
                unit: [],
                bool: [],
                char: integers,
                u8: numerics,
                u16: numerics,
                u32: numerics,
                u64: numerics,
                u128: numerics,
                i8: numerics,
                i16: numerics,
                i32: numerics,
                i64: numerics,
                i128: numerics,
                usize: numerics,
                isize: numerics,
                f32: [...integers, ...floats],
                f64: [...integers, ...floats],
            },
        };
    }

    private readonly services: PromiseLangServices;

    constructor(services: PromiseLangServices) {
        this.services = services;
    }

    public getExpressionType(expr: ast.FloatLiteral): PrimitiveType<BuiltinFloatTypeNames>;
    public getExpressionType(expr: ast.IntLiteral): PrimitiveType<BuiltinIntegerTypeNames>;
    public getExpressionType(expr: ast.Expression, expected?: StructType | ArrayType | FunctionType): Type;

    public getExpressionType(expr: ast.Expression): Type {
        let t;

        /**/ if (ast.isPromiseSubjectReference(expr)) t = this.getPromiseSubjectReferenceType(expr);
        else if (ast.isElementReferenceExpr(expr)) t = this.getElementReferenceExprType(expr);
        else if (ast.isArraySizeExpr(expr)) t = this.builtins.all.usize;
        else if (ast.isPromiseCheckExpr(expr)) t = this.getPromiseCheckExprType(expr);
        else if (ast.isPrefixUnaryExpr(expr)) t = this.getPrefixUnaryExprType(expr);
        else if (ast.isCreateArrayExpr(expr)) t = this.getCreateArrayExprType(expr);
        else if (ast.isCastExpr(expr)) t = this.getCastExprType(expr);
        else if (ast.isPostfixExpr(expr)) t = this.getPostfixExprType(expr);
        else if (ast.isBinaryExpr(expr)) t = this.getBinaryExprType(expr);
        else if (ast.isLiteral(expr)) t = this.getLiteralType(expr);
        else return { _ty: 'error' };

        if (isErrorTy(t))
            return t;

        let expected: Type | undefined = undefined;

        const vdec = AstUtils.getContainerOfType(expr, ast.isVariableDeclaration);
        if (vdec?.ty && expr === vdec.initial) {
            expected = this.getTySpecType(vdec?.ty);
        } else {
            const ass = AstUtils.getContainerOfType(expr, ast.isAssignmentStmt);
            if (ass?.left && expr === ass.val)
                expected = this.getExpressionType(ass.left);
        }

        // FIXME: hacky way to propagate array element promises down
        if (expected && typesCompatible(t, expected)) {
            const prop = (t: Type, tExp: Type): Type => {
                if (isArrayTy(t)) {
                    return {
                        _ty: 'array',
                        size: t.size,
                        elem: prop(t.elem as typeof expected, (expected as typeof t).elem),
                        promises: (tExp as typeof t).promises,
                    };
                } else if (isFunctionTy(t)) {
                    return {
                        _ty: 'fn',
                        effectful: t.effectful,
                        params: t.params.map((p, idx) => prop(p, (tExp as typeof t).params[idx])),
                        ret: prop(t.ret, (tExp as typeof t).ret),
                    };
                } else {
                    return tExp;
                }
            };

            t = prop(t, expected);
        }

        return t;
    }

    getCreateArrayExprType(expr: ast.CreateArrayExpr): Type {
        const t = this.getExpressionType(expr.default);

        if (expr.withFn) {
            if (this.isValidCreateArrayFnTy(t)) {
                return { _ty: 'array', elem: t.ret };
            } else {
                return { _ty: 'error' };
            }
        }

        return { _ty: 'array', elem: t };
    }

    isPrimitiveType(t: Type): t is PrimitiveType;
    isPrimitiveType<P extends BuiltinTypeNames[]>(t: Type, ...primitives: P):
        t is PrimitiveType<P[number]>;

    isPrimitiveType(t: Type, ...primitives: BuiltinTypeNames[]): boolean {
        // primitive at all
        if (!(isStructTy(t) && Object.values(this.builtins.all).find(p => p.ref === t.ref)))
            return false;

        // no specific primitives provided
        if (primitives.length === 0)
            return true;

        return primitives.includes((t as PrimitiveType).ref.name);
    }

    public canCast(from: Type, to: Type): boolean {
        if (!(this.isPrimitiveType(from) && this.isPrimitiveType(to)))
            return false;

        if (typesCompatible(from, to))
            return true;

        return from.ref.name === 'unit' ? false : typeIn(to, this.builtins.castMatrix[from.ref.name] as Type[]);
    }

    private getCastExprType(cast: ast.CastExpr): Type {
        return this.canCast(this.getExpressionType(cast.expr), this.getTySpecType(cast.to)) ?
            this.getTySpecType(cast.to) :
            { _ty: 'error' };
    }

    private getBinaryExprType(e: ast.BinaryExpr): Type {
        const lhsty = this.getExpressionType(e.left);
        const rhsty = this.getExpressionType(e.right);

        switch (e.operator) {
            case '==':
            case '!=':
                if (typesCompatible(lhsty, rhsty))
                    return this.builtins.all.bool;
                else
                    return { _ty: 'error' };

            case '&&':
            case '||':
                if (typesCompatible(lhsty, this.builtins.all.bool) && typesCompatible(rhsty, this.builtins.all.bool))
                    return this.builtins.all.bool;
                else
                    return { _ty: 'error' };

            case '&':
            case '|':
                if (typeIn(lhsty, this.builtins.integers) && typesCompatible(lhsty, rhsty))
                    return lhsty;
                else
                    return { _ty: 'error' };

            case '<':
            case '>':
            case '<=':
            case '>=':
                if (typeIn(lhsty, this.builtins.numerics) && typesCompatible(lhsty, rhsty))
                    return this.builtins.all.bool;
                else
                    return { _ty: 'error' };

            case '<<':
            case '>>':
                if (typeIn(lhsty, this.builtins.integers) && typeIn(rhsty, this.builtins.integers))
                    return lhsty;
                else
                    return { _ty: 'error' };

            case 'w+':
            case 'w-':
            case 'w*':
            case 's+':
            case 's-':
            case 's*':
            case '+':
            case '-':
            case '*':
            case '%':
            case '/':
                if (typeIn(lhsty, this.builtins.numerics) && typesCompatible(lhsty, rhsty))
                    return lhsty;
                else
                    return { _ty: 'error' };

            // case '..':
            // case '..=': throw new Error('ranges not yet implemented');

            case '^':
                if (typesCompatible(lhsty, this.builtins.all.bool) && typesCompatible(rhsty, this.builtins.all.bool))
                    return this.builtins.all.bool;
                else if (typeIn(lhsty, this.builtins.integers) && typesCompatible(lhsty, rhsty))
                    return lhsty;
                else
                    return { _ty: 'error' };

            default:
                const _exhaust: never = e.operator;
                return _exhaust;
        }
    }

    private getElementReferenceExprType(ref: ast.ElementReferenceExpr): Type {
        const e = ref.element.ref;
        return e ? this.getReferableDeclType(e) : { _ty: 'error' };
    }

    private getPostfixExprType(e: ast.PostfixExpr): Type {
        const lt = this.getExpressionType(e.left);

        if (ast.isCallExprSuffix(e.suffix)) {
            return isFunctionTy(lt) ? lt.ret : { _ty: 'error' };
        } else if (ast.isIndexExprSuffix(e.suffix)) {
            return isArrayTy(lt) ? lt.elem : { _ty: 'error' };
        } else if (ast.isMemberAccessSuffix(e.suffix)) {
            const mem = e.suffix.member.ref;

            if (!mem || !isStructTy(lt))
                return { _ty: 'error' };

            // member not found
            if (!lt.ref.members.some(m => m === mem))
                return { _ty: 'error' };

            return this.getTySpecType(mem.ty);
        } else {
            const exhaust: never = e.suffix;
            return exhaust;
        }
    }

    private getPrefixUnaryExprType(e: ast.PrefixUnaryExpr): Type {
        const ety = this.getExpressionType(e.expr);

        switch (e.operator) {
            case '!':
                if (typesCompatible(ety, this.builtins.all.bool))
                    return this.builtins.all.bool;
                else
                    return { _ty: 'error' };

            case '~':
                if (typeIn(ety, this.builtins.integers))
                    return ety;
                else
                    return { _ty: 'error' };

            case '+':
            case '-':
                if (typeIn(ety, [...this.builtins.integers, ...this.builtins.floats]))
                    return ety;
                else
                    return { _ty: 'error' };

            default:
                const _exhaust: never = e.operator;
                return _exhaust;
        }
    }

    public getReferableDeclType(v: ast.ReferableDecl): Type {
        if (ast.isVariableDeclaration(v))
            return v.ty ? this.getTySpecType(v.ty) : this.getExpressionType(v.initial);

        if (ast.isParameterDeclaration(v) || ast.isStructMemberDeclaration(v))
            return this.getTySpecType(v.ty);

        return this.getCallableType(v);
    }

    private getPromiseCheckExprType(e: ast.PromiseCheckExpr): Type {
        if (!e.var.element.ref)
            return { _ty: 'error' };

        const t = this.getReferableDeclType(e.var.element.ref);

        for (const p of e.promises) {
            if (ast.isNamedPromiseAttachment(p.attachment)) {
                if (!(
                    p.attachment.promise.ref?.ty &&
                    typesCompatible(this.getTySpecType(p.attachment.promise.ref?.ty), t)
                )) {
                    return { _ty: 'error' };
                }
            } else if (!ast.isAnonymPromiseAttachment(p.attachment)) {
                const exhaust: never = p.attachment;
                return exhaust;
            }
        }

        return this.builtins.all.bool;
    }

    private getPromiseSubjectReferenceType(e: ast.PromiseSubjectReference): Type {
        const namedPromiseDeclaration = AstUtils.getContainerOfType(e, ast.isNamedPromiseDeclaration);
        if (namedPromiseDeclaration)
            return this.getTySpecType(namedPromiseDeclaration.ty);

        const attachedPromise = AstUtils.getContainerOfType(e, ast.isPromiseAttachment);
        if (!attachedPromise)
            return { _ty: 'error' };

        if (ast.isNamedPromiseAttachment(attachedPromise.attachment)) {
            if (!attachedPromise.attachment?.promise.ref)
                return { _ty: 'error' };

            if (ast.isPromiseCheckExpr(attachedPromise.$container))
                return this.getExpressionType(attachedPromise.$container);
            else
                return this.getTySpecType(attachedPromise.$container);
        }

        // if (!ast.isAnonymPromiseAttachment(attachedPromise.attachment)) {
        //     const exhaust: never = attachedPromise.attachment;
        //     void exhaust;
        // }

        if (ast.isPromiseCheckExpr(attachedPromise.$container))
            return this.getExpressionType(attachedPromise.$container.var);

        return this.getTySpecType(attachedPromise.$container);
    }

    private getLiteralType(e: ast.Literal): Type {
        if (ast.isArrayLiteral(e)) {
            if (e.elements.length === 0) {
                return { _ty: 'array', elem: this.builtins.all.unit, size: 0 };
            }

            const elemTy = this.getExpressionType(e.elements[0]!);
            if (e.elements.some(e => !typesCompatible(elemTy, this.getExpressionType(e))))
                return { _ty: 'error' };

            let size;
            if (e.repeat) {
                const c = this.services.ConstEvaluator.evaluateConstExpr(e.repeat.repeatCount);

                if (!isConstIntegerValue(c))
                    return { _ty: 'error' };

                size = e.repeat.toFill ? Number(c.val) : e.elements.length - 1 + Number(c.val);
            } else
                size = e.elements.length;

            return { _ty: 'array', elem: elemTy, size };
        } else if (ast.isStructLiteral(e)) {
            if (!e.ty.ref)
                return { _ty: 'error' };

            return { _ty: 'struct', ref: e.ty.ref };
        } else if (ast.isBooleanLiteral(e)) {
            return { _ty: 'struct', ref: (this.builtins.all.bool as StructType).ref };
        } else if (ast.isFloatLiteral(e)) {
            const l = parseFloatLit(e);
            return this.builtins.all[l.type];
        } else if (ast.isStringLiteral(e)) {
            return {
                _ty: 'array',
                elem: this.builtins.all.char,
                size: parseStrLit(e).binary.length
            };
        } else if (ast.isCharLiteral(e)) {
            return {
                _ty: 'struct',
                ref: (this.builtins.all.char as StructType).ref
            };
        } else if (ast.isIntLiteral(e)) {
            const l = parseIntLit(e);
            return this.builtins.all[l.intType];
        }

        return { _ty: 'error' };
    }

    public getTySpecType(spec: ast.TySpec): Type {
        const promises = spec.promises.length === 0 ? undefined : spec.promises;

        if (ast.isTySpecStructRef(spec.ty)) {
            if (!spec.ty.struct.ref)
                return { _ty: 'error' };

            return {
                _ty: 'struct',
                ref: spec.ty.struct.ref,
                promises,
            };
        } else if (ast.isArrayType(spec.ty)) {
            const elem = this.getTySpecType(spec.ty.elemTy);

            if (!spec.ty.size) {
                return {
                    _ty: 'array',
                    elem,
                    promises,
                };
            }

            const size = this.services.ConstEvaluator.evaluateConstExpr(spec.ty.size);
            if (!isConstIntegerValue(size))
                return { _ty: 'error' };

            return {
                _ty: 'array',
                size: Number(size.val),
                elem,
                promises,
            };
        } else if (spec.ty) {
            return {
                _ty: 'fn',
                params: spec.ty.args.map(a => this.getTySpecType(a)),
                ret: this.getTySpecType(spec.ty.ret),
                effectful: spec.ty.effectful,
                promises,
            };
        } else {
            const exhaust: never = spec.ty;
            return exhaust;
        }
    }

    public getCallableType(fn: ast.Callable): FunctionType {
        const isFunc = ast.isFunctionDefinition(fn);

        return {
            _ty: 'fn',
            params: fn.parameters.map(p => this.getTySpecType(p.ty)),
            ret: isFunc ? (fn.returnTy ? this.getTySpecType(fn.returnTy) : this.builtins.all.unit)
                : this.builtins.all.bool,
            effectful: isFunc && fn.effectful
        };
    }

    isValidCreateArrayFnTy(t: Type): t is CreateArrayFnTy {
        return isFunctionTy(t) && t.params.length > 1 && this.isPrimitiveType(t.params[0], 'usize');
    }
}

export class CachedTypeService extends UncachedTypeService {

    private readonly exprTypeCache: WorkspaceCache<ast.Expression, Type>;
    private readonly tySpecTypeCache: WorkspaceCache<ast.TySpec, Type>;

    constructor(services: PromiseLangServices) {
        super(services);

        this.tySpecTypeCache = new WorkspaceCache(services.shared);
        this.exprTypeCache = new WorkspaceCache(services.shared);
    }

    public override getExpressionType(expr: ast.IntLiteral): PrimitiveType<BuiltinIntegerTypeNames>;
    public override getExpressionType(expr: ast.FloatLiteral): PrimitiveType<BuiltinFloatTypeNames>;

    public override getExpressionType(expr: ast.Expression): Type {
        return this.exprTypeCache.get(expr, () => super.getExpressionType(expr));
    }

    public override getTySpecType(tySpec: ast.TySpec): Type {
        return this.tySpecTypeCache.get(tySpec, () => super.getTySpecType(tySpec));
    }
}

// TODO: better naming (assignable)
export const typesCompatible = (a: Type, b: Type): boolean => {
    if (isErrorTy(a) || isErrorTy(b))
        return false;

    if (a._ty !== b._ty)
        return false;

    if (isStructTy(a))
        return a.ref === (b as StructType).ref;

    if (isFunctionTy(a)) {
        if (a.params.length !== (b as FunctionType).params.length || !a.effectful && (b as FunctionType).effectful)
            return false;

        for (let i = 0; i < a.params.length; i++)
            if (!typesCompatible(a.params[i]!, (b as FunctionType).params[i]!))
                return false;

        return typesCompatible(a.ret, (b as FunctionType).ret);
    }

    if (isArrayTy(a)) {
        // TODO: no compatibility, copy_to_heap([T; N]) -> [T]
        if (a.size !== undefined && a.size !== (b as ArrayType).size)
            return false;

        return a.size === 0 || typesCompatible(a.elem, (b as ArrayType).elem);
    }

    if (!isErrorTy(a)) {
        const exhaust: never = a;
        return exhaust;
    }

    return false;
}

export const typeIn = (a: Type, ts: Type[]): boolean => ts.some(t => typesCompatible(a, t));

export function typeToString(ty: Type): string {
    if (isErrorTy(ty)) {
        return '<error>';
    }

    const promises = ty.promises && ty.promises.length > 0 ? `#${ty.promises.map(p => p.$cstNode!.text).join('#')}` : '';

    if (isStructTy(ty)) {
        return `${ty.ref.name}${promises}`;
    } else if (isArrayTy(ty)) {
        if (ty.size)
            return `[${typeToString(ty.elem)}; ${ty.size}]${promises}`;
        else
            return `[${typeToString(ty.elem)}]${promises}`;
    } else if (isFunctionTy(ty)) {
        let s = `(${ty.params.map(typeToString).join(', ')}) -> ${typeToString(ty.ret)}`;

        if (ty.effectful)
            s = `eff ${s}`;

        if (promises !== '')
            s = `(${s})${promises}`;

        return s;
    } else {
        const exhaust: never = ty;
        return exhaust;
    }
}
