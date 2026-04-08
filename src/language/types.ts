import * as ast from "../../gen/language/generated/ast.js";

import { PromiseLangServices } from "./promise-lang-module.js";
import { AstUtils, WorkspaceCache } from "langium";
import { builtinsURI } from "./workspacemanager.js";

export type ErrorType = { _ty: 'error'; };
export type FunctionType = { _ty: 'fn'; args: Type[]; ret: Type; };
export type StructType = { _ty: 'struct'; ref: ast.StructDeclaration; };
export type ArrayType = { _ty: 'array'; elem: Type; size: number; };

export type Type = ErrorType | StructType | ArrayType | FunctionType;

export const isErrorTy = (ty: Type): ty is ErrorType => ty._ty === 'error';
export const isStructTy = (ty: Type): ty is StructType => ty._ty === 'struct';
export const isArrayTy = (ty: Type): ty is ArrayType => ty._ty === 'array';
export const isFunctionTy = (ty: Type): ty is FunctionType => ty._ty === 'fn';

// const ErrorTy = (): ErrorType => ({ _ty: 'error' });
// const FunctionTy = (args: Type[], ret: Type): FunctionType => ({ _ty: 'fn', args, ret });
// const StructTy = (ref: StructDeclaration): StructType => ({ _ty: 'struct', ref });
// const ArrayTy = (elem: Type, size: number): ArrayType => ({ _ty: 'array', elem, size });

// const binOpTys: {
//     [K in BinaryExpr['operator']]: {
//         left: Type | 'any';
//         right: Type;
//         ret: Type;
//     }[];
// } = {
//     '==': [],
//     '!=': [],
//     '&&': [],
//     '%': [],
//     '&': [],
//     '*': [],
//     '+': [],
//     '-': [],
//     '..': [],
//     '..=': [],
//     '/': [],
//     '<': [],
//     '<<': [],
//     '<=': [],
//     '>': [],
//     '>=': [],
//     '>>': [],
//     '^': [],
//     '|': [],
//     '||': [],
// };

export interface TypeCacheService {
    getType(expr: ast.Expression): Type;
    getTySpecType(ty: ast.TySpec): Type;
}

export const toFQN = (el: ast.StructDeclaration | ast.FunctionDefinition): `${string}::${string}` => `${el.$document?.uri}::${el.name}`;

export const builtinNumericTypeNames: [
    'u8', 'u16', 'u32', 'u64', 'u128',
    'i8', 'i16', 'i32', 'i64', 'i128',
    'usize', 'isize',
    'f32', 'f64',
] = [
        'u8', 'u16', 'u32', 'u64', 'u128',
        'i8', 'i16', 'i32', 'i64', 'i128',
        'usize', 'isize',
        'f32', 'f64',
    ];

export const builtinTypeNames: [
    ...typeof builtinNumericTypeNames, 'char', 'bool', 'unit'
] = [
        'u8', 'u16', 'u32', 'u64', 'u128',
        'i8', 'i16', 'i32', 'i64', 'i128',
        'usize', 'isize',
        'f32', 'f64',
        'char',
        'bool',
        'unit'
    ];

export type BuiltinNumericTypeName = {
    [K in keyof typeof builtinNumericTypeNames as Exclude<K, string | Symbol>]: (typeof builtinNumericTypeNames)[K];
}[number];

export type BuiltinTypeName = {
    [K in keyof typeof builtinTypeNames as Exclude<K, string | Symbol>]: (typeof builtinTypeNames)[K];
}[number];

// type StripStringPrefix<Prefix extends string, Str extends string> = Str extends `${Prefix}${infer R}` ? R : never;

class UncachedTypeCacheService implements TypeCacheService {

    private _builtins?: {
        readonly all: {
            readonly [K in BuiltinTypeName]: Type;
        };

        readonly uN: Type[];
        readonly iN: Type[];

        readonly sizes: Type[];

        readonly floats: Type[];

        readonly intigers: Type[];
        readonly numerics: Type[];
    };

    private get builtins(): NonNullable<typeof this._builtins> {
        return this._builtins ??= this.createBuiltins();
    }

    private createBuiltins(): typeof this.builtins {
        // const allDocs = services.shared.workspace.LangiumDocuments.all.toArray();
        const builtinsDoc = this.workspace.LangiumDocuments.getDocument(builtinsURI);

        const module = AstUtils.getContainerOfType(builtinsDoc?.parseResult.value, ast.isModule);
        if (!module)
            throw new Error('No builtins module');

        const all = Object.fromEntries(
            module.declarations
                .filter(s => ast.isStructDeclaration(s) && builtinTypeNames.includes(s.name as BuiltinTypeName))
                .map(s => [s.name, { _ty: 'struct', ref: s } as Type])
        ) as typeof this.builtins.all;

        const uN = [all.u8, all.u16, all.u32, all.u64, all.u128];
        const iN = [all.i8, all.i16, all.i32, all.i64, all.i128];
        const sizes = [all.usize, all.isize];
        const intigers = [...uN, ...iN, ...sizes];

        const floats = [all.f32, all.f64];
        const numerics = [...intigers, ...floats, all.char];

        return {
            all,

            uN,
            iN,

            floats,
            sizes,

            intigers,

            numerics,
        };
    }

