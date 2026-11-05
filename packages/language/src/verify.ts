import { ArrayType, isArrayTy, isErrorTy, isFunctionTy, PrimitiveType, Type, typeToString } from './types.js';
import { getFloatRoundingMode, getIntTypeBits, getSizeTypeBits, parseCharLit, zero } from './utils.js';
import { Context, DatatypeExpr, Expr, FuncInterp, Z3_sort_kind, init as Z3init, } from 'z3-solver';
import { GeneratorNode, expandToNode, joinToNode, toString } from 'langium/generate';
import { builtinIntegerTypeNames, builtinNumericTypeNames } from './builtins.js';
import { PromiseLangServices } from './promise-lang-module.js';
import { AstNode, AstUtils, WorkspaceCache } from 'langium';
import { CancellationToken } from 'vscode-languageserver';
import * as ast from './generated/ast.js';

// TODO: put maps, etc into it as private fields
export type Verifiable = {
    // declarations + ssa renamings
    varDecls: Map<string, ast.VariableDeclaration | ast.ParameterDeclaration | ast.AssignmentStmt>;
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
    decl: GeneratorNode;
    constructor: string;
};

type PromiseInline = {
    subject: GeneratorNode;
    args: Map<ast.ReferableDecl, ast.Expression>;
};

const RETURN_VAR = expandToNode`@return@`;

class VerifiableBuilder {

    private readonly vp: VerificationPoint;
    private readonly srv: PromiseLangServices;

    private readonly structDecls: Map<ast.StructDeclaration, StructTypeDeclared> = new Map();
    private readonly fnDecls: Map<ast.Callable, GeneratorNode> = new Map();

    // declaration => last ssa name
    private readonly varSsaNames: Map<ast.VariableDeclaration | ast.ParameterDeclaration, string> = new Map();
    private readonly varNames: Map<string, ast.VariableDeclaration | ast.ParameterDeclaration | ast.AssignmentStmt> = new Map();

    private readonly varDecls: GeneratorNode[] = [];

    private readonly vpStmt;
    private vpReached = false;

    constructor(services: PromiseLangServices, vp: VerificationPoint) {
        this.vpStmt = AstUtils.getContainerOfType(vp.point.node, ast.isStatement);
        this.srv = services;
        this.vp = vp;
    }

    public buildVerifiable(): Verifiable {
        const fn = this.vp.fn;
        if (fn.stmts === 'native')
            return { fn, smtLib: `(assert true)`, varDecls: new Map(), };

        const params = fn.parameters.map(p => this.declareVar(p));

        const rett = this.srv.TypeService.getCallableType(fn).ret;
        if (isErrorTy(rett))
            throw new Error('Function returns an error type');

        const ret = expandToNode`
            (declare-const ${RETURN_VAR} ${this.typeToSmtTy(rett)})
            ${joinToNode((rett.promises ?? []).map(p => this.applyPromise(p, RETURN_VAR),
            {
                prefix: '(assert ',
                suffix: ')',
                separator: '\n',
            }))}
        `;

        const stmts = [];
        for (const stmt of fn.stmts.stmts) {
            if (ast.isDeclaration(stmt))
                continue;

            stmts.push(expandToNode`(assert ${this.stmt(stmt, undefined)})`);

            if (this.vpReached)
                break;
        }

        return {
            varDecls: this.varNames,
            smtLib: toString(
                expandToNode`
                    ${joinToNode([...this.structDecls.values()].map(s => s.decl))}

                    ${joinToNode([...this.fnDecls.values()])}

                    ${joinToNode(params)}

                    ${ret}

                    ${joinToNode(this.varDecls)}

                    ${joinToNode(stmts)}
                `),
            fn,
        };
    }

    private ands(...nodes: GeneratorNode[]): GeneratorNode {
        if (nodes.length === 0)
            throw new Error('no nodes to and together');

        if (nodes.length === 1)
            return nodes[0];

        let s = expandToNode`(and ${nodes[0]} ${nodes[1]})`;
        for (let i = 2; i < nodes.length; i++) {
            s = expandToNode`(and ${s} ${nodes[i]})`;
        }

        return s;
    }

