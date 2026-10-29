import { Context, DatatypeExpr, Expr, FuncInterp, Z3_sort_kind, init as Z3init, } from 'z3-solver';
import { getFloatRoundingMode, getIntTypeBits, getSizeTypeBits, parseCharLit, zero } from './utils.js';
import { ArrayType, isArrayTy, isErrorTy, isFunctionTy, PrimitiveType, Type } from './types.js';
import { builtinIntegerTypeNames, builtinNumericTypeNames } from './builtins.js';
import { PromiseLangServices } from './promise-lang-module.js';
import { CancellationToken } from 'vscode-languageserver';
import { AstNode, AstUtils } from 'langium';
import * as ast from './generated/ast.js';

// TODO: put maps, etc into it as private fields
export type Verifiable = {
    varNames: Map<string, ast.ReferableDecl>;
    fn: ast.FunctionDefinition;
    smtLib: string;
};

// TODO: more?
export type VerificationPoint = {
    fn: ast.FunctionDefinition;

    point: (
        { t: 'binary', node: ast.BinaryExpr['left'] | ast.BinaryExpr['right'] } |
        { t: 'assign', node: NonNullable<ast.AssignmentStmt['val']> } |
        { t: 'return', node: NonNullable<ast.ReturnStmt['expr']> } |
        { t: 'param', node: ast.CallExprSuffix['args'][number] } |
        { t: 'index', node: ast.IndexExprSuffix['idx'] }
        // TODO: { t: 'cast', node: ast.CastExpression['expr'] }
    );

    promises: ast.PromiseAttachment[];
};

export type ParsedZ3Value = boolean | number | bigint | string | ParsedZ3Value[] | { [key: string]: ParsedZ3Value };

export type VerificationResult = (
    {
        verifiable: Verifiable;
    } & ({
        success: true;
        remarks: {
            explanation: string;
            node: AstNode;
        }[];
    } | {
        success: false;

        explanation: string;

        counterExampleTrace: {
            explanation: string;
            value: ParsedZ3Value;
            node: AstNode;
            // TODO: examples
        }[];
    })
);

export interface VerificationService {
    getVerificationPoints(fn: ast.FunctionDefinition): VerificationPoint[];
    buildVerifiable(vp: VerificationPoint): Verifiable;
    executeVerifiable(ver: Verifiable, options?: ExecuteVerifiableOptions): Promise<VerificationResult>;
}

export type ExecuteVerifiableOptions = {
    cancelToken?: CancellationToken;
    timeout?: number;
};

type ImmVP = Omit<VerificationPoint, 'fn'>;

class VerificationPointBuilder {

    private readonly services: PromiseLangServices;

    constructor(services: PromiseLangServices) {
        this.services = services;
    }