    private readonly workspace: PromiseLangServices['shared']['workspace'];

    constructor(services: PromiseLangServices) {
        this.workspace = services.shared.workspace;
    }

    public getType(expr: ast.Expression): Type {
        /**/ if (ast.isBinaryExpr(expr)) return this.getBinaryExprType(expr);
        else if (ast.isElementReferenceExpr(expr)) return this.getElementReferenceExprType(expr);
        else if (ast.isPostfixExpr(expr)) return this.getPostfixExprType(expr);
        else if (ast.isPrefixUnaryExpr(expr)) return this.getPrefixUnaryExprType(expr);
        else if (ast.isPromiseCheckExpr(expr)) return this.getPromiseCheckExprType(expr);
        else if (ast.isPromiseSubjectReference(expr)) return this.getPromiseSubjectReferenceType(expr);
        else if (ast.isLiteral(expr)) return this.getLiteralType(expr);

        return { _ty: 'error' };
    }

    private getBinaryExprType(e: ast.BinaryExpr): Type {
        const lhsty = this.getType(e.left);
        const rhsty = this.getType(e.right);

        switch (e.operator) {
            case '==':
            case '!=':
                if (typesEqual(lhsty, rhsty))
                    return this.builtins.all.bool;
                else
                    return { _ty: 'error' };

            case '&&':
            case '||':
                if (typesEqual(lhsty, this.builtins.all.bool) && typesEqual(rhsty, this.builtins.all.bool))
                    return this.builtins.all.bool;
                else
                    return { _ty: 'error' };

            case '&':
            case '|':
                if (typeIn(lhsty, this.builtins.intigers) && typesEqual(lhsty, rhsty))
                    return lhsty;
                else
                    return { _ty: 'error' };

            case '<':
            case '>':
            case '<=':
            case '>=':
                if (typeIn(lhsty, this.builtins.numerics) && typesEqual(lhsty, rhsty))
                    return this.builtins.all.bool;
                else
                    return { _ty: 'error' };

            case '<<':
            case '>>':
                if (typeIn(lhsty, this.builtins.intigers) && typeIn(rhsty, this.builtins.intigers))
                    return lhsty;
                else
                    return { _ty: 'error' };

            case '+':
            case '-':
            case '*':
            case '%':
            case '/':
                if (typeIn(lhsty, this.builtins.numerics) && typesEqual(lhsty, rhsty))
                    return lhsty;
                else
                    return { _ty: 'error' };


            case '..':
            case '..=': throw new Error('ranges not yet implemented');

            case '^':
                if (typesEqual(lhsty, this.builtins.all.bool) && typesEqual(rhsty, this.builtins.all.bool))
                    return this.builtins.all.bool;
                else if (typeIn(lhsty, this.builtins.intigers) && typesEqual(lhsty, rhsty))
                    return lhsty;
                else
                    return { _ty: 'error' };

            // default:
            //     const _exhaust: never = e.operator;
            //     return _exhaust;
        }

        // return { _ty: 'error' };
    }

    private getElementReferenceExprType(ref: ast.ElementReferenceExpr): Type {
        const e = ref.element.ref;

        if (!e)
            return { _ty: 'error' };

        if (ast.isParameterDeclaration(e)) {
            return this.getTySpecType(e.ty);
        } else if (ast.isVariableDeclaration(e)) {
            return this.getTySpecType(e.ty);
        } else /* if (isFunctionDefinition(e)) */ {
            return this.getFuncType(e);
        }

        // return { _ty: 'error' };
    }

    private getPostfixExprType(e: ast.PostfixExpr): Type {
        const lt = this.getType(e.left);

        if (ast.isCallExprSuffix(e.suffix)) {
            return isFunctionTy(lt) ? lt.ret : { _ty: 'error' };
        } else if (ast.isIndexExprSuffix(e.suffix)) {
            return isArrayTy(lt) ? lt.elem : { _ty: 'error' };
        } else /* if (isMemberAccessExpr(e.suffix)) */ {
            const mem = e.suffix.member.ref;

            if (!mem || !isStructTy(lt))
                return { _ty: 'error' };

            // member not found
            if (!lt.ref.members.some(m => m === mem))
                return { _ty: 'error' };

            return this.getTySpecType(mem.ty);
        }
    }