    private vpStatement(/* stmt: ast.Statement */): GeneratorNode {
        this.vpReached = true;

        const subject = this.expr(this.vp.point.node, undefined);

        const asserts = this.vp.promises.map(p =>
            expandToNode`(not ${this.applyPromise(p, subject)})`
        );

        return this.ands(...asserts);
    }

    private stmt(stmt: ast.Statement, promise: PromiseInline | undefined): GeneratorNode {
        if (stmt === this.vpStmt) {
            if (promise)
                throw new Error('verification point can\'t be in promise');

            return this.vpStatement(/* stmt */);
        }

        if (ast.isBlockStmt(stmt)) {
            return this.blockStmt(stmt, promise);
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
            return this.expr(stmt.expr, promise);
        }

        if (ast.isReturnStmt(stmt) && stmt.expr) {
            // throw new Error('return statements should never be reached');
            return expandToNode`(= ${RETURN_VAR} ${this.expr(stmt.expr, promise)})`;
        }

        if (ast.isIfStmt(stmt)) {
            return this.ifStmt(stmt, promise);
        }

        throw new Error(`Unsupported statement type: ${stmt.$type}`);
    }

    private ifStmt(stmt: ast.IfStmt, promise: PromiseInline | undefined): GeneratorNode {
        const cond = this.expr(stmt.condition, promise);

        let s = expandToNode`
                (and ${cond}
                    ${this.stmt(stmt.block, promise)})`;

        if (!this.vpReached && stmt.else) {
            s = expandToNode`
                (or
                    ${s}
                    (and (not ${cond})
                        ${this.stmt(stmt.else, promise)}))`;
        }

        // TODO: SSA: merge variables from both branches

        return s;
    }

    private blockStmt(stmt: ast.BlockStmt, promise: PromiseInline | undefined): GeneratorNode {
        return expandToNode`${joinToNode(stmt.stmts
            .filter(ast.isStatement)
            .map(st => this.stmt(st, promise)))}`;
    }

    private declareVar(stmt: ast.VariableDeclaration | ast.ParameterDeclaration): GeneratorNode {
        const t = this.srv.TypeService.getReferableDeclType(stmt);
        if (isErrorTy(t))
            throw new Error('Error type found in variable declaration');

        // TODO: better name
        const name = `${stmt.name}@${stmt.$cstNode?.range.start.line}_${stmt.$cstNode?.range.start.character}`;
        this.varSsaNames.set(stmt, name);
        this.varNames.set(name, stmt);

        let promises;
        if (t.promises && t.promises.length > 0) {
            const n = expandToNode`${name}`;

            promises = expandToNode`
                    ${joinToNode(t.promises.map(p => this.applyPromise(p, n)), {
                prefix: '(assert ',
                suffix: ')',
                separator: '\n',
            })}`;
        }

        const decl = expandToNode`
            (declare-const ${name} ${this.typeToSmtTy(t)})
            ${promises}`;

        this.varDecls.push(decl);

        if (ast.isVariableDeclaration(stmt)) {
            const rhs = this.expr(stmt.initial, undefined);
            const initialization = expandToNode`
                (=
                    ${name}
                    ${rhs})`;

            return initialization;
        } else {
            // outer scope, no and needed
            return expandToNode``;
        }
    }

    private assignVar(stmt: ast.AssignmentStmt): GeneratorNode {

        const t = this.srv.TypeService.getExpressionType(stmt.left);

        if (isErrorTy(t))
            throw new Error('Error type found in assignment statement');

        if (ast.isElementReferenceExpr(stmt.left) && (ast.isVariableDeclaration(stmt.left.element.ref) || ast.isParameterDeclaration(stmt.left.element.ref))) {
            const oldName = this.varSsaNames.get(stmt.left.element.ref);
            if (!oldName)
                throw new Error('SSA name not found for variable declaration or parameter declaration');

            const rhs = this.expr(stmt.val, undefined);
            const newVarName = `${oldName}$`;

            this.varSsaNames.set(stmt.left.element.ref, newVarName);
            this.varNames.set(newVarName, stmt);

            let promises;
            if (t.promises && t.promises.length > 0) {
                const nv = expandToNode`${newVarName}`;

                promises = expandToNode`${joinToNode(t.promises.map(p => this.applyPromise(p, nv)), {
                    prefix: '(assert ',
                    suffix: ')',
                    separator: '\n',
                })}`;
            }

            const decl = expandToNode`
                (declare-const ${newVarName} ${this.typeToSmtTy(t)})
                ${promises}`;

            this.varDecls.push(decl);

            return expandToNode`
                (=
                    ${newVarName}
                    ${rhs})`;
        }

        // TODO: handle more complex lhs

        throw new Error('Complex left-hand side not yet implemented');
    }