    private getVP4CallExprSuffix(e: ast.CallExprSuffix): ImmVP[] {
        const t = this.services.TypeService.getExpressionType(e.$container.left);
        const vps: ImmVP[] = [];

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

    private getVP4IndexExprSuffix(e: ast.IndexExprSuffix): ImmVP[] {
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

    private getVP4BinaryExpr(e: ast.BinaryExpr): ImmVP[] | null {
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

        return null;
    }

    private getVP4ReturnStmt(e: ast.ReturnStmt, fn: ast.FunctionDefinition): ImmVP[] {
        if (e.expr && (fn.returnTy?.promises.length ?? 0) !== 0) {
            return [{
                point: { t: 'return', node: e.expr, },
                promises: fn.returnTy?.promises ?? [],
            }];
        } else {
            return [];
        }
    }

    private getVP4VariableDeclaration(e: ast.VariableDeclaration): ImmVP[] {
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

        return [];
    }

    private getVP4AssignmentStmt(e: ast.AssignmentStmt): ImmVP[] {
        const t = this.services.TypeService.getExpressionType(e.left);

        if (!isErrorTy(t) && t.promises) {
            return [{
                point: { t: 'assign', node: e.val, },
                promises: t.promises,
            }];
        }

        return [];
    }

    private getVP4StructLiteralMember(e: ast.StructLiteralMember): ImmVP[] {
        if (!e.member.ref)
            return [];

        const t = this.services.TypeService.getReferableDeclType(e.member.ref);

        if (!isErrorTy(t) && t.promises) {
            return [{
                point: { t: 'assign', node: e.value, },
                promises: t.promises,
            }];
        }

        return [];
    }

    private getVP4Expression(e: ast.Expression): ImmVP[] {

        if (ast.isBinaryExpr(e)) {
            const vps = this.getVP4BinaryExpr(e);
            if (vps)
                return vps;
        }

        if (!ast.isArrayLiteral(e.$container))
            return [];

        const t = (this.services.TypeService.getExpressionType(e.$container) as ArrayType).elem;

        if (!isErrorTy(t) && t.promises) {
            return [{
                point: { t: 'assign', node: e, },
                promises: t.promises,
            }];
        }
        return [];
    }

    private getVP4AstNode(e: AstNode, fn: ast.FunctionDefinition): ImmVP[] {
        if (ast.isCallExprSuffix(e))
            return this.getVP4CallExprSuffix(e);

        if (ast.isIndexExprSuffix(e))
            return this.getVP4IndexExprSuffix(e);

        if (ast.isReturnStmt(e))
            return this.getVP4ReturnStmt(e, fn);

        if (ast.isVariableDeclaration(e))
            return this.getVP4VariableDeclaration(e);

        if (ast.isAssignmentStmt(e))
            return this.getVP4AssignmentStmt(e);

        if (ast.isStructLiteralMember(e))
            return this.getVP4StructLiteralMember(e);

        if (ast.isExpression(e))
            return this.getVP4Expression(e);

        return [];
    }

    public getVerificationPoints(fn: ast.FunctionDefinition): VerificationPoint[] {

        // TODO: optimize
        return AstUtils.streamAllContents(fn)
            .filter(n => AstUtils.getContainerOfType(n, ast.isFunctionDefinition) === fn)
            .flatMap(n => this.getVP4AstNode(n, fn))
            .map(vp => ({ ...vp, fn, }))
            .toArray();
    }
}

type StructTypeDeclared = {
    name: string;
    decl: string;
    constructor: string;
};

class VerifiableBuilder {

    private readonly vp: VerificationPoint;
    private readonly services: PromiseLangServices;

    private readonly structDecls: Map<ast.StructDeclaration, StructTypeDeclared> = new Map();
    private readonly fnDecls: Map<ast.Callable, string> = new Map();

    // declaration => last ssa name
    private readonly varSsaNames: Map<ast.VariableDeclaration | ast.ParameterDeclaration, string> = new Map();
    private readonly varNames: Map<string, ast.VariableDeclaration | ast.ParameterDeclaration> = new Map();

    private readonly vpStmt;
    private vpReached = false;

    constructor(services: PromiseLangServices, vp: VerificationPoint) {
        this.vpStmt = AstUtils.getContainerOfType(vp.point.node, ast.isStatement);
        this.services = services;
        this.vp = vp;
    }

    public buildVerifiable(): Verifiable {
        const fn = this.vp.fn;
        if (fn.stmts === 'native')
            return { fn, smtLib: `(assert true)`, varNames: new Map(), };

        let params = '';
        for (const p of fn.parameters) {
            params += `${this.declareVar(p)}\n`;
        }

        let stmts = '';
        for (const stmt of fn.stmts.stmts) {
            if (ast.isDeclaration(stmt))
                continue;

            const verifiable = this.stmtToSmtLib(stmt, undefined);
            if (!verifiable)
                continue;

            stmts += `(assert ${verifiable})\n`;

            if (this.vpReached)
                break;
        }

        let decls = '';
        for (const decl of this.structDecls.values()) {
            decls += `${decl.decl}\n`;
        }

        for (const decl of this.fnDecls.values()) {
            decls += `${decl}\n`;
        }

        return { fn, smtLib: `${decls}\n${params}\n${stmts}`, varNames: this.varNames, };
    }

    private stmtToSmtLib(
        stmt: ast.Statement,
        promise?: { subject: string; args: Map<ast.ReferableDecl, ast.Expression>; },
    ): string | null {
        if (stmt === this.vpStmt) {
            this.vpReached = true;

            const subject = this.exprToSmtLib(this.vp.point.node, undefined);
            if (!subject)
                return null;

            let asserts = '';

            for (const p of this.vp.promises) {
                asserts += ` (not ${this.applyPromise(p, subject)})`;
            }

            return this.vp.promises.length > 1 ? `(and${asserts})` : asserts.trimStart();
        }

        if (ast.isBlockStmt(stmt)) {
            let s = '';

            for (const st of stmt.stmts) {
                if (ast.isDeclaration(st))
                    continue;

                const verifiable = this.stmtToSmtLib(st, promise);
                if (!verifiable)
                    return null;

                s += `${verifiable} `;
            }

            return s;
        }

        if (ast.isAssignmentStmt(stmt)) {
            if (promise)
                throw new Error('no variable declarations in promises');

            return this.assignVar(stmt);
        }

        if (ast.isVariableDeclaration(stmt)) {
            if (promise)
                throw new Error('no variable declarations in promises');

            return this.declareVar(stmt);
        }

        if (ast.isExpressionStmt(stmt)) {
            return this.exprToSmtLib(stmt.expr, promise);
        }

        if (ast.isReturnStmt(stmt) && stmt.expr) {
            throw new Error('return statements should never be reached');
            // return `(= ${RETURN_VAR} ${this.exprToSmtLib(stmt.expr, promise)})`;
        }

        if (ast.isIfStmt(stmt)) {
            const cond = this.exprToSmtLib(stmt.condition, promise);
            if (cond === null)
                return null;

            const body = this.stmtToSmtLib(stmt.block, promise);
            if (body === null)
                return null;

            let s = `(and ${cond} ${body})`;

            if (stmt.else) {
                s = `(or ${s} (and (not ${cond}) ${body}))`;
            }

            return s;
        }

        return null;
    }

    private declareVar(stmt: ast.VariableDeclaration | ast.ParameterDeclaration): string | null {
        const t = this.services.TypeService.getReferableDeclType(stmt);
        if (isErrorTy(t))
            return null;

        // TODO: better name
        const name = `${stmt.name}@${stmt.$cstNode?.range.start.line}_${stmt.$cstNode?.range.start.character}`;
        this.varSsaNames.set(stmt, name);
        this.varNames.set(name, stmt);

        const decl = `(declare-const ${name} ${this.typeToSmtTy(t)})`;

        let promises;
        if (t.promises && t.promises.length > 0) {
            promises = '';

            for (const p of t.promises) {
                const a = this.applyPromise(p, name);
                if (!a)
                    return null;

                promises += ` ${a}`;
            }

            promises = t.promises.length > 1 ? `(and${promises})` : promises.trimStart();
        }

        if (ast.isVariableDeclaration(stmt)) {
            const rhs = this.exprToSmtLib(stmt.initial, undefined);
            if (!rhs)
                return null;

            const initialization = `(= ${name} ${rhs})`;

            return `(and ${decl} ${initialization} ${promises})`;
        } else {
            return `${decl}${promises ? `\n(assert ${promises})` : ''}`;
        }
    }

    private assignVar(stmt: ast.AssignmentStmt): string | null {

        const t = this.services.TypeService.getExpressionType(stmt.left);

        if (isErrorTy(t))
            return null;

        if (ast.isElementReferenceExpr(stmt.left) && (ast.isVariableDeclaration(stmt.left.element.ref) || ast.isParameterDeclaration(stmt.left.element.ref))) {
            const oldName = this.varSsaNames.get(stmt.left.element.ref);
            if (!oldName)
                throw new Error('SSA name not found for variable declaration or parameter declaration');

            const rhs = this.exprToSmtLib(stmt.val, undefined);
            if (!rhs)
                return null;

            const newVarName = `${oldName}$`;

            this.varSsaNames.set(stmt.left.element.ref, newVarName);
            this.varNames.set(newVarName, stmt.left.element.ref);

            const decl = `(declare-const ${newVarName} ${this.typeToSmtTy(t)})`;
            const initialization = `(= ${newVarName} ${rhs})`;

            let promises = '';
            if (t.promises && t.promises.length > 0) {
                for (const p of t.promises) {
                    const a = this.applyPromise(p, newVarName);
                    if (!a)
                        return null;

                    promises += ` ${a}`;
                }

                promises = t.promises.length > 1 ? `(and${promises})` : promises.trimStart();
            }

            return `(and ${decl} ${initialization} (and${promises}))`;
        }

        // TODO: handle more complex lhs

        return null;
    }

    private applyPromise(
        p: ast.PromiseAttachment,
        subject: string,
    ): string | null {
        if (ast.isAnonymPromiseAttachment(p)) {
            // TODO: types...?
            // @ts-expect-error something...
            return this.exprToSmtLib(p.expr, { subject, args: new Map(), });
        } if (ast.isNamedPromiseAttachment(p.attachment)) {

            const a = p.attachment;
            const params = a.promise.ref?.parameters;

            const promise = {
                args: new Map(params ? a.args.map((e, i) => [params[i], e] as const) : []),
                subject,
            };
            return this.exprToSmtLib(p.attachment.promise.ref!.expr, promise);
        }

        return null;
    }

    public unaryExprToSmtLib(
        expr: ast.PrefixUnaryExpr,
        promise?: { subject: string; args: Map<ast.ReferableDecl, ast.Expression>; },
    ): string | null {
        const innerT = this.services.TypeService.getExpressionType(expr);
        const inner = this.exprToSmtLib(expr.expr, promise);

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
        expr: ast.BinaryExpr,
        promise?: { subject: string; args: Map<ast.ReferableDecl, ast.Expression>; },
    ): string | null {
        const l = this.exprToSmtLib(expr.left, promise);
        const r = this.exprToSmtLib(expr.right, promise);

        const t = this.services.TypeService.getExpressionType(expr);

        if (!l || !r)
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
                    return `(bvmul ${l} ${r})`;
                } else
                    return null;

            case '/':
                if (this.services.TypeService.isPrimitiveType(t, 'f32', 'f64')) {
                    return `(fp.div ${getFloatRoundingMode()} ${l} ${r})`;
                } else if (this.services.TypeService.isPrimitiveType(t, ...builtinIntegerTypeNames)) {
                    return `(bvsdiv ${l} ${r})`;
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
            case '&': return `(bvand ${l} ${r})`;

            // signed / unsigned
            case '<<': return `(bvshift ${l} ${r})`;
            case '>>': return `(bvshift ${l} ${r})`;

            default:
                const exhaust: never = expr.operator;
                return exhaust;
        }
    }

    public literalExprToSmtLib(
        expr: ast.Literal,
        promise?: { subject: string; args: Map<ast.ReferableDecl, ast.Expression>; },
    ): string | null {
        if (ast.isIntLiteral(expr)) {
            const num = this.services.ConstEvaluator.evaluateLiteral(expr).val;
            const t = this.services.TypeService.getExpressionType(expr);

            const bits = getIntTypeBits(t.ref.name);

            return `(_ bv${num} ${bits})`;
        }

        if (ast.isBooleanLiteral(expr)) {
            return expr.val ? 'true' : 'false';
        }

        if (ast.isCharLiteral(expr)) {
            return `(_ Char ${parseCharLit(expr).binary[0]})`;
        }

        if (ast.isFloatLiteral(expr)) {
            const num = this.services.ConstEvaluator.evaluateLiteral(expr);

            if (num.type === 'f32')
                return `((_ to_fp 8 24) RNE ${num.whole}.${num.frac})`;
            else
                return `((_ to_fp 11 53) RNE ${num.whole}.${num.frac})`;
        }

        if (ast.isStructLiteral(expr)) {
            if (!expr.ty.ref)
                return null;

            // surrounding it with parentheses would result in: invalid function application, arguments missing
            if (expr.ty.ref.name === 'unit')
                return 'mk-unit';

            const constructor = this.structDecls.get(expr.ty.ref)?.constructor ?? null;

            if (constructor === null)
                return null;

            let hasNull = false;
            const members = expr.members.map(m => {
                const v = this.exprToSmtLib(m.value, promise);
                if (!v) {
                    hasNull = true;
                    return null;
                }

                return v;
            });

            if (hasNull)
                return null;

            return `(${constructor} ${(members as string[]).join(' ')})`;
        }

        // TODO: ArrayLiteral
        // TODO: StringLiteral

        return null;
    }

    public arraySizeExprToSmtLib(expr: ast.ArraySizeExpression): string | null {
        const num = this.services.ConstEvaluator.evaluateArraySizeExpression(expr)?.val;
        if (!num)
            return null;

        return `(_ bv${getSizeTypeBits()} ${num})`;
    }

    public exprToSmtLib(
        expr: ast.Expression,
        promise: { subject: string; args: Map<ast.ReferableDecl, ast.Expression>; } | undefined,
    ): string | null {

        if (ast.isPrefixUnaryExpr(expr)) {
            return this.unaryExprToSmtLib(expr, promise);
        }

        if (ast.isBinaryExpr(expr)) {
            return this.binaryExprToSmtLib(expr, promise);
        }

        if (ast.isArraySizeExpression(expr)) {
            return this.arraySizeExprToSmtLib(expr);
        }

        if (ast.isLiteral(expr)) {
            return this.literalExprToSmtLib(expr, promise);
        }

        if (ast.isPromiseSubjectReference(expr)) {
            return promise?.subject ?? null;
        }

        if (ast.isElementReferenceExpr(expr)) {
            const ref = expr.element.ref;

            if (!ref)
                return null;

            if (ast.isStructMemberDeclaration(ref)) {
                throw new Error('struct member references are handled in postfix expressions, not here');
            }

            if (ast.isCallable(ref)) {
                return this.fnDecls.get(ref) ?? this.declareFn(ref);
            }

            const p = promise?.args.get(ref);
            if (p)
                return this.exprToSmtLib(p, promise)

            const v = this.varSsaNames.get(ref);
            if (v)
                return v;

            return null;
        }

        if (ast.isPostfixExpr(expr)) {
            if (ast.isMemberAccessSuffix(expr.suffix)) {
                if (!expr.suffix.member.ref)
                    return null;

                const left = this.exprToSmtLib(expr.left, promise);
                if (!left)
                    return null;

                return `(${expr.suffix.member.ref.name} ${left})`;
            }

            return null;
        }

        if (ast.isPromiseCheckExpr(expr)) {
            const v = this.exprToSmtLib(expr.var, promise);
            if (!v)
                return null;

            let s = '';

            for (const p of expr.promises) {
                const a = this.applyPromise(p, v);
                if (a === null)
                    return null;

                s += `${a} `;
            }

            // extra space
            s = s.trimEnd();

            return expr.promises.length > 1 ? `(and ${s})` : s;
        }

        return null;
    }

    private primitiveTypeToSmtTy(t: PrimitiveType) {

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

        return v;
    }

    private typeToSmtTy(t: Type) {
        if (isErrorTy(t))
            throw new Error('cannot convert error type to smt type');

        if (isFunctionTy(t))
            throw new Error('function types are not supported for verification yet');

        if (isArrayTy(t))
            throw new Error('array types are not supported for verification yet');

        if (this.services.TypeService.isPrimitiveType(t))
            return this.primitiveTypeToSmtTy(t);

        let tName;
        const structDeclared = this.structDecls.get(t.ref);
        if (structDeclared) {
            tName = structDeclared.name;
        } else {
            const st = this.declareStructType(t.ref);
            this.structDecls.set(t.ref, st);
            tName = st.name;
        }

        return tName;
    }

    // private declarePromiseAsFn(p: ast.PromiseAttachment): string | null {
    //     if (ast.isNamedPromiseAttachment(p.attachment)) {
    //         const pp = p.attachment.promise.ref;
    //         if (!pp)
    //             return null;

    //         const args = new Map(pp.parameters.map(p => [p, p.name] as const));
    //         const argsDef = pp.parameters.map(p => `(${p.name} ${this.typeToSmtTy(this.services.TypeService.getReferableDeclType(p))})`).join(' ');
    //         return `(define-fun ${pp.name} (${argsDef}) Bool ${this.exprToSmtLib(pp.expr, args)})`;
    //     } else {
    //         const sLine = p.attachment.$cstNode?.range.start.line;
    //         const sChar = p.attachment.$cstNode?.range.start.character;
    //         if (!sLine || !sChar)
    //             return null;

    //         const name = `${this.vp.fn.name}@L${sLine}_${sChar}`;

    //         return `(define-fun ${name} () Bool ${this.exprToSmtLib(p.attachment.expr, { subject: '', args: new Map(), })})`;
    //     }
    // }

    private declareStructType(ref: ast.StructDeclaration): StructTypeDeclared {
        const name = ref.name;

        const members = ref.members.map(m =>
            `(${m.name} ${this.typeToSmtTy(this.services.TypeService.getReferableDeclType(m))})`
        ).join(' ');

        const constructor = `mk-${name.toLowerCase()}`;

        // const decl = `(declare-datatypes () ((${name} (${constructor} (x Float32) (y Float32)))))`;
        const decl = `(declare-datatypes () ((${name} (${constructor} ${members}))))`;

        return {
            constructor,
            decl,
            name,
        };
    }

    private declareFn(ref: ast.Callable): string {
        const params = ref.parameters.map(p => this.typeToSmtTy(this.services.TypeService.getReferableDeclType(p)));

        const ret = this.typeToSmtTy(
            ast.isFunctionDefinition(ref) ?
                (ref.returnTy ? this.services.TypeService.getTySpecType(ref.returnTy) : this.services.TypeService.builtins.all.unit) :
                this.services.TypeService.builtins.all.bool
        );

        this.fnDecls.set(ref, `(declare-fun ${ref.name} (${params.join('')}) ${ret})`);

        return ref.name;
    }
}

export class UncachedVerificationService implements VerificationService {