    private getPrefixUnaryExprType(e: ast.PrefixUnaryExpr): Type {
        const ety = this.getType(e.expr);

        switch (e.op) {
            case '!':
                if (typesEqual(ety, this.builtins.all.bool))
                    return this.builtins.all.bool;
                else
                    return { _ty: 'error' };

            case '~':
                if (typeIn(ety, this.builtins.intigers))
                    return ety;
                else
                    return { _ty: 'error' };

            case '+':
            case '-':
                if (typeIn(ety, [...this.builtins.intigers, ...this.builtins.floats]))
                    return ety;
                else
                    return { _ty: 'error' };
        }
    }

    private getPromiseCheckExprType(e: ast.PromiseCheckExpr): Type {
        const vt = this.getType(e.var);

        for (const p of e.promises)
            if (!p.ref?.ty || !typesEqual(this.getTySpecType(p.ref?.ty), vt))
                return { _ty: 'error' };

        return this.builtins.all.bool;
    }

    private getPromiseSubjectReferenceType(e: ast.PromiseSubjectReference): Type {
        const namedPromiseDeclaration = AstUtils.getContainerOfType(e, ast.isNamedPromiseDeclaration);
        if (namedPromiseDeclaration)
            return this.getTySpecType(namedPromiseDeclaration.ty);

        const attachedPromise = AstUtils.getContainerOfType(e, ast.isTyAttachedPromise);
        if (!attachedPromise)
            return { _ty: 'error' };

        if (attachedPromise.promise?.ref?.ty)
            return this.getTySpecType(attachedPromise.promise?.ref?.ty);

        if (!attachedPromise.anonym)
            return { _ty: 'error' };

        const param = AstUtils.getContainerOfType(e, ast.isParameterDeclaration);
        if (param)
            return this.getTySpecType(param.ty);

        const varDecl = AstUtils.getContainerOfType(e, ast.isVariableDeclaration);
        if (varDecl)
            return this.getTySpecType(varDecl.ty);

        return { _ty: 'error' };
    }

    private getLiteralType(e: ast.Literal): Type {
        if (ast.isArrayLiteral(e)) {
            if (e.elements.length === 0)
                return { _ty: 'array', elem: this.builtins.all.unit, size: 0 };

            const elemTy = this.getType(e.elements[0]!);
            if (e.elements.some(e => !typesEqual(elemTy, this.getType(e))))
                return { _ty: 'error' };

            return { _ty: 'array', elem: elemTy, size: e.elements.length };
        } else if (/* isStructLiteral(e) && */ e.ty.ref) {
            return { _ty: 'struct', ref: e.ty.ref };
        } else
            return { _ty: 'error' };
    }

    public getTySpecType(ty: ast.TySpec): Type {
        if (ty.structTy?.ref)
            return { _ty: 'struct', ref: ty.structTy.ref };

        if (ty.arrTy)
            return { _ty: 'array', size: ty.arrTy.size, elem: this.getTySpecType(ty.arrTy.ty) };

        if (ty.fnTy)
            return { _ty: 'fn', args: ty.fnTy.args.map(a => this.getTySpecType(a)), ret: this.getTySpecType(ty.fnTy.ret) };

        return { _ty: 'error' };
    }

    private getFuncType(fn: ast.FunctionDefinition): Type {
        return {
            _ty: 'fn',
            args: fn.parameters.map(p => this.getTySpecType(p.ty)),
            ret: this.getTySpecType(fn.returnTy),
        };
    }
}

export class CachedTypeCacheService extends UncachedTypeCacheService {

    private readonly exprTypeCache: WorkspaceCache<ast.Expression, Type>;
    private readonly tySpecTypeCache: WorkspaceCache<ast.TySpec, Type>;

    constructor(services: PromiseLangServices) {
        super(services);

        this.tySpecTypeCache = new WorkspaceCache(services.shared);
        this.exprTypeCache = new WorkspaceCache(services.shared);
    }

    public override getType(expr: ast.Expression): Type {
        return this.exprTypeCache.get(expr, () => super.getType(expr));
    }

    public override getTySpecType(tySpec: ast.TySpec): Type {
        return this.tySpecTypeCache.get(tySpec, () => super.getTySpecType(tySpec));
    }
}

export const typesEqual = (a: Type, b: Type): boolean => {
    if (isErrorTy(a) || isErrorTy(b))
        return false;

    if (a._ty !== b._ty)
        return false;

    if (isStructTy(a))
        return a.ref === (b as StructType).ref;

    if (isFunctionTy(a)) {
        if (a.args.length !== (b as FunctionType).args.length)
            return false;

        for (let i = 0; i < a.args.length; i++)
            if (!typesEqual(a.args[i]!, (b as FunctionType).args[i]!))
                return false;

        return typesEqual(a.ret, (b as FunctionType).ret);
    }

    if (isArrayTy(a))
        return a.size === (b as ArrayType).size && typesEqual(a.elem, (b as ArrayType).elem);

    return false;
}

export const typeIn = (a: Type, ts: Type[]): boolean => ts.some(t => typesEqual(a, t));