    private applyPromise(p: ast.PromiseAttachment, subject: GeneratorNode): GeneratorNode {
        if (ast.isAnonymPromiseAttachment(p)) {
            // TODO: types...?
            // @ts-expect-error something...
            return this.expr(p.expr, { subject, args: new Map(), });
        } if (ast.isNamedPromiseAttachment(p.attachment)) {

            const a = p.attachment;
            const params = a.promise.ref?.parameters;

            const promise = {
                args: new Map(params ? a.args.map((e, i) => [params[i], e] as const) : []),
                subject,
            };
            return this.expr(p.attachment.promise.ref!.expr, promise);
        }

        throw new Error('unreachable');
    }

    public unaryExprToSmtLib(expr: ast.PrefixUnaryExpr, promise: PromiseInline | undefined): GeneratorNode {
        const innerT = this.srv.TypeService.getExpressionType(expr);
        const inner = this.expr(expr.expr, promise);

        switch (expr.operator) {
            case '~': return expandToNode`(bvnot ${inner})`;
            case '!': return expandToNode`(not ${inner})`;

            case '+': return inner;

            case '-':
                if (this.srv.TypeService.isPrimitiveType(innerT, 'f32', 'f64')) {
                    return expandToNode`(fp.neg ${getFloatRoundingMode()} ${inner})`;
                } else if (this.srv.TypeService.isPrimitiveType(innerT, ...builtinIntegerTypeNames)) {
                    return expandToNode`(bvneg ${inner})`;
                } else
                    throw new Error(`Unsupported type for unary minus: ${typeToString(innerT)}`);

            default:
                const exhaust: never = expr.operator;
                return exhaust;
        }
    }