    private readonly services: PromiseLangServices;

    private z3Api?: Awaited<ReturnType<typeof Z3init>>;

    constructor(services: PromiseLangServices) {
        this.services = services;

        Z3init().then(api => {
            this.z3Api = api;
        }).catch(err => {
            // @ts-ignore console exists...
            console.error('Failed to initialize Z3 API:', err);
        });
    }

    getVerificationPoints(fn: ast.FunctionDefinition): VerificationPoint[] {
        return new VerificationPointBuilder(this.services).getVerificationPoints(fn);
    }

    public buildVerifiable(vp: VerificationPoint): Verifiable {
        return new VerifiableBuilder(this.services, vp).buildVerifiable();
    }

    async executeVerifiable(verifiable: Verifiable, options?: ExecuteVerifiableOptions): Promise<VerificationResult> {
        if (!this.z3Api)
            throw new Error('Z3 API not initialized');

        const ctx = new this.z3Api.Context('promise-lang');
        const solver = new ctx.Solver();

        if (options?.timeout !== undefined)
            solver.set('timeout', options.timeout);

        solver.fromString(verifiable.smtLib);

        const res: Awaited<ReturnType<typeof solver.check>> | 'cancel' | { error: any; } = await new Promise((res, _rej) => {
            if (options?.cancelToken?.isCancellationRequested) {
                // ctx.interrupt();
                res('cancel');
                return;
            }

            options?.cancelToken?.onCancellationRequested(() => {
                ctx.interrupt();
                res('cancel');
            });

            solver.check().then(res).catch(e => res({ error: e, }));
        });

        if (res === 'sat') {
            const counterExampleTrace: (VerificationResult & { success: false; })['counterExampleTrace'] = [];

            const model = solver.model();
            for (const decl of model.decls()) {
                const parsed = this.parseZ3Value(ctx, model.get(decl));

                if (parsed === null)
                    continue;

                const name = decl.name().toString();
                const node = verifiable.varNames.get(name);
                if (!node)
                    continue;

                const formatted = JSON.stringify(parsed, (_k, v) => typeof v === 'bigint' ? v.toString() : v);
                counterExampleTrace.push({
                    explanation: `Counterexample for ${name}, value: ${formatted}`,
                    value: parsed,
                    node,
                });
            }

            return {
                explanation: 'Verification failed',
                counterExampleTrace,
                success: false,
                verifiable,
            };
        } else {
            if (res === 'cancel') {
                return {
                    explanation: 'Verification cancelled',
                    counterExampleTrace: [],
                    success: false,
                    verifiable,
                };
            }

            if (typeof res === 'object' && 'error' in res) {
                return {
                    explanation: `Verification failed with error: ${res.error}`,
                    counterExampleTrace: [],
                    success: false,
                    verifiable,
                };
            }

            if (res === 'unknown') {
                return {
                    explanation: 'Verification result unknown',
                    counterExampleTrace: [],
                    success: false,
                    verifiable,
                };
            }

            return {
                success: true,
                remarks: [],
                verifiable,
            };
        }
    }

