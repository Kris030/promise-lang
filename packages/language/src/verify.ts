import { Context, DatatypeExpr, Expr, FuncInterp, Z3_sort_kind, init as Z3init, /* killThreads as Z3killThreads */ } from 'z3-solver';
import { getFloatRoundingMode, getIntTypeBits, getSizeTypeBits, parseCharLit, zero } from './utils.js';
import { ArrayType, isArrayTy, isErrorTy, isFunctionTy, PrimitiveType, Type } from './types.js';
import { builtinIntegerTypeNames, builtinNumericTypeNames } from './builtins.js';
import { PromiseLangServices } from './promise-lang-module.js';
import { AstNode, AstUtils, WorkspaceCache } from 'langium';
import * as ast from './generated/ast.js';

// TODO: put maps, etc into it as private fields
export type Verifiable = string;

const RETURN_VAR = '__return';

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
};

export interface VerificationService {
    getVerificationPoints(fn: ast.FunctionDefinition): VerificationPoint[];

    // TODO: up to verification point
    buildVerifiable(fn: ast.FunctionDefinition, upTo: VerificationPoint): Verifiable;

    executeVerifiable(ver: Verifiable): Promise<VerificationResult>;
}

export class UncachedVerificationService implements VerificationService {

    private readonly services: PromiseLangServices;
    private Z3Context?: Awaited<ReturnType<typeof Z3init>>;

    private structTypesDeclared: WorkspaceCache<ast.StructDeclaration, ReturnType<typeof this.declareStructType>>;

    constructor(services: PromiseLangServices) {
        this.structTypesDeclared = new WorkspaceCache(services.shared);
        this.services = services;
    }

    async executeVerifiable(ver: Verifiable): Promise<VerificationResult> {
        this.Z3Context ??= await Z3init();
        this.Z3Context.setParam('proof', true);

        const ctx = new this.Z3Context.Context('promise-lang');
        const solver = new ctx.Solver();
        solver.fromString(ver);
        const res = await solver.check();

        if (res === 'sat') {
            const counterExampleTrace: (VerificationResult & { success: false; })['counterExampleTrace'] = [];

            const model = solver.model();
            for (const decl of model.decls()) {
                const parsed = this.parseZ3Value(ctx, model.get(decl));

                if (parsed === null)
                    continue;

                const name = decl.name().toString();
                const node = this.declareVarDecls.get(name);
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
            };
        } else {
            return {
                success: true,
                remarks: [],
            };
        }
    }