    public binaryExprToSmtLib(expr: ast.BinaryExpr, promise: PromiseInline | undefined): GeneratorNode {
        const l = this.expr(expr.left, promise);
        const r = this.expr(expr.right, promise);

        const t = this.srv.TypeService.getExpressionType(expr);

        // TODO: signed / unsigned for integer types
        // bvule: unsigned less or equal
        // bvult: unsigned less than
        // bvuge: unsigned greater or equal
        // bvugt: unsigned greater than
        // bvsle: signed less or equal
        // bvslt: signed less than
        // bvsge: signed greater or equal
        // bvsgt: signed greater than
        //
        // bvudiv: unsigned division
        // bvsdiv: signed division
        // bvurem: unsigned remainder
        // bvsrem: signed remainder
        // bvsmod: signed modulo
        // bvshl: shift left
        // bvlshr: unsigned (logical) shift right
        // bvashr: signed (arithmetical) shift right

        switch (expr.operator) {
            case '+':
                if (this.srv.TypeService.isPrimitiveType(t, 'f32', 'f64')) {
                    return expandToNode`(fp.add ${getFloatRoundingMode()} ${l} ${r})`;
                } else if (this.srv.TypeService.isPrimitiveType(t, ...builtinIntegerTypeNames)) {
                    return expandToNode`(bvadd ${l} ${r})`;
                } else
                    throw new Error(`Unsupported type for plus: ${typeToString(t)}`);

            case '-':
                if (this.srv.TypeService.isPrimitiveType(t, 'f32', 'f64')) {
                    return expandToNode`(fp.sub ${getFloatRoundingMode()} ${l} ${r})`;
                } else if (this.srv.TypeService.isPrimitiveType(t, ...builtinIntegerTypeNames)) {
                    return expandToNode`(bvsub ${l} ${r})`;
                } else
                    throw new Error(`Unsupported type for minus: ${typeToString(t)}`);

            case '*':
                if (this.srv.TypeService.isPrimitiveType(t, 'f32', 'f64')) {
                    return expandToNode`(fp.mul ${getFloatRoundingMode()} ${l} ${r})`;
                } else if (this.srv.TypeService.isPrimitiveType(t, ...builtinIntegerTypeNames)) {
                    return expandToNode`(bvmul ${l} ${r})`;
                } else
                    throw new Error(`Unsupported type for multiplication: ${typeToString(t)}`);

            case '/':
                if (this.srv.TypeService.isPrimitiveType(t, 'f32', 'f64')) {
                    return expandToNode`(fp.div ${getFloatRoundingMode()} ${l} ${r})`;
                } else if (this.srv.TypeService.isPrimitiveType(t, ...builtinIntegerTypeNames)) {
                    return expandToNode`(bvsdiv ${l} ${r})`;
                } else
                    throw new Error(`Unsupported type for division: ${typeToString(t)}`);

            case '!=': return expandToNode`(not (= ${l} ${r}))`;
            case '==': return expandToNode`(= ${l} ${r})`;

            case '&&': return expandToNode`(and ${l} ${r})`;
            case '||': return expandToNode`(or ${l} ${r})`;

            // TODO: int (signed / unsigned) / float / char
            case '<': return expandToNode`(< ${l} ${r})`;
            case '>': return expandToNode`(> ${l} ${r})`;
            case '<=': return expandToNode`(<= ${l} ${r})`;
            case '>=': return expandToNode`(>= ${l} ${r})`;

            case '^': return expandToNode`(^ ${l} ${r})`;
            case '%': return expandToNode`(% ${l} ${r})`;

            case '|': return expandToNode`(bvor ${l} ${r})`;
            case '&': return expandToNode`(bvand ${l} ${r})`;

            // signed / unsigned
            case '<<': return expandToNode`(bvshift ${l} ${r})`;
            case '>>': return expandToNode`(bvshift ${l} ${r})`;

            default:
                const exhaust: never = expr.operator;
                return exhaust;
        }
    }

    public literalExprToSmtLib(expr: ast.Literal, promise: PromiseInline | undefined): GeneratorNode {
        if (ast.isIntLiteral(expr)) {
            const num = this.srv.ConstEvaluator.evaluateLiteral(expr).val;
            const t = this.srv.TypeService.getExpressionType(expr);

            const bits = getIntTypeBits(t.ref.name);

            return expandToNode`(_ bv${num} ${bits})`;
        }

        if (ast.isBooleanLiteral(expr)) {
            return expandToNode`(${expr.val ? 'true' : 'false'})`;
        }

        if (ast.isCharLiteral(expr)) {
            return expandToNode`(_ Char ${parseCharLit(expr).binary[0]})`;
        }

        if (ast.isFloatLiteral(expr)) {
            const num = this.srv.ConstEvaluator.evaluateLiteral(expr);

            if (num.type === 'f32')
                return expandToNode`((_ to_fp 8 24) RNE ${num.whole}.${num.frac})`;
            else
                return expandToNode`((_ to_fp 11 53) RNE ${num.whole}.${num.frac})`;
        }

        if (ast.isStructLiteral(expr)) {
            if (!expr.ty.ref)
                throw new Error('struct literal type not found');

            // surrounding it with parentheses would result in: invalid function application, arguments missing
            if (expr.ty.ref.name === 'unit')
                return expandToNode`mk-unit`;

            const constructor = this.structDecls.get(expr.ty.ref)?.constructor ?? null;

            if (constructor === null)
                throw new Error(`struct literal type not declared: ${expr.ty.ref.name}`);

            const members = expr.members.map(m => this.expr(m.value, promise));

            return expandToNode`
                (${constructor}
                    ${joinToNode(members)})`;
        }

        // TODO: ArrayLiteral
        // TODO: StringLiteral

        throw new Error(`Unsupported literal type: ${expr.$type}`);
    }