    private parseZ3Value<N extends string>(ctx: Context<N>, value: FuncInterp<N> | Expr<N>): ParsedZ3Value | null {
        if (ctx.isFPVal(value)) {
            return value.value();
        }

        if (ctx.isBitVecVal(value)) {
            return value.value();
        }

        if (ctx.isTrue(value)) {
            return true;
        }

        if (ctx.isFalse(value)) {
            return false;
        }

        if (ctx.isExpr(value) && value.sort.kind() === Z3_sort_kind.Z3_DATATYPE_SORT) {
            const dt = value as DatatypeExpr<N>;
            const numFields = dt.numArgs();
            const obj: { [key: string]: ParsedZ3Value } = {};

            // FIXME: this is bad
            // @ts-expect-error
            const structDecl = [...this.structTypesDeclared.cache.entries()]
                .find(([, { name }]) => name === dt.sort.name().toString())?.[0];

            if (!structDecl)
                return null;

            for (let i = 0; i < numFields; i++) {
                const fieldValue = dt.arg(i);

                const parsedFieldValue = this.parseZ3Value(ctx, fieldValue);
                if (parsedFieldValue === null) {
                    return null;
                }

                obj[structDecl.members[i].name] = parsedFieldValue;
            }

            return obj;
        }

        return null;
    }
}