    private getVP4CallExprSuffix(e: ast.CallExprSuffix): VerificationPoint[] {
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

    private getVP4IndexExprSuffix(e: ast.IndexExprSuffix): VerificationPoint[] {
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

    private getVP4BinaryExpr(e: ast.BinaryExpr): VerificationPoint[] | null {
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

    private getVP4ReturnStmt(e: ast.ReturnStmt, fn: ast.FunctionDefinition): VerificationPoint[] {
        if (e.expr && (fn.returnTy?.promises.length ?? 0) !== 0) {
            return [{
                point: { t: 'return', node: e.expr, },
                promises: fn.returnTy?.promises ?? [],
            }];
        } else {
            return [];
        }
    }

    private getVP4VariableDeclaration(e: ast.VariableDeclaration): VerificationPoint[] {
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

    private getVP4AssignmentStmt(e: ast.AssignmentStmt): VerificationPoint[] {
        const t = this.services.TypeService.getExpressionType(e.left);

        if (!isErrorTy(t) && t.promises) {
            return [{
                point: { t: 'assign', node: e.val, },
                promises: t.promises,
            }];
        }

        return [];
    }

    private getVP4StructLiteralMember(e: ast.StructLiteralMember): VerificationPoint[] {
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

    private getVP4Expression(e: ast.Expression): VerificationPoint[] {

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

    private getVP4AstNode(e: AstNode, fn: ast.FunctionDefinition): VerificationPoint[] {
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
            .toArray();
    }

    private stmtToSmtLib(
        stmt: ast.Statement,
        variables: Map<ast.ReferableDecl, string>,
        promise?: { subject: string; args: Map<ast.ReferableDecl, ast.Expression>; },
    ): string | null {
        if (ast.isBlockStmt(stmt)) {
            let s = '';

            for (const st of stmt.stmts) {
                if (ast.isDeclaration(st))
                    continue;

                const verifiable = this.stmtToSmtLib(st, variables, promise);
                if (!verifiable)
                    return null;

                s += `${verifiable} `;
            }

            return s;
        }

        if (ast.isAssignmentStmt(stmt)) {
            const t = this.services.TypeService.getExpressionType(stmt.left);

            if (isErrorTy(t) || !t.promises)
                return null;

            const val = this.exprToSmtLib(variables, stmt.val, promise);
            if (!val)
                return null;

            if (ast.isElementReferenceExpr(stmt.left) && stmt.left.element.ref) {
                variables.set(stmt.left.element.ref, val);
            }

            return `(= ${val} ${this.exprToSmtLib(variables, stmt.left, promise)})`;
        }

        if (ast.isVariableDeclaration(stmt)) {
            if (!stmt.initial || !stmt.ty)
                return null;

            this.getUniqueName(stmt, variables);

            const t = this.services.TypeService.getReferableDeclType(stmt);

            if (isErrorTy(t) || !t.promises)
                return null;

            const val = this.exprToSmtLib(variables, stmt.initial, promise);
            if (!val)
                return null;

            variables.set(stmt, val);

            return `(= ${val} ${this.exprToSmtLib(variables, stmt.initial, promise)})`;
        }

        if (ast.isExpressionStmt(stmt)) {
            return this.exprToSmtLib(variables, stmt.expr, promise);
        }

        if (ast.isReturnStmt(stmt) && stmt.expr) {
            return `(= ${RETURN_VAR} ${this.exprToSmtLib(variables, stmt.expr, promise)})`;
        }

        if (ast.isIfStmt(stmt)) {
            const cond = this.exprToSmtLib(variables, stmt.condition, promise);
            if (cond === null)
                return null;

            let s = `(=> ${cond} ${this.stmtToSmtLib(stmt.block, variables, promise)})`;

            if (stmt.else) {
                s = `(and ${s} (=> (not ${cond}) ${this.stmtToSmtLib(stmt.else, variables, promise)}))`;
            }

            return s;
        }

        return null;
    }

    public buildVerifiable(fn: ast.FunctionDefinition, upTo: VerificationPoint): Verifiable {
        if (fn.stmts === 'native')
            return `(assert true)`;

        // not enough semantically
        // const ctrlFlowGrph = this.services.ControlFlowService.build(fn.stmts, upTo);

        const variables = new Map<ast.ReferableDecl, string>();

        let s = '';
        let asserts = '';
        for (const p of fn.parameters) {
            const n = this.getUniqueName(p, variables);
            s += this.declareVarDecl(p, n, this.services.TypeService.getReferableDeclType(p)) + '\n';

            for (const pr of p.ty.promises) {
                asserts += `(assert ${this.applyPromise(variables, pr, n)})\n`;
            }
        }

        if (fn.returnTy) {
            const returnTy = this.services.TypeService.getTySpecType(fn.returnTy);

            // TODO: must be unique
            s += this.declareVarDecl(undefined, RETURN_VAR, returnTy) + '\n';
        }

        for (const stmt of fn.stmts.stmts) {
            if (ast.isDeclaration(stmt))
                continue;

            const verifiable = this.stmtToSmtLib(stmt, variables, undefined);
            if (!verifiable)
                continue;

            s += `(assert ${verifiable})\n`;
        }

        let decls = '';
        // FIXME: this is bad
        // @ts-expect-error
        for (const decl of this.structTypesDeclared.cache.values()) {
            decls += `${decl.decl}\n`;
        }

        for (const vp of this.getVerificationPoints(fn)) {
            // TODO: range check

            const subject = this.exprToSmtLib(variables, vp.point.node, undefined);
            if (!subject)
                continue;

            for (const p of vp.promises) {
                asserts += `(assert (not ${this.applyPromise(variables, p, subject)}))\n`;
            }
        }

        return `${decls}\n${s}\n${asserts}`;
    }

    // private promiseToLambda(variables: Map<ast.ReferableDecl, string>, p: ast.PromiseAttachment, promiseSubject?: string): string | null {
    //     if (ast.isAnonymPromiseAttachment(p.attachment)) {
    //         return `(lambda (${promiseSubject}) ${})`;
    //     }

    //     return null;
    // }

    private applyPromise(
        variables: Map<ast.ReferableDecl, string>,
        p: ast.PromiseAttachment,
        subject: string,
    ): string | null {
        if (ast.isAnonymPromiseAttachment(p)) {
            // TODO: types...?
            // @ts-expect-error something...
            return this.exprToSmtLib(variables, p.expr, { subject, args: new Map(), });
        } if (ast.isNamedPromiseAttachment(p.attachment)) {

            const a = p.attachment;
            const params = a.promise.ref?.parameters;

            const promise = {
                args: new Map(params ? a.args.map((e, i) => [params[i], e] as const) : []),
                subject,
            };
            return this.exprToSmtLib(variables, p.attachment.promise.ref!.expr, promise);
        }

        return null;
    }

    private declareVarDecls = new Map<string, ast.ReferableDecl>();

    private declareVarDecl(decl: ast.ReferableDecl | undefined, name: string, t: Type): string {
        if (isErrorTy(t))
            throw new Error('cannot declare variable of error type');

        if (decl)
            this.declareVarDecls.set(name, decl);

        return `(declare-const ${name} ${this.typeToSmtTy(t)})`;
    }

    private getUniqueName(decl: ast.ReferableDecl, variables: Map<ast.ReferableDecl, string>) {
        let n = decl.name;
        const existingNames = new Set(variables.values());
        while (existingNames.has(n))
            n = `${n}_`;

        variables.set(decl, n);

        return n;
    }

    public unaryExprToSmtLib(
        variables: Map<ast.ReferableDecl, string>,
        expr: ast.PrefixUnaryExpr,
        promise?: { subject: string; args: Map<ast.ReferableDecl, ast.Expression>; },
    ): string | null {
        const innerT = this.services.TypeService.getExpressionType(expr);
        const inner = this.exprToSmtLib(variables, expr.expr, promise);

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
        promise?: { subject: string; args: Map<ast.ReferableDecl, ast.Expression>; },
    ): string | null {
        const l = this.exprToSmtLib(variables, expr.left, promise);
        const r = this.exprToSmtLib(variables, expr.right, promise);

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
        variables: Map<ast.ReferableDecl, string>,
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

            const constructor = this.structTypesDeclared.get(expr.ty.ref)?.constructor ?? null;

            if (constructor === null)
                return null;

            let hasNull = false;
            const members = expr.members.map(m => {
                const v = this.exprToSmtLib(variables, m.value, promise);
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
        promise?: { subject: string; args: Map<ast.ReferableDecl, ast.Expression>; },
    ): string | null {

        if (ast.isPrefixUnaryExpr(expr)) {
            return this.unaryExprToSmtLib(variables, expr, promise);
        }

        if (ast.isBinaryExpr(expr)) {
            return this.binaryExprToSmtLib(variables, expr, promise);
        }

        if (ast.isArraySizeExpression(expr)) {
            return this.arraySizeExprToSmtLib(expr);
        }

        if (ast.isLiteral(expr)) {
            return this.literalExprToSmtLib(variables, expr, promise);
        }

        if (ast.isPromiseSubjectReference(expr)) {
            return promise?.subject ?? null;
        }

        if (ast.isElementReferenceExpr(expr)) {
            if (!expr.element.ref)
                return null;

            const v = variables.get(expr.element.ref);
            if (v)
                return v;

            const p = promise?.args.get(expr.element.ref);
            if (!p)
                return null;

            return this.exprToSmtLib(variables, p, promise)
        }

        if (ast.isPostfixExpr(expr)) {
            if (ast.isMemberAccessSuffix(expr.suffix)) {
                if (!expr.suffix.member.ref)
                    return null;

                const left = this.exprToSmtLib(variables, expr.left, promise);
                if (!left)
                    return null;

                return `(${expr.suffix.member.ref.name} ${left})`;
            }

            return null;
        }

        if (ast.isPromiseCheckExpr(expr)) {
            const v = this.exprToSmtLib(variables, expr.var, promise);
            if (!v)
                return null;

            let s = '';

            for (const p of expr.promises) {
                const a = this.applyPromise(variables, p, v);
                if (a === null)
                    return null;

                s += `${a} `;
            }

            // extra space
            s = s.trimEnd();

            return `(and ${s})`;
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

        // v = `(declare-const ${name} ${v})`;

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
        const structDeclared = this.structTypesDeclared.get(t.ref);
        if (structDeclared) {
            tName = structDeclared.name;
        } else {
            const st = this.declareStructType(t.ref);
            this.structTypesDeclared.set(t.ref, st);
            tName = st.name;
        }

        return tName;
    }

    private declareStructType(ref: ast.StructDeclaration): { name: string; decl: string; constructor: string } {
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

export type ParsedZ3Value = boolean | number | bigint | string | ParsedZ3Value[] | { [key: string]: ParsedZ3Value };

// TODO: z3 as job with timeout