    public arraySizeExprToSmtLib(expr: ast.ArraySizeExpression, promise: PromiseInline | undefined): GeneratorNode {
        const num = this.srv.ConstEvaluator.evaluateArraySizeExpression(expr)?.val;
        if (num)
            return expandToNode`(_ bv${getSizeTypeBits()} ${num})`;

        return this.expr(expr, promise);
    }

    public expr(expr: ast.Expression, promise: PromiseInline | undefined): GeneratorNode {

        if (ast.isPrefixUnaryExpr(expr)) {
            return this.unaryExprToSmtLib(expr, promise);
        }

        if (ast.isBinaryExpr(expr)) {
            return this.binaryExprToSmtLib(expr, promise);
        }

        if (ast.isArraySizeExpression(expr)) {
            return this.arraySizeExprToSmtLib(expr, promise);
        }

        if (ast.isLiteral(expr)) {
            return this.literalExprToSmtLib(expr, promise);
        }

        if (ast.isPromiseSubjectReference(expr)) {
            if (!promise)
                throw new Error('Promise subject reference without a promise');

            return promise.subject;
        }

        if (ast.isElementReferenceExpr(expr)) {
            return this.elementReferenceExpr(expr, promise);
        }

        if (ast.isPostfixExpr(expr)) {
            return this.postFixExpr(expr, promise);
        }

        if (ast.isPromiseCheckExpr(expr)) {
            return this.promiseCheckExpr(expr, promise);
        }

        throw new Error(`Unsupported expression type: ${expr.$type}`);
    }

    private elementReferenceExpr(expr: ast.ElementReferenceExpr, promise: PromiseInline | undefined): GeneratorNode {
        const ref = expr.element.ref;

        if (!ref)
            throw new Error('element reference without a referable declaration');

        if (ast.isStructMemberDeclaration(ref)) {
            throw new Error('struct member references are handled in postfix expressions, not here');
        }

        if (ast.isCallable(ref)) {
            return this.fnDecls.get(ref) ?? expandToNode`${this.declareFn(ref)}`;
        }

        const p = promise?.args.get(ref);
        if (p)
            return this.expr(p, promise)

        const v = this.varSsaNames.get(ref);
        if (v)
            return expandToNode`${v}`;

        throw new Error('element reference without a variable or promise argument');
    }

    private postFixExpr(expr: ast.PostfixExpr, promise: PromiseInline | undefined): GeneratorNode {
        if (ast.isMemberAccessSuffix(expr.suffix)) {
            if (!expr.suffix.member.ref)
                throw new Error('member access suffix without a referable declaration');

            const left = this.expr(expr.left, promise);

            return expandToNode`(${expr.suffix.member.ref.name} ${left})`;
        }

        throw new Error(`Unsupported postfix expression type: ${expr.suffix.$type}`);
    }

    private promiseCheckExpr(expr: ast.PromiseCheckExpr, promise: PromiseInline | undefined): GeneratorNode {
        const v = this.expr(expr.var, promise);
        const ps = expr.promises.map(p => this.applyPromise(p, v));
        return this.ands(...ps);
    }

    private primitiveTypeToSmtTy(t: PrimitiveType): GeneratorNode {

        switch (t.ref.name) {
            case 'unit': return expandToNode``; // TODO: unit?

            case 'bool': return expandToNode`Bool`; break;
            case 'char': return expandToNode`Unicode`; break;

            case 'f32': return expandToNode`Float32`; break;
            case 'f64': return expandToNode`Float64`; break;

            case 'u8':
            case 'i8': return expandToNode`(_ BitVec 8)`; break;

            case 'u16':
            case 'i16': return expandToNode`(_ BitVec 16)`; break;

            case 'u32':
            case 'i32': return expandToNode`(_ BitVec 32)`; break;

            case 'u64':
            case 'i64': return expandToNode`(_ BitVec 64)`; break;

            case 'u128':
            case 'i128': return expandToNode`(_ BitVec 128)`; break;

            case 'usize': return expandToNode`(_ BitVec ${getSizeTypeBits()})`; break;
            case 'isize': return expandToNode`(_ BitVec ${getSizeTypeBits()})`; break;

            default:
                const exhaust: never = t.ref.name;
                return exhaust;
        }
    }

    private typeToSmtTy(t: Type): GeneratorNode {
        if (isErrorTy(t))
            throw new Error('cannot convert error type to smt type');

        if (isFunctionTy(t))
            throw new Error('function types are not supported for verification yet');

        if (isArrayTy(t))
            throw new Error('array types are not supported for verification yet');

        if (this.srv.TypeService.isPrimitiveType(t))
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

        return expandToNode`${tName}`;
    }

    // private declarePromiseAsFn(p: ast.PromiseAttachment): GeneratorNode {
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
            expandToNode`(${m.name} ${this.typeToSmtTy(this.srv.TypeService.getReferableDeclType(m))})`
        );

        const constructor = `mk-${name.toLowerCase()}`;

        const decl = expandToNode`
            (declare-datatypes () ((${name}
                (${constructor}
                    ${joinToNode(members)}))))`;

        return {
            constructor,
            decl,
            name,
        };
    }

    private declareFn(ref: ast.Callable): string {
        const params = ref.parameters
            .map(p => this.typeToSmtTy(this.srv.TypeService.getReferableDeclType(p)));

        const ret = this.typeToSmtTy(
            ast.isFunctionDefinition(ref) ?
                (ref.returnTy ? this.srv.TypeService.getTySpecType(ref.returnTy) : this.srv.TypeService.builtins.all.unit) :
                this.srv.TypeService.builtins.all.bool
        );

        this.fnDecls.set(ref, expandToNode`(declare-fun ${ref.name} (${params.join('')}) ${ret})`);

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
                const node = verifiable.varDecls.get(name);
                if (!node)
                    continue;

                const realName = ast.isAssignmentStmt(node) ?
                    (ast.isElementReferenceExpr(node.left) ? node.left.element.ref?.name : undefined) :
                    node.name;

                if (!realName)
                    throw new Error(`Couldn't determine real name for ${name}`);

                const formatted = JSON.stringify(parsed, (_k, v) => typeof v === 'bigint' ? v.toString() : v);
                counterExampleTrace.push({
                    explanation: `Counterexample for ${realName}, value: ${formatted}`,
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

    private parseZ3Value<N extends string>(ctx: Context<N>, value: FuncInterp<N> | Expr<N>): ParsedZ3Value {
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
                throw new Error(`Struct declaration not found for datatype: ${dt.sort.name().toString()}`);

            for (let i = 0; i < numFields; i++) {
                obj[structDecl.members[i].name] = this.parseZ3Value(ctx, dt.arg(i));
            }

            return obj;
        }

        throw new Error(`Unsupported Z3 type for: ${value}`);
    }
}

export class CachedVerificationService implements VerificationService {

    private readonly uncached: UncachedVerificationService;

    private readonly execCache: WorkspaceCache<Verifiable, Map<ExecuteVerifiableOptions | null, VerificationResult>>;
    private readonly vpCache: WorkspaceCache<ast.FunctionDefinition, VerificationPoint[]>;
    private readonly verifiableCache: WorkspaceCache<VerificationPoint, Verifiable>;

    constructor(services: PromiseLangServices) {
        this.verifiableCache = new WorkspaceCache(services.shared);
        this.uncached = new UncachedVerificationService(services);
        this.execCache = new WorkspaceCache(services.shared);
        this.vpCache = new WorkspaceCache(services.shared);
    }

    getVerificationPoints(fn: ast.FunctionDefinition) {
        return this.vpCache.get(fn, () => this.uncached.getVerificationPoints(fn));
    }

    buildVerifiable(vp: VerificationPoint) {
        return this.verifiableCache.get(vp, () => this.uncached.buildVerifiable(vp));
    }

    async executeVerifiable(ver: Verifiable, options?: ExecuteVerifiableOptions) {
        const u = options ?? null;

        const map = this.execCache.get(ver, () => new Map());

        const res = map.get(u);
        if (res)
            return res;

        const resn = await this.uncached.executeVerifiable(ver, options);
        map.set(u, resn);
        return resn;
    }
}
