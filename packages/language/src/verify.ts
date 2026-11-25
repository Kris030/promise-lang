import { BuiltinIntegerTypeNames, BuiltinNumericTypeNames, BuiltinSignedIntegerTypeNames, builtinFloatTypeNames, builtinIntegerTypeNames, builtinNumericTypeNames, builtinSignedIntegerTypeNames } from './builtins.js';
import { ArrayType, ErrorType, isArrayTy, isErrorTy, isFunctionTy, isStructTy, PrimitiveType, StructType, Type, typesCompatible, typeToString } from './types.js';
import { CheckSatResult, Context, DatatypeExpr, Expr, FuncInterp, Model, Solver, Z3_sort_kind, init as Z3init, } from 'z3-solver';
import { GeneratorNode, expandToNode, joinToNode, toString as langiumGenerate } from 'langium/generate';
import { getFloatRoundingMode, getIntTypeBits, getIntTypeRange, getSizeTypeBits, isSignedIntegerTypeName, parseCharLit } from './utils.js';
import { PromiseLangServices } from './promise-lang-module.js';
import { AstNode, AstUtils, WorkspaceCache } from 'langium';
import { CancellationToken } from 'vscode-languageserver';
import * as ast from './generated/ast.js';

const FLOAT32_BITS = '8 24';
const FLOAT64_BITS = '11 53';

// for debug console
const generate = langiumGenerate;

type Flow = {
    flowKind: 'if' | 'while';
    cond: GeneratorNode;
    body?: GeneratorNode | Flow;
};

const isFlow = (x: object): x is Flow => 'flowKind' in x && 'cond' in x;

export type Verifiable = {
    // declarations + ssa renamings
    varDecls: Map<string, ast.VariableDeclaration | ast.ParameterDeclaration | ast.AssignmentStmt>;

    structDecls: Map<string, ast.StructDeclaration>;

    fn: ast.FunctionDefinition;
    smtLib: string;
};

export type VerificationPoint = {
    fn: ast.FunctionDefinition;

    point: (
        { t: 'binary'; node: ast.BinaryExpr['left'] | ast.BinaryExpr['right']; } |
        { t: 'assign'; node: NonNullable<ast.AssignmentStmt['val']>; } |
        { t: 'return'; node: NonNullable<ast.ReturnStmt['expr']>; } |
        { t: 'param'; node: ast.CallExprSuffix['args'][number]; } |
        { t: 'index'; node: ast.IndexExprSuffix['idx']; } |
        { t: 'cast'; node: ast.CastExpr['expr']; } |
        { t: 'assert'; node: ast.AssertStmt['expr']; } |
        { t: 'binary-both', node: ast.BinaryExpr; }
    );

    promises: (ast.PromiseAttachment | GeneratedPromiseAttachment)[];
};

export type GeneratedPromiseAttachment = {
    kind: 'index-in-range';
    array: ast.Expression;
    size?: number;
} | {
    kind: 'div-by-zero';
    type: BuiltinNumericTypeNames;
} | {
    kind: 'cast-in-range';
    range: [number, number] | [bigint, bigint];
} | {
    kind: 'no-overflow';
    type: BuiltinIntegerTypeNames;
    e: ast.BinaryExpr;
} | {
    kind: 'assert';
} | {
    // a.b = ...; when a's struct decl has promise
    kind: 'assign-promise-on-parent',
    path: ({ member: ast.StructMemberDeclaration; } | { idx: ast.Expression; })[];
    original: VerificationPoint['promises'][number];
    replaceRefs?: ast.ElementReferenceExpr[];
    stmt: ast.AssignmentStmt;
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
        }[];
    })
);

export interface VerificationService {
    getVerificationPoints(fn: ast.FunctionDefinition): VerificationPoint[];
    buildVerifiable(vp: VerificationPoint, options?: BuildVerifiableOptions): Promise<Verifiable>;
    executeVerifiable(ver: Verifiable, options?: ExecuteVerifiableOptions): Promise<VerificationResult>;
}

export type BuildVerifiableOptions = {
    simplify?: boolean;
};

export type ExecuteVerifiableOptions = {
    cancelToken?: CancellationToken;
    timeout?: number;
};

type ImmVP = Omit<VerificationPoint, 'fn'>;

class VerificationPointBuilder {

    private readonly srv: PromiseLangServices;
    private readonly fn: ast.FunctionDefinition;

    constructor(services: PromiseLangServices, fn: ast.FunctionDefinition) {
        this.srv = services;
        this.fn = fn;
    }

    private getVP4CallExprSuffix(e: ast.CallExprSuffix): ImmVP[] {
        const t = this.srv.TypeService.getExpressionType(e.$container.left);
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
        const t = this.srv.TypeService.getExpressionType(e.$container.left);

        if (!isArrayTy(t))
            return [];

        return [{
            point: { t: 'index', node: e.idx, },
            promises: [{
                kind: 'index-in-range',
                array: e.$container.left,
                size: t.size,
            }],
        }];
    }

    private getVP4BinaryExpr(e: ast.BinaryExpr): ImmVP[] | null {
        const rtype = this.srv.TypeService.getExpressionType(e.right);

        if (['%', '/'].includes(e.operator) && this.srv.TypeService.isPrimitiveType(rtype, ...builtinNumericTypeNames)) {
            return [{
                point: { t: 'binary', node: e.right, },
                promises: [{ kind: 'div-by-zero', type: rtype.ref.name, }],
            }];
        }

        if (['+', '-', '*'].includes(e.operator) && this.srv.TypeService.isPrimitiveType(rtype, ...builtinIntegerTypeNames)) {
            return [{
                point: { t: 'binary-both', node: e, },
                promises: [{ kind: 'no-overflow', type: rtype.ref.name, e, }],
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

        const t = this.srv.TypeService.getReferableDeclType(e);

        if (!isErrorTy(t) && t.promises) {
            return [{
                point: { t: 'assign', node: e.initial, },
                promises: t.promises,
            }];
        }

        return [];
    }

    private getVP4AssignmentStmt(stmt: ast.AssignmentStmt): ImmVP[] {
        const ps: ImmVP[] = [];

        const t = this.srv.TypeService.getExpressionType(stmt.left);

        if (!isErrorTy(t) && t.promises) {
            const memAccSuffix = ast.isPostfixExpr(stmt.left) && ast.isMemberAccessSuffix(stmt.left.suffix);

            if (!memAccSuffix) {
                ps.push({
                    point: { t: 'assign', node: stmt.val, },
                    promises: t.promises,
                });
            } else {
                const sty = this.srv.TypeService.getExpressionType(stmt.left);
                if (isStructTy(sty)) {
                    const nonSelfRefs = [
                        ...(t.promises ?? []).filter(p =>
                            AstUtils.streamAllContents(p)
                                .filter(ast.isElementReferenceExpr)
                                .map(r => r.element.ref)
                                .filter(ast.isStructMemberDeclaration)
                                .isEmpty()
                        ),
                    ];

                    if (nonSelfRefs.length !== 0) {
                        ps.push({
                            point: { t: 'assign', node: stmt.val, },

                            // only non self referential ones
                            promises: nonSelfRefs,
                        });
                    }
                }
            }
        }

        const path: (GeneratedPromiseAttachment & { kind: 'assign-promise-on-parent' })['path'] = [];
        let v: ast.Expression = stmt.left;
        while (true) {
            if (ast.isElementReferenceExpr(v)) {
                const eref = v.element.ref;

                if (ast.isVariableDeclaration(eref) || ast.isParameterDeclaration(eref)) {
                    break;
                } else if (ast.isStructMemberDeclaration(eref))
                    throw new Error(`Can't directly refer to struct member ${eref.$container.name}.${eref.name}`);
                else // TODO: callable
                    throw new Error(`Callable???`);
            } else if (ast.isPostfixExpr(v)) {
                if (ast.isMemberAccessSuffix(v.suffix)) {
                    if (!v.suffix.member.ref)
                        throw new Error('???');

                    path.push({ member: v.suffix.member.ref, });
                } else if (ast.isIndexExprSuffix(v.suffix)) {
                    path.push({ idx: v.suffix.idx, });
                } else
                    throw new Error('Other suffixes not implemented, error to avoid infinite loop');
                v = v.left;
            } else
                throw new Error('Impossible left hand side');

            const t = this.srv.TypeService.getExpressionType(v);
            if (isErrorTy(t))
                break;

            if (t.promises) {
                ps.push({
                    point: { t: 'assign', node: stmt.val, },
                    promises: t.promises.map(original => ({
                        kind: 'assign-promise-on-parent',
                        path: [...path],
                        original,
                        stmt,
                    })),
                });
            }

            if (!isStructTy(t))
                continue;

            const promises: GeneratedPromiseAttachment[] =
                t.ref.members.flatMap(m => m.ty.promises.map(p => p.attachment))
                    .flatMap(p => {
                        const selfRefs = [
                            ...AstUtils.streamAllContents(p)
                                .filter(ast.isElementReferenceExpr)
                                .filter(r => ast.isStructMemberDeclaration(r.element.ref))
                                .filter(r => t.ref.members.includes(r.element.ref as ast.StructMemberDeclaration)),
                        ];

                        if (selfRefs.length === 0)
                            return [];

                        return [{
                            kind: 'assign-promise-on-parent',
                            original: p.$container,
                            replaceRefs: selfRefs,
                            path: [...path],
                            stmt,
                        } satisfies GeneratedPromiseAttachment];
                    });

            if (promises.length === 0)
                continue;

            ps.push({
                point: { t: 'assign', node: stmt.val, },
                promises,
            });
        }

        return ps;
    }

    private getVP4StructLiteralMember(e: ast.StructLiteralMember): ImmVP[] {
        if (!e.member.ref)
            return [];

        const t = this.srv.TypeService.getReferableDeclType(e.member.ref);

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

        const t = (this.srv.TypeService.getExpressionType(e.$container) as ArrayType).elem;

        if (!isErrorTy(t) && t.promises) {
            return [{
                point: { t: 'assign', node: e, },
                promises: t.promises,
            }];
        }
        return [];
    }

    private getVP4CastExpr(e: ast.CastExpr): ImmVP[] {
        const fromT = this.srv.TypeService.getExpressionType(e.expr);
        const toT = this.srv.TypeService.getTySpecType(e.to);

        if (!this.srv.TypeService.canCast(fromT, toT))
            return [];

        // guaranteed by canCast
        const to = (toT as PrimitiveType).ref.name;

        let range: [number, number] | [bigint, bigint];
        switch (to) {
            case 'u8':
            case 'u16':
            case 'u32':
            case 'u64':
            case 'u128':
            case 'usize':
            case 'i8':
            case 'i16':
            case 'i32':
            case 'i64':
            case 'i128':
            case 'isize':
                range = getIntTypeRange(to);
                break;

            case 'f32':
                const FLOAT32_MAX = 3.4028234663852886e+38;
                range = [-FLOAT32_MAX, FLOAT32_MAX];
                break;

            case 'f64':
                const FLOAT64_MAX = Number.MAX_VALUE;
                range = [-FLOAT64_MAX, FLOAT64_MAX];
                break;

            case 'unit':
            case 'bool':
                throw new Error(`Casting to ${to} is not supported`);

            case 'char':
                // 32 bit integer
                range = [0n, 0xFFFFFFFFn];
                break;

            default:
                const exhaust: never = to;
                return exhaust;
        }

        return [{
            point: { t: 'cast', node: e.expr, },
            promises: [{
                kind: 'cast-in-range',
                range,
            }],
        }];
    }

    private getVP4AssertStmt(a: ast.AssertStmt): ImmVP[] {
        return [{
            point: {
                t: 'assert',
                node: a.expr,
            },
            promises: [{
                kind: 'assert',
            }],
        }];
    }

    private getVP4AstNode(n: AstNode, fn: ast.FunctionDefinition): ImmVP[] {
        if (ast.isCallExprSuffix(n))
            return this.getVP4CallExprSuffix(n);

        if (ast.isIndexExprSuffix(n))
            return this.getVP4IndexExprSuffix(n);

        if (ast.isReturnStmt(n))
            return this.getVP4ReturnStmt(n, fn);

        if (ast.isVariableDeclaration(n))
            return this.getVP4VariableDeclaration(n);

        if (ast.isAssignmentStmt(n))
            return this.getVP4AssignmentStmt(n);

        if (ast.isStructLiteralMember(n))
            return this.getVP4StructLiteralMember(n);

        if (ast.isCastExpr(n))
            return this.getVP4CastExpr(n);

        if (ast.isExpression(n))
            return this.getVP4Expression(n);

        if (ast.isAssertStmt(n)) {
            return this.getVP4AssertStmt(n);
        }

        return [];
    }

    public getVerificationPoints(): VerificationPoint[] {

        const fn = this.fn;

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
    memberRefHint: ast.Expression | GeneratorNode | undefined;
    args: Map<ast.ReferableDecl, ast.Expression>;
    subject: GeneratorNode;
};

type GenSatSign = 's' | 'u';
type GenSatOp = '+' | '-' | '*';
type GenSatKey = `${GenSatSign}${GenSatOp}`;

// TODO: smt lib 3 dependent types...?
const SAT_BUILTIN_PREFIX = '@@';
const getSaturatingOpImpl = (oop: GenSatKey, t: BuiltinIntegerTypeNames) => {
    const s = oop[0] as GenSatSign;
    const op = oop[1] as GenSatOp;

    const bits = getIntTypeBits(t);

    const signed = s === 's';
    const ext_bits = op === '*' ? bits : 1;
    const ext = signed ? 'sign' : 'zero';
    const bvop = ({
        '+': 'add',
        '-': 'sub',
        '*': 'mul',
    } as const)[op];

    const [minN, maxN] = getIntTypeRange(t);
    const min = minN < 0n ? `(bvneg (_ bv${-minN} ${bits + 1}))` : `(_ bv${minN} ${bits + 1})`;
    const max = `(_ bv${maxN} ${bits + 1})`;

    const res = expandToNode`(bv${bvop} ((_ ${ext}_extend ${ext_bits}) a) ((_ ${ext}_extend ${ext_bits}) b))`;

    return expandToNode`
            (define-fun ${SAT_BUILTIN_PREFIX}${s}${op}${bits}
                ((a (_ BitVec ${bits})) (b (_ BitVec ${bits}))) (_ BitVec ${bits})
                    (let (
                        (min ${min})
                        (max ${max})
                        (res ${res})
                    )

                    (ite
                        (bv${s}le res min)

                        ((_ extract ${bits - 1} 0) min)

                        (ite
                            (bv${s}ge res max)

                            ((_ extract ${bits - 1} 0) max)
                            ((_ extract ${bits - 1} 0) res)))))`;
};

class VerifiableBuilder {

    private readonly vp: VerificationPoint;
    private readonly srv: PromiseLangServices;

    private readonly structDecls: Map<ast.StructDeclaration, StructTypeDeclared> = new Map();

    private readonly fnDecls: [ast.Callable, GeneratorNode][] = [];
    private readonly fnNamesLatest: Map<ast.Callable, string> = new Map();

    // declaration => last ssa name
    private readonly varToLatestSsaName: Map<ast.VariableDeclaration | ast.ParameterDeclaration, string> = new Map();
    private readonly ssaNamesToVars: Map<string, ast.VariableDeclaration | ast.ParameterDeclaration | ast.AssignmentStmt> = new Map();
    private readonly ssaNameIdx: Map<ast.VariableDeclaration | ast.ParameterDeclaration, number> = new Map();
    private readonly ssaScopeStack: Map<ast.VariableDeclaration | ast.ParameterDeclaration, string>[] = [new Map()];

    private readonly varDecls: GeneratorNode[] = [];

    private readonly vpStmt;
    private vpReached = false;

    // private readonly options: Required<BuildVerifiableOptions>;

    private readonly genSaturatingOps: Map<GenSatKey, Set<BuiltinIntegerTypeNames>> = new Map();

    constructor(services: PromiseLangServices, vp: VerificationPoint, options: Required<BuildVerifiableOptions>) {
        this.vpStmt = AstUtils.getContainerOfType(vp.point.node, ast.isStatement);
        // this.options = options;
        void options;
        this.srv = services;
        this.vp = vp;
    }

    public buildVerifiable(): Verifiable {
        const fn = this.vp.fn;
        if (fn.stmts === 'native') {
            return {
                smtLib: `(assert true)`,
                structDecls: new Map(),
                varDecls: new Map(),
                fn,
            };
        }

        const params = fn.parameters.map(p => this.declareVar(p));

        let body = this.stmt(fn.stmts);
        if (!body) {
            body = expandToNode`
            ; empty body
            true`;
        } else if (isFlow(body))
            throw new Error('Function body can\'t produce flow');

        const genSat = [...this.genSaturatingOps.entries()]
            .flatMap(([op, bits]) =>
                [...bits]
                    .flatMap(b => getSaturatingOpImpl(op, b)));

        const gen = expandToNode`
            ; [PromiseLang] verifiable for ${this.vp.fn.name}
            (set-info :smt-lib-version 2.7)
            (set-info :source |PromiseLang verifiable for ${this.vp.fn.name}|)
            ; TODO: (set-info :license |MIT License|)
            (set-info :category industrial)
            (set-info :status unknown)

            (set-option :produce-models true)

            ; saturating op implementations
            ${joinToNode(genSat, { appendNewLineIfNotEmpty: true, })}

            ; struct declarations
            ${joinToNode([...this.structDecls.values()].map(s => s.decl), { appendNewLineIfNotEmpty: true, })}

            ; function declarations
            ${joinToNode(this.fnDecls.map(([, d]) => d), { appendNewLineIfNotEmpty: true, })}

            ; parameter declarations
            ${joinToNode(params, { appendNewLineIfNotEmpty: true, })}

            ; variable declarations (including SSA renamings)
            ${joinToNode(this.varDecls, { appendNewLineIfNotEmpty: true, })}

            ; function body
            (assert
                ${body})
        `;

        const structDecls = new Map(
            [...this.structDecls.entries()]
                .map(([k, v]) => [v.name, k])
        );

        return {
            varDecls: this.ssaNamesToVars,
            smtLib: generate(gen),
            structDecls,
            fn,
        };
    }

    private ands(nodes: GeneratorNode[], op: 'and' | 'or' = 'and', headerComment?: string): GeneratorNode {
        if (nodes.length === 0)
            throw new Error('no nodes to and together');

        if (headerComment)
            headerComment = `; ${headerComment}`

        if (nodes.length === 1) {
            return expandToNode`
                ${headerComment}
                ${nodes[0]}`;
        }

        if (headerComment)
            headerComment = ` ${headerComment}`;

        let s = expandToNode`
            (${op}${nodes.length === 2 ? headerComment : undefined}
                ${nodes[0]}
                ${nodes[1]})`;

        for (let i = 2; i < nodes.length; i++) {
            const last = i === nodes.length - 1;

            s = expandToNode`
                (${op}${last ? headerComment : undefined}
                ${s}
                ${nodes[i]})`;
        }

        return s;
    }

    private vpStatement(): GeneratorNode {
        this.vpReached = true;

        const subject = this.expr(this.vp.point.node, undefined);
        const st = this.srv.TypeService.getExpressionType(this.vp.point.node);

        const asserts = this.vp.promises.map(p =>
            expandToNode`
                (not
                    ${this.applyPromise(p, subject, st, this.vp.point.node)})`
        );

        return expandToNode`
            ; verification point promise assertions
            ${this.ands(asserts, 'or')}`;
    }

    private stmt(stmt: ast.Statement): GeneratorNode | Flow | undefined {

        if (stmt === this.vpStmt) {
            return this.vpStatement();
        }

        if (ast.isBlockStmt(stmt)) {
            return this.blockStmt(stmt);
        }

        if (ast.isAssignmentStmt(stmt)) {
            return this.assign(stmt);
        }

        if (ast.isVariableDeclaration(stmt)) {
            return this.declareVar(stmt);
        }

        if (ast.isIfStmt(stmt)) {
            return this.ifStmt(stmt);
        }

        if (ast.isWhileLoopStmt(stmt)) {
            return this.whileStmt(stmt);
        }

        if (ast.isLoopStmt(stmt)) {
            return this.loopStmt(stmt);
        }

        if (ast.isExpressionStmt(stmt) || ast.isReturnStmt(stmt) ||
            ast.isBreakStmt(stmt) || ast.isContinueStmt(stmt) ||
            ast.isAssertStmt(stmt)) {
            return undefined;
        }

        throw new Error(`Unsupported statement type: ${stmt.$type}`);
    }

    whileStmt(stmt: ast.WhileLoopStmt): GeneratorNode | Flow | undefined {

        const usedVariables = new Set(AstUtils.streamAllContents(stmt.block)
            .filter(ast.isAssignmentStmt)
            .map(a => findLeftMostVar(a)));

        // rename all variables to discard any previous information about them
        // (for both the loop body and the statements after)
        for (const v of usedVariables) {
            this.declareVar(v, true);
        }

        const cond = this.expr(stmt.condition, undefined);

        // vp in body
        if (AstUtils.streamAllContents(stmt.block).find(s => s === this.vpStmt)) {
            const body = this.blockStmt(stmt.block);

            if (this.vpReached) {
                return expandToNode`
                (and ; while

                    ; condition
                    ${cond}

                    ; while body
                    ${body})`;
            }
        }

        const hasBreak = AstUtils.streamAllContents(stmt.block)
            .filter(ast.isBreakStmt)
            .filter(b => b.label?.ref === undefined || b.label.ref.$container === stmt)
            .count() !== 0;

        if (hasBreak)
            return undefined;

        return { flowKind: 'while', cond, };
    }

    loopStmt(stmt: ast.LoopStmt): GeneratorNode | Flow | undefined {

        const usedVariables = AstUtils.streamAllContents(stmt.block)
            .filter(ast.isAssignmentStmt)
            .map(a => findLeftMostVar(a));

        // rename all variables to discard any previous information about them
        // (for both the loop body and the statements after)
        for (const v of new Set(usedVariables)) {
            this.declareVar(v, true);
        }

        // this.ssaScopeStack.push(new Map());
        const body = this.blockStmt(stmt.block);
        // const usedVariables = this.ssaScopeStack.pop()!.keys();

        // vp in body
        if (this.vpReached) {
            return expandToNode`
                ; loop (no condition)
                ; body
                ${body}`;
        }

        return body;
    }

    private ifStmt(stmt: ast.IfStmt): GeneratorNode | Flow | undefined {
        const vpInBody = AstUtils.streamAllContents(stmt.block).find(s => s === this.vpStmt) !== undefined;
        const vpInElse = stmt.else !== undefined && AstUtils.streamAllContents(stmt.else).find(s => s === this.vpStmt) !== undefined;

        // in body
        const [hasReturnInTruePath, hasReturnInFalsePath] = [stmt.block, stmt.else].map(b => b ?
            AstUtils.streamAllContents(b)
                .filter(ast.isReturnStmt)
                .find(ret => { // not inside other more control flow
                    const c = AstUtils.getContainerOfType(ret, c => ast.isIfStmt(c) || ast.isWhileLoopStmt(c) || ast.isLoopStmt(c));
                    return ast.isIfStmt(c) && c === stmt;
                }) !== undefined : false);

        // both branches return, we the statement has no effect the the rest of the program
        if (hasReturnInTruePath && hasReturnInFalsePath && !(vpInBody || vpInElse))
            return undefined;

        const cond = this.expr(stmt.condition, undefined);
        if (!vpInBody && !vpInElse && (hasReturnInTruePath || hasReturnInFalsePath)) {
            const c = hasReturnInTruePath ? cond : expandToNode`(not ${cond})`;

            const blockRan = hasReturnInTruePath ? stmt.else : stmt.block;
            const body = blockRan !== undefined ? this.stmt(blockRan) : undefined;

            return { flowKind: 'if', cond: c, body, };
        }

        let s;

        // save ssa before branching
        const ssaBefore = new Map(this.varToLatestSsaName);

        // push the ssa scope stack for the true path
        this.ssaScopeStack.push(new Map());
        const truePath = this.blockStmt(stmt.block);
        const truePathSsaStack = this.ssaScopeStack.pop()!;

        let falsePathSsaStack;
        if (!this.vpReached && stmt.else) {
            this.ssaScopeStack.push(new Map());
            const falsePath = this.stmt(stmt.else);
            falsePathSsaStack = this.ssaScopeStack.pop()!;

            if (!truePath && !falsePath)
                return undefined;

            // we don't need the true path
            if (this.vpReached)
                return expandToNode`
                    (and ; if false path (true path skipped)
                        ; inverted condition
                        (not ${cond})

                        ${falsePath})`;

            s = expandToNode`
                (or ; if else

                    ; true path
                    (and
                        ; condition
                        ${cond}

                        ${truePath})

                    ; alternative path
                    (and
                        ; inverted condition
                        (not ${cond})

                        ${falsePath}))`;
        } else {
            if (!truePath)
                return undefined;

            s = expandToNode`
                (and ; if
                    ; condition
                    ${cond}

                    ${truePath})`;

            if (this.vpReached)
                return s;
        }

        // SSA: merge variables from both branches

        const newNamesMap: Map<ast.VariableDeclaration | ast.ParameterDeclaration, string[]> = new Map();

        for (const [decl, name] of [...truePathSsaStack, ...falsePathSsaStack ?? []]) {
            const names = newNamesMap.get(decl);
            if (names) {
                names.push(name);
            } else {
                newNamesMap.set(decl, [name]);
            }
        }

        // if there wasn't an else branch, we merge with the old variable names
        if (!stmt.else) {
            for (const [v, newNames] of newNamesMap) {
                newNames.push(ssaBefore.get(v)!);
            }
        }

        // generate ssa merges
        const merges = [];
        for (const decl of ssaBefore.keys()) {
            const newNames = newNamesMap.get(decl);

            if (!newNames || newNames.length <= 1)
                continue;

            const mergedName = this.declareVar(decl, true);

            const m = this.ands(
                newNames.map(newName => expandToNode`
                    (=
                        ${mergedName}
                        ${newName})`),
                'or'
            );

            merges.push(m);
        }

        return expandToNode`
            ${s}

            ${merges.length !== 0 ? '; SSA merge' : undefined}
            ${joinToNode(merges, { appendNewLineIfNotEmpty: true, })}`;
    }

    private blockStmt(stmt: ast.BlockStmt): GeneratorNode | undefined {
        const stmts = stmt.stmts.filter(ast.isStatement);
        if (stmts.length === 0) {
            return undefined;
        }

        // flatten out nested blocks
        // this is necessery so we know the only blocks we
        // process are ones attached to some control flow
        while (true) {
            const idx = stmts.findIndex(ast.isBlockStmt);
            if (idx === -1)
                break;

            const b = stmts[idx] as ast.BlockStmt;
            const bs = b.stmts.filter(ast.isStatement);

            stmts.splice(idx, 0, ...bs);
        }

        let ss: (GeneratorNode | Flow)[] = [];
        for (let i = 0; i < stmts.length; i++) {

            const r = this.stmt(stmts[i]);
            if (r)
                ss.push(r);

            if (this.vpReached)
                break;
        }

        // to (flow ... (flow ...))
        let s;
        do {
            const flowIdx = ss.findLastIndex(isFlow);
            if (flowIdx === -1) {
                const a = ss as GeneratorNode[];
                if (s)
                    a.push(s);

                if (a.length !== 0)
                    s = this.ands(a);

                break;
            }

            const suffix = (ss as GeneratorNode[]).splice(flowIdx + 1);

            // remove the flow
            let flow = ss.pop() as Flow;

            const flowHeads: GeneratorNode[] = [];
            while (true) {
                const cond = expandToNode`
                    (not ; negated condition
                    ${flow.cond})`;

                flowHeads.push(cond);

                if (flow.body) {
                    if (isFlow(flow.body)) {
                        flow = flow.body;
                    } else {
                        flowHeads.push(expandToNode`
                                        ; body of flow that definitely ran
                                        ${flow.body}`);
                        break;
                    }
                } else {
                    break;
                }
            }

            s = this.ands([...flowHeads, ...suffix, ...s ? [s] : []], undefined, `${flow.flowKind} flow`);
        } while (ss.length > 0);

        return s;
    }

    private varPromises(v: GeneratorNode, ty: Type): GeneratorNode | undefined {
        const f = (ty: Type, subject: GeneratorNode): GeneratorNode[] => {
            if (isErrorTy(ty))
                return [];

            const ps: GeneratorNode[] = (ty.promises ?? [])
                .map(p => this.applyPromise(p, subject, ty, v))
                .map(p => expandToNode`
                    (assert
                        ${p})`);

            // primitives are leaves: fine, primitives don't have members
            if (isStructTy(ty)) {
                for (const m of ty.ref.members) {
                    const mty = this.srv.TypeService.getReferableDeclType(m);

                    const s: GeneratorNode = expandToNode`
                        (${m.name}
                            ${subject})`;

                    ps.push(...f(mty, s));
                }
            } else if (isArrayTy(ty)) {
                // TODO: array types not supported for nested promise asserts
                return [];
            } else if (isFunctionTy(ty)) {
                // functions are leaves
            } else {
                const _exhaust: never = ty;
                return _exhaust;
            }

            return ps;
        };

        const ps = f(ty, v);
        if (ps.length === 0)
            return undefined;

        return expandToNode`${joinToNode(ps, { appendNewLineIfNotEmpty: true, })}`;
    }

    private createTempVar(
        name: string,
        t: Exclude<Type, ErrorType>,
        astNode: ast.Element,
        initial?: {
            e: ast.Expression;
            promise: PromiseInline | undefined;
        } | GeneratorNode,
    ) {

        const l = astNode.$cstNode?.range.start.line;
        const c = astNode.$cstNode?.range.start.character;
        const nameN = `${name}@${l}_${c}`;
        const ng = expandToNode`${nameN}`;

        const promises = this.varPromises(ng, t);

        const ty = this.typeToSmtTy(t);
        let vDecl = expandToNode`
            (declare-const ${nameN} ${ty})
            ${promises}`;

        if (initial) {
            const rhs = 'promise' in initial ? this.expr(initial.e, initial.promise) : initial;
            const initialization = expandToNode`
                (=
                    ${nameN}
                    ${rhs})`;

            vDecl = expandToNode`
                ${vDecl}
                (assert
                    ${initialization})`;
        }

        this.varDecls.push(vDecl);

        return nameN;
    }

    private updateSsa(decl: ast.VariableDeclaration | ast.ParameterDeclaration, assignment?: ast.AssignmentStmt) {
        if (!decl.$cstNode)
            throw new Error('CST node not found for variable declaration or parameter declaration');

        // TODO: better name?
        const idx = (this.ssaNameIdx.get(decl) ?? -1) + 1;
        this.ssaNameIdx.set(decl, idx);

        const l = decl.$cstNode.range.start.line;
        const c = decl.$cstNode.range.start.character;
        const name = `${decl.name}@${l}_${c}$${idx}`;

        this.ssaScopeStack.at(-1)?.set(decl, name);
        this.varToLatestSsaName.set(decl, name);

        this.ssaNamesToVars.set(name, assignment ?? decl);

        return name;
    }

    private declareVar(stmt: ast.VariableDeclaration | ast.ParameterDeclaration): GeneratorNode;
    private declareVar(stmt: ast.VariableDeclaration | ast.ParameterDeclaration, ssaRename: true): string;

    private declareVar(decl: ast.VariableDeclaration | ast.ParameterDeclaration, ssaRename?: true): GeneratorNode | string {
        const t = this.srv.TypeService.getReferableDeclType(decl);
        if (isErrorTy(t))
            throw new Error('Error type found in variable declaration');

        const name = this.updateSsa(decl);

        const promises = this.varPromises(expandToNode`${name}`, t);

        const ty = this.typeToSmtTy(t);
        const vDecl = expandToNode`
            (declare-const ${name} ${ty})
            ${promises}`;

        this.varDecls.push(vDecl);

        if (ssaRename)
            return name;

        if (ast.isParameterDeclaration(decl))
            return expandToNode``;

        const rhs = this.expr(decl.initial, undefined);
        const initialization = expandToNode`
            (=
                ${name}
                ${rhs})`;

        return initialization;
    }

    private assign(stmt: ast.AssignmentStmt): GeneratorNode {
        const leftMost = findLeftMostVar(stmt);

        const oldName = this.varToLatestSsaName.get(leftMost);
        if (!oldName)
            throw new Error('SSA name not found for variable declaration or parameter declaration');

        const rhs = this.expr(stmt.val, undefined);
        const newVarName = this.updateSsa(leftMost, stmt);
        const lhs = this.expr(stmt.left, undefined);

        const t = this.srv.TypeService.getReferableDeclType(leftMost);
        if (isErrorTy(t))
            throw new Error('Error type found in assignment statement');

        const promises = this.varPromises(expandToNode`${newVarName}`, t);

        const ty = this.typeToSmtTy(t);
        const decl = expandToNode`
                (declare-const ${newVarName} ${ty})
                ${promises}`;

        this.varDecls.push(decl);

        if (!ast.isPostfixExpr(stmt.left)) {
            return expandToNode`
                (=
                    ${lhs}
                    ${rhs})`;
        }

        if (ast.isMemberAccessSuffix(stmt.left.suffix)) {
            if (!isStructTy(t))
                throw new Error('???');

            const updatedMem = stmt.left.suffix.member.ref;

            const members = t.ref.members
                .filter(m => m !== updatedMem)
                .map(m => expandToNode`
                    (=
                        (${m.name} ${newVarName})
                        (${m.name} ${oldName}))`);

            const update = expandToNode`
                (=
                    ${lhs}
                    ${rhs})`;

            return this.ands([update, ...members ?? []]);
        } else if (ast.isIndexExprSuffix(stmt.left.suffix)) {
            const idx = this.expr(stmt.left.suffix.idx, undefined);
            return expandToNode`
                (=
                    ${newVarName}
                    (store
                        ${oldName}
                        ${idx}
                        ${rhs}))`;
        }

        throw new Error('???');
    }

    private applyDivByZeroPromise(subject: GeneratorNode, subjectType: Type): GeneratorNode {
        if (this.srv.TypeService.isPrimitiveType(subjectType, ...builtinIntegerTypeNames)) {
            return expandToNode`
                ; div-by-zero for integers
                (not
                    (=
                        ; subject
                        ${subject}

                        (_ bv0 ${getIntTypeBits(subjectType.ref.name)})))`;
        }

        if (this.srv.TypeService.isPrimitiveType(subjectType, ...builtinFloatTypeNames)) {
            return expandToNode`
                ; div-by-zero for floats
                (not
                    (=
                        ; subject
                        ${subject}

                        ((_ to_fp 8 24) RNE 0.0)))`;
        }

        throw new Error(`Unsupported type for div-by-zero promise: ${typeToString(subjectType)}`);
    }

    private applyIndexInRangePromise(p: GeneratedPromiseAttachment & { kind: 'index-in-range'; }, subject: GeneratorNode, subjectType: Type): GeneratorNode {

        if (p.size !== undefined) {
            return expandToNode`
                ; index in range
                (bvult
                    ; subject
                    ${subject}

                    (_ bv${p.size} ${getSizeTypeBits()}))`;
        }

        // TODO: support index checking of runtime sized arrays
        // introduce some abstract value for array_size(arr)?
        // (since we can't know it at compile time)
        throw new Error(`Index checking for runtime sized arrays is not yet supported`);
    }

    private applyCastInRangePromise(p: GeneratedPromiseAttachment & { kind: 'cast-in-range'; }, subject: GeneratorNode, subjectType: Type): GeneratorNode {

        if (this.srv.TypeService.isPrimitiveType(subjectType, ...builtinIntegerTypeNames)) {
            let [min, max] = p.range;
            const bits = getIntTypeBits(subjectType.ref.name);

            const [srcTmin, srcMax] = getIntTypeRange(subjectType.ref.name);

            min = min < srcTmin ? srcTmin : min;
            max = max > srcMax ? srcMax : max;

            const bvMin = min < 0 ? `(bvneg (_ bv${-min} ${bits}))` : `(_ bv${min} ${bits})`;
            const bvMax = max < 0 ? `(bvneg (_ bv${-max} ${bits}))` : `(_ bv${max} ${bits})`;

            return expandToNode`
                ; cast in range for integers
                (and
                    (bvuge
                        ; subject
                        ${subject}

                        ${bvMin})

                    (bvule
                        ; subject
                        ${subject}

                        ${bvMax}))`;
        }

        if (this.srv.TypeService.isPrimitiveType(subjectType, ...builtinFloatTypeNames)) {
            const [min, max] = p.range;

            return expandToNode`
                ; cast in range for floats
                (and
                    (fp.geq
                        ; subject
                        ${subject}

                        ((_ to_fp 8 24) RNE ${min}))

                    (fp.leq
                        ; subject
                        ${subject}

                        ((_ to_fp 8 24) RNE ${max})))`;
        }

        if (this.srv.TypeService.isPrimitiveType(subjectType, 'char')) {
            const [min, max] = p.range;

            return expandToNode`
                ; cast in range for char
                (and
                    (char.>=
                        ; subject
                        ${subject}

                        (_ Char ${min}))

                    (char.<=
                        ; subject
                        ${subject}

                        (_ Char ${max})))`;
        }

        throw new Error(`Unsupported type for cast-in-range promise: ${typeToString(subjectType)}`);
    }

    private applyNoOverflowPromise(p: GeneratedPromiseAttachment & { kind: 'no-overflow'; }, subjectType: Type): GeneratorNode {

        if (this.srv.TypeService.isPrimitiveType(subjectType, ...builtinIntegerTypeNames)) {

            const bits = getIntTypeBits(subjectType.ref.name);
            const signed = isSignedIntegerTypeName(p.type);
            let [min, max] = getIntTypeRange(p.type);

            const eb = (p.e.operator as GenSatOp) === '*' ? bits : 1;

            const bvMin = min < 0n ? `(bvneg (_ bv${-min} ${bits + eb}))` : `(_ bv${min} ${bits + eb})`;
            const bvMax = `(_ bv${max} ${bits + eb})`;
            const s = signed ? 's' : 'u';

            const ext = signed ? 'sign' : 'zero';

            const l = this.expr(p.e.left, undefined);
            const r = this.expr(p.e.right, undefined);

            const sl = expandToNode`((_ ${ext}_extend ${eb}) ${l})`;
            const sr = expandToNode`((_ ${ext}_extend ${eb}) ${r})`;

            const subject = this.intBinaryExpr(sl, sr, p.type, p.e.operator);

            return expandToNode`
                ; no overflow for integer operations
                (and
                    (bv${s}ge
                        ; subject
                        ${subject}

                        ${bvMin})

                    (bv${s}le
                        ; subject
                        ${subject}

                        ${bvMax}))`;
        }

        throw new Error(`Unsupported type for no-overflow promise: ${typeToString(subjectType)}`);
    }

    private applyAssertPromie(_p: GeneratedPromiseAttachment & { kind: 'assert'; }, subject: GeneratorNode): GeneratorNode {
        return expandToNode`
            ; assert
            ${subject}
        `;
    }

    private applyPromise(
        p: ast.PromiseAttachment | GeneratedPromiseAttachment,
        subject: GeneratorNode,
        subjectType: Type,
        memberRefHint: ast.Expression | GeneratorNode | undefined,
    ): GeneratorNode {
        if (!ast.isPromiseAttachment(p)) {

            const k = p.kind;

            switch (k) {
                case 'index-in-range': return this.applyIndexInRangePromise(p, subject, subjectType);
                case 'cast-in-range': return this.applyCastInRangePromise(p, subject, subjectType);
                case 'div-by-zero': return this.applyDivByZeroPromise(subject, subjectType);

                // TODO: kinda inefficient, not using subject
                case 'no-overflow': return this.applyNoOverflowPromise(p, subjectType);

                case 'assert': return this.applyAssertPromie(p, subject);

                case 'assign-promise-on-parent': return this.applyAssignPromiseOnParentPromise(p, subject, subjectType);

                default:
                    const _exhaust: never = k;
                    return _exhaust;
            }
        }

        const att = p.attachment;
        if (ast.isAnonymPromiseAttachment(att)) {
            const e = this.expr(att.expr, { subject, memberRefHint, args: new Map(), });

            return expandToNode`
                ; anonym promise: ${att.$cstNode?.text}
                ${e}`;
        }

        if (!att.promise.ref)
            throw new Error('Promise reference not found');

        const params = att.promise.ref.parameters;

        const args = params ?
            new Map(att.args.map((e, i) => [params[i], e] as const)) :
            new Map();

        const promise = {
            memberRefHint,
            subject,
            args,
        };

        const e = this.expr(att.promise.ref.expr, promise);
        return expandToNode`
            ; named promise: ${att.$cstNode?.text}
            ${e}`;
    }

    private applyAssignPromiseOnParentPromise(
        p: GeneratedPromiseAttachment & { kind: "assign-promise-on-parent"; },
        subject: GeneratorNode,
        subjectType: Type,
    ): GeneratorNode {
        const lmost = findLeftMostVar(p.stmt);

        const t = this.srv.TypeService.getReferableDeclType(lmost);
        if (!isStructTy(t))
            throw new Error('Too complex :(');

        const afterName = expandToNode`@@after@${p.stmt.$cstNode?.range.start.line}_${p.stmt.$cstNode?.range.start.character}@@`;
        let s: GeneratorNode = afterName;
        for (const pe of p.path) {
            if (!('member' in pe))
                throw new Error('Too complex :((');

            s = expandToNode`
                    (${pe.member.name}
                        ${s})`;
        }

        const ap = this.applyPromise(p.original, s, subjectType, afterName);

        const lmostN = this.varToLatestSsaName.get(lmost);
        const mems = new Map(t.ref.members.map(m => {
            const pp = p.path[0];
            if (!('member' in pp))
                throw new Error(':((');

            const v = m === pp.member ?
                subject :
                expandToNode`
                    (${m.name}
                        ${lmostN})`;

            return [m, v];
        }));

        const recreatedStruct = this.structLiteralExprWithoutAst(t.ref, mems, undefined);

        const aa = expandToNode`
            (let ((${afterName}
                    ${recreatedStruct}))
                ${ap})`;

        return aa;
    }

    private floatPrefixUnaryExpr(e: GeneratorNode, op: ast.PrefixUnaryExpr['operator']): GeneratorNode {
        switch (op) {
            case '+': return e;
            case '-': return expandToNode`(fp.neg ${getFloatRoundingMode()} ${e})`;

            case '!':
            case '~':
                throw new Error(`Unsupported unary operator for floats: ${op}`);

            default:
                const exhaust: never = op;
                return exhaust;
        }
    }

    private intPrefixUnaryExpr(e: GeneratorNode, op: ast.PrefixUnaryExpr['operator']): GeneratorNode {
        switch (op) {
            case '+': return e;
            case '-': return expandToNode`(bvneg ${e})`;

            case '!':
            case '~':
                throw new Error(`Unsupported unary operator for integers: ${op}`);

            default:
                const exhaust: never = op;
                return exhaust;
        }
    }

    private boolPrefixUnaryExpr(e: GeneratorNode, op: ast.PrefixUnaryExpr['operator']): GeneratorNode {
        switch (op) {
            case '!': return expandToNode`(not ${e})`;

            case '+':
            case '-':
            case '~':
                throw new Error(`Unsupported unary operator for booleans: ${op}`);

            default:
                const exhaust: never = op;
                return exhaust;
        }
    }

    public unaryExprToSmtLib(expr: ast.PrefixUnaryExpr, promise: PromiseInline | undefined): GeneratorNode {
        const innerT = this.srv.TypeService.getExpressionType(expr);
        const inner = this.expr(expr.expr, promise);

        if (this.srv.TypeService.isPrimitiveType(innerT, 'f32', 'f64')) {
            return this.floatPrefixUnaryExpr(inner, expr.operator);
        } else if (this.srv.TypeService.isPrimitiveType(innerT, ...builtinIntegerTypeNames)) {
            return this.intPrefixUnaryExpr(inner, expr.operator);
        } else if (this.srv.TypeService.isPrimitiveType(innerT, 'bool')) {
            return this.boolPrefixUnaryExpr(inner, expr.operator);
        } /* else // TODO: if (this.srv.TypeService.isPrimitiveType(innerT, 'char')) {
            return this.charPrefixUnaryExpr(inner, expr.operator);
        } */

        throw new Error(`Unsupported type for unary operation(${expr.operator}): ${typeToString(innerT)} `);
    }

    private floatBinaryExpr(l: GeneratorNode, r: GeneratorNode, /* t: BuiltinFloatTypeNames, */ op: ast.BinaryExpr['operator']): GeneratorNode {
        const rm = getFloatRoundingMode();
        switch (op) {
            case '+': return expandToNode`(fp.add ${rm} ${l} ${r})`;
            case '-': return expandToNode`(fp.sub ${rm} ${l} ${r})`;
            case '*': return expandToNode`(fp.mul ${rm} ${l} ${r})`;
            case '/': return expandToNode`(fp.div ${rm} ${l} ${r})`;
            case '==': return expandToNode`(fp.eq ${l} ${r})`;
            case '!=': return expandToNode`(not(fp.eq ${l} ${r}))`;
            case '%': return expandToNode`(fp.rem ${l} ${r})`;
            case '<': return expandToNode`(fp.lt ${l} ${r})`;
            case '<=': return expandToNode`(fp.leq ${l} ${r})`;
            case '>': return expandToNode`(fp.gt ${l} ${r})`;
            case '>=': return expandToNode`(fp.geq ${l} ${r})`;

            case '&&':
            case '&':
            case '>>':
            case '<<':
            case '^':
            case '|':
            case '||':
            case 's+':
            case 's-':
            case 's*':
            case 'w*':
            case 'w+':
            case 'w-':
                throw new Error(`Unsupported binary operator for floats: ${op} `);

            default:
                const exhaust: never = op;
                return exhaust;
        }
    }

    private intBinaryExpr(l: GeneratorNode, r: GeneratorNode, t: BuiltinIntegerTypeNames, op: ast.BinaryExpr['operator']): GeneratorNode {
        // aggressive type conversion is fine because they are strings
        const sg = isSignedIntegerTypeName(t);
        const s = sg ? 's' : 'u';

        switch (op) {
            case 's+':
            case 's-':
            case 's*':
                const o = op[1] as GenSatOp;
                const so = `${s}${o}` as const;

                const gen = this.genSaturatingOps.get(so);
                if (gen)
                    gen.add(t);
                else
                    this.genSaturatingOps.set(so, new Set([t]))

                return expandToNode`(${SAT_BUILTIN_PREFIX}${so}${getIntTypeBits(t)} ${l} ${r})`;

            case 'w+': case '+': return expandToNode`(bvadd ${l} ${r})`;
            case 'w-': case '-': return expandToNode`(bvsub ${l} ${r})`;
            case 'w*': case '*': return expandToNode`(bvmul ${l} ${r})`;
            case '/': return expandToNode`(bv${s}div ${l} ${r})`;
            case '==': return expandToNode`(= ${l} ${r})`;
            case '!=': return expandToNode`(not (= ${l} ${r}))`;

            case '%': throw new Error(`TODO: implement modulo for integers`);
            // return sg ? null : expandToNode`(bvurem ${ l } ${ r })`;

            case '<': return expandToNode`(bv${s}lt ${l} ${r})`;
            case '<=': return expandToNode`(bv${s}le ${l} ${r})`;
            case '>': return expandToNode`(bv${s}gt ${l} ${r})`;
            case '>=': return expandToNode`(bv${s}ge ${l} ${r})`;

            // TODO: arithmetic (sign preserving) shift
            case '>>': return expandToNode`(bvashr ${l} ${r})`;
            case '<<': return expandToNode`(bvshl ${l} ${r})`;

            case '&': return expandToNode`(bvand ${l} ${r})`;
            case '|': return expandToNode`(bvor ${l} ${r})`;

            case '^': throw new Error(`TODO: implement xor for integers`);
            // return expandToNode`()`;

            case '&&':
            case '||':
                throw new Error(`Unsupported binary operator for integers: ${op}`);

            default:
                const exhaust: never = op;
                return exhaust;
        }
    }

    private boolBinaryExpr(l: GeneratorNode, r: GeneratorNode, op: ast.BinaryExpr['operator']): GeneratorNode {
        switch (op) {
            case '&&': return expandToNode`(and ${l} ${r})`;
            case '||': return expandToNode`(or ${l} ${r})`;
            case '==': return expandToNode`(= ${l} ${r})`;
            case '!=': return expandToNode`(not (= ${l} ${r}))`;

            case '+':
            case '-':
            case '*':
            case '/':
            case '%':
            case '<':
            case '<=':
            case '>':
            case '>=':
            case '&':
            case '|':
            case '^':
            case '>>':
            case '<<':
            case 's+':
            case 's-':
            case 's*':
            case 'w*':
            case 'w+':
            case 'w-':
                throw new Error(`Unsupported binary operator for booleans: ${op}`);

            default:
                const exhaust: never = op;
                return exhaust;
        }
    }

    public binaryExprToSmtLib(expr: ast.BinaryExpr, promise: PromiseInline | undefined): GeneratorNode {
        const l = this.expr(expr.left, promise);
        const r = this.expr(expr.right, promise);

        const t = this.srv.TypeService.getExpressionType(expr.left);

        if (this.srv.TypeService.isPrimitiveType(t, 'f32', 'f64'))
            return this.floatBinaryExpr(l, r, expr.operator);

        if (this.srv.TypeService.isPrimitiveType(t, ...builtinIntegerTypeNames))
            return this.intBinaryExpr(l, r, t.ref.name, expr.operator);

        if (this.srv.TypeService.isPrimitiveType(t, 'bool'))
            return this.boolBinaryExpr(l, r, expr.operator);

        throw new Error(`Unsupported type for binary operation(${expr.operator}): ${typeToString(t)}`);
    }

    public literalExpr(expr: ast.Literal, promise: PromiseInline | undefined): GeneratorNode {
        if (ast.isIntLiteral(expr)) {
            const num = this.srv.ConstEvaluator.evaluateLiteral(expr).val;
            const t = this.srv.TypeService.getExpressionType(expr);

            const bits = getIntTypeBits(t.ref.name);

            let s = expandToNode`(_ bv${num < 0n ? -num : num} ${bits})`;
            if (num < 0n)
                s = expandToNode`(bvneg ${s})`;

            return s;
        }

        if (ast.isBooleanLiteral(expr)) {
            return expandToNode`${expr.val ? 'true' : 'false'}`;
        }

        if (ast.isCharLiteral(expr)) {
            return expandToNode`(_ Char ${parseCharLit(expr).binary[0]})`;
        }

        if (ast.isFloatLiteral(expr)) {
            const num = this.srv.ConstEvaluator.evaluateLiteral(expr);

            const s = num.neg ? '-' : '';

            if (num.type === 'f32')
                return expandToNode`((_ to_fp 8 24) RNE ${s}${num.whole}.${num.frac})`;
            else
                return expandToNode`((_ to_fp 11 53) RNE ${s}${num.whole}.${num.frac})`;
        }

        if (ast.isStructLiteral(expr)) {
            return this.structLiteralExpr(expr, promise);
        }

        if (ast.isArrayLiteral(expr)) {
            // all zeros by default
            const ty = this.srv.TypeService.getExpressionType(expr);
            if (!isArrayTy(ty) || isErrorTy(ty.elem))
                throw new Error('????');

            if (ty.size === undefined)
                throw new Error('Variable size array unsupported');

            const t = this.arrayTyToTy(ty);

            const defaultVar = this.createTempVar('arrayDefault', ty.elem, expr);
            let s = expandToNode`((as const ${t}) ${defaultVar})`;

            const sz = getSizeTypeBits();
            for (let i = 0; i < ty.size; i++) {
                const idx = i < expr.elements.length ? i : expr.elements.length - 1;
                const e = expr.elements[idx];
                const es = this.expr(e, promise);

                const bvi = `(_ bv${i} ${sz})`;

                s = expandToNode`
                    (store
                        ${s}
                        ${bvi}
                        ${es})`;
            }

            return s;
        }

        if (ast.isStringLiteral(expr)) {
            const str = expr.val;

            const t = this.arrayTyToTy({
                _ty: 'array',
                elem: this.srv.TypeService.builtins.all.char,
                size: str.length,
            });

            let s = expandToNode`((as const ${t}) 0)`;

            for (let i = 0; i < str.length; i++) {
                const c = expandToNode`(_ Char ${str.charCodeAt(i)}`;
                s = expandToNode`(store ${s} ${i} ${c})`;
            }

            return s;
        }

        throw new Error(`Unsupported literal type: ${expr.$type}`);
    }

    private structLiteralExprWithoutAst(
        ty: ast.StructDeclaration,
        members: Map<ast.StructMemberDeclaration, ast.Expression | GeneratorNode>,
        promise: PromiseInline | undefined,
    ): GeneratorNode {
        const constructor = this.structDecls.get(ty)?.constructor ?? null;

        if (constructor === null)
            throw new Error(`struct literal type not declared: ${ty.name}`);

        const mks = [...members.keys()];
        if (mks.length !== ty.members.length || !ty.members.every(m => members.has(m)))
            throw new Error('struct literal missing fields');

        // in decl order
        const mems = ty.members.map(m => {
            const v = members.get(m)!;
            return ast.isExpression(v) ? this.expr(v, promise) : v;
        });

        return expandToNode`
            (${constructor}
                ${joinToNode(mems, { appendNewLineIfNotEmpty: true, })})`;
    }

    private structLiteralExpr(expr: ast.StructLiteral, promise: PromiseInline | undefined): GeneratorNode {
        if (!expr.ty.ref)
            throw new Error('struct literal type not found');

        // surrounding it with parentheses would result in: invalid function application, arguments missing
        if (expr.ty.ref.name === 'unit')
            return expandToNode`mk-unit`;

        return this.structLiteralExprWithoutAst(expr.ty.ref, new Map(expr.members.map(m => [m.member.ref!, m.value])), promise);
    }

    public expr(expr: ast.Expression, promise: PromiseInline | undefined): GeneratorNode {

        if (ast.isPrefixUnaryExpr(expr)) {
            return this.unaryExprToSmtLib(expr, promise);
        }

        if (ast.isBinaryExpr(expr)) {
            return this.binaryExprToSmtLib(expr, promise);
        }

        if (ast.isLiteral(expr)) {
            return this.literalExpr(expr, promise);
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

        if (ast.isCastExpr(expr)) {
            return this.castExpr(expr, promise);
        }

        if (ast.isArraySizeExpr(expr)) {
            return this.arraySizeExpr(expr, promise);
        }

        if (ast.isCreateArrayExpr(expr)) {
            return this.createArrayExpr(expr, promise);
        }

        throw new Error(`Unsupported expression type: ${expr.$type}`);
    }

    private arraySizeExpr(expr: ast.ArraySizeExpr, _promise: PromiseInline | undefined): GeneratorNode {
        const s = this.srv.ConstEvaluator.evaluateArraySizeExpr(expr);
        if (s) {
            return expandToNode`(_ bv${s.val} ${getSizeTypeBits()})`;
        }

        if (!ast.isExpression(expr.subject))
            throw new Error('Couldn\'t get array_size of non expression');

        // TODO: can we do something better?
        // could be anything...
        const tvar = this.createTempVar('array_size', this.srv.TypeService.builtins.all.usize, expr);

        return expandToNode`${tvar}`;
    }

    private createArrayExpr(expr: ast.CreateArrayExpr, promise: PromiseInline | undefined): GeneratorNode {
        // declare var: const array = [default: withFn ? expr.default(i) : expr.default]
        // declare var: size = expr.size

        let def;
        const t = this.srv.TypeService.getExpressionType(expr.size);
        if (expr.withFn) {
            if (!(this.srv.TypeService.isValidCreateArrayFnTy(t) && !isErrorTy(t.ret)))
                throw new Error('Not valid create array fn');

            def = this.createTempVar('create_array_fn', t.ret, expr);
        } else {
            def = this.expr(expr.default, promise);
        }

        return expandToNode`((as const ${t}) ${def})`;
    }

    private castExpr(expr: ast.CastExpr, promise: PromiseInline | undefined): GeneratorNode {
        const e = this.expr(expr.expr, promise);

        const fromT = this.srv.TypeService.getExpressionType(expr.expr);
        const toT = this.srv.TypeService.getTySpecType(expr.to);

        if (!this.srv.TypeService.isPrimitiveType(fromT) || !this.srv.TypeService.isPrimitiveType(toT))
            throw new Error(`Can't cast non primitive type ${typeToString(fromT)} to ${typeToString(toT)}`);

        if (typesCompatible(fromT, toT)) {
            return e;
        }

        // float to float
        if (this.srv.TypeService.isPrimitiveType(fromT, 'f32', 'f64') && this.srv.TypeService.isPrimitiveType(toT, 'f32', 'f64')) {

            const bits = toT.ref.name === 'f32' ? FLOAT32_BITS : FLOAT64_BITS;
            const rm = getFloatRoundingMode();

            return expandToNode`((_ to_fp ${bits}) ${rm} ${e})`;
        }

        // int to int
        if (this.srv.TypeService.isPrimitiveType(fromT, ...builtinIntegerTypeNames) && this.srv.TypeService.isPrimitiveType(toT, ...builtinIntegerTypeNames)) {
            const fromBits = getIntTypeBits(fromT.ref.name);
            const toBits = getIntTypeBits(toT.ref.name);

            const fromSigned = builtinSignedIntegerTypeNames.includes(fromT.ref.name as BuiltinSignedIntegerTypeNames);
            const toSigned = builtinSignedIntegerTypeNames.includes(toT.ref.name as BuiltinSignedIntegerTypeNames);

            if (fromBits <= toBits) {
                // can potentially be negative
                if (fromSigned && toSigned)
                    return expandToNode`((_ sign_extend ${toBits - fromBits}) ${e})`;

                // because there is a promise on the cast being in range we can be sure it won't fail
                // if (fromSigned && !toSigned) than it fits
                // if (!fromSigned && toSigned) than can't be negative so it also fits
                return expandToNode`((_ zero_extend ${toBits - fromBits}) ${e})`;
            } else {
                return expandToNode`((_ extract ${toBits - 1} 0) ${e})`;
            }
        }

        // int to float
        if (this.srv.TypeService.isPrimitiveType(fromT, ...builtinIntegerTypeNames) && this.srv.TypeService.isPrimitiveType(toT, 'f32', 'f64')) {
            const bits = toT.ref.name === 'f32' ? FLOAT32_BITS : FLOAT64_BITS;
            const rm = getFloatRoundingMode();

            const fromSigned = builtinSignedIntegerTypeNames.includes(fromT.ref.name as BuiltinSignedIntegerTypeNames);

            if (fromSigned)
                return expandToNode`((_ to_fp ${bits}) ${rm} ${e})`;
            else
                return expandToNode`((_ to_fp_unsigned ${bits}) ${rm} ${e})`;
        }

        // float to int
        if (this.srv.TypeService.isPrimitiveType(fromT, 'f32', 'f64') && this.srv.TypeService.isPrimitiveType(toT, ...builtinIntegerTypeNames)) {
            const bits = getIntTypeBits(toT.ref.name);
            const rm = getFloatRoundingMode();

            const toSigned = builtinSignedIntegerTypeNames.includes(toT.ref.name as BuiltinSignedIntegerTypeNames);

            if (toSigned)
                return expandToNode`((_ to_sbv ${bits}) ${rm} ${e})`;
            else
                return expandToNode`((_ to_ubv ${bits}) ${rm} ${e})`;
        }

        // char to int
        if (this.srv.TypeService.isPrimitiveType(fromT, 'char') && this.srv.TypeService.isPrimitiveType(toT, ...builtinIntegerTypeNames)) {
            const bits = getIntTypeBits(toT.ref.name);
            return expandToNode`((_ int_to_bv ${bits}) (str.to_code ${e}))`;
        }

        // int to char
        if (this.srv.TypeService.isPrimitiveType(fromT, ...builtinIntegerTypeNames) && this.srv.TypeService.isPrimitiveType(toT, 'char')) {
            const bits = getIntTypeBits(fromT.ref.name);
            return expandToNode`(str.from_code ((_ bv2nat ${bits}) ${e}))`;
        }

        throw new Error(`Unsupported cast from ${typeToString(fromT)} to ${typeToString(toT)}`);
    }

    private elementReferenceExpr(expr: ast.ElementReferenceExpr, promise: PromiseInline | undefined): GeneratorNode {
        const ref = expr.element.ref;

        if (!ref)
            throw new Error('element reference without a referable declaration');

        if (ast.isStructMemberDeclaration(ref)) {
            const mrh = promise?.memberRefHint;

            if (ast.isExpression(mrh)) {
                const c = mrh.$container;
                if (ast.isStructLiteralMember(c)) {
                    const m = c.$container.members.find(m => m.member.ref === ref);
                    if (m) // TODO: recomputing with eff fns problem?
                        return this.expr(m.value, promise);
                }
            } else if (mrh) {
                return expandToNode`
                            (${ref.name}
                                ${mrh})`;
            }

            throw new Error('struct member references are handled in postfix expressions, not here');
        }

        if (ast.isCallable(ref)) {
            const eff = ast.isFunctionDefinition(ref) && ref.effectful;

            // always redeclare if effectful function, otherwise only if needed
            const name = eff ? undefined : this.fnNamesLatest.get(ref);
            return expandToNode`${name ?? this.declareFn(ref)}`;
        }

        const p = promise?.args.get(ref);
        if (p)
            return this.expr(p, promise)

        const v = this.varToLatestSsaName.get(ref);
        if (v)
            return expandToNode`${v}`;

        if (promise && this.vp.point.t === 'param') {
            const p = this.vp.point.node.$container;
            if (!ast.isCallExprSuffix(p))
                throw new Error('???');

            const fn = p.$container.left as ast.ElementReferenceExpr;
            const pIdx = (fn.element.ref as ast.Callable).parameters.findIndex(p => p === ref);

            // TODO: mutual recursion...?
            const e = this.expr(p.args[pIdx], promise);
            return e;
        }

        const et = this.srv.TypeService.getReferableDeclType(ref);
        throw new Error(`element reference (${ref.name}: ${typeToString(et)}) without a variable or promise argument`);
    }

    private postFixExpr(expr: ast.PostfixExpr, promise: PromiseInline | undefined): GeneratorNode {
        const left = this.expr(expr.left, promise);

        const suff = expr.suffix;
        if (ast.isMemberAccessSuffix(suff)) {
            const mem = suff.member.ref;
            if (!mem)
                throw new Error('member access suffix without a referable declaration');

            return expandToNode`
                (${mem.name}
                    ${left})`;
        }

        if (ast.isCallExprSuffix(suff)) {
            if (suff.args.length === 0) {
                return expandToNode`
                    ; call
                    ${left}`;
            }

            const args = suff.args.map(a => this.expr(a, promise));

            return expandToNode`
                (${left} ; call
                    ${joinToNode(args, { appendNewLineIfNotEmpty: true, })})`;
        }

        const idx = this.expr(suff.idx, promise);
        return expandToNode`
            (select
                ${left}
                ${idx})`;
    }

    private promiseCheckExpr(expr: ast.PromiseCheckExpr, promise: PromiseInline | undefined): GeneratorNode {
        const v = this.expr(expr.var, promise);
        const st = this.srv.TypeService.getExpressionType(expr.var);
        const ps = expr.promises.map(p => this.applyPromise(p, v, st, expr.var));
        return this.ands(ps);
    }

    private primitiveTypeToSmtTy(t: PrimitiveType): GeneratorNode {

        switch (t.ref.name) {
            case 'unit': return expandToNode``; // TODO: unit?

            case 'bool': return expandToNode`Bool`;
            case 'char': return expandToNode`Unicode`;

            case 'f32': return expandToNode`Float32`;
            case 'f64': return expandToNode`Float64`;

            case 'u8':
            case 'i8': return expandToNode`(_ BitVec 8)`;

            case 'u16':
            case 'i16': return expandToNode`(_ BitVec 16)`;

            case 'u32':
            case 'i32': return expandToNode`(_ BitVec 32)`;

            case 'u64':
            case 'i64': return expandToNode`(_ BitVec 64)`;

            case 'u128':
            case 'i128': return expandToNode`(_ BitVec 128)`;

            case 'usize': return expandToNode`(_ BitVec ${getSizeTypeBits()})`;
            case 'isize': return expandToNode`(_ BitVec ${getSizeTypeBits()})`;

            default:
                const exhaust: never = t.ref.name;
                return exhaust;
        }
    }

    private arrayTyToTy(t: ArrayType): GeneratorNode {
        const elem = this.typeToSmtTy(t.elem);
        return expandToNode`(Array (_ BitVec ${getSizeTypeBits()}) ${elem})`;
    }

    private typeToSmtTy(t: Type): GeneratorNode {
        if (isErrorTy(t))
            throw new Error('cannot convert error type to smt type');

        if (isFunctionTy(t))
            throw new Error('function types are not supported for verification yet');

        if (isArrayTy(t)) {
            return this.arrayTyToTy(t);
        }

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
                    ${joinToNode(members, { appendNewLineIfNotEmpty: true, })}))))`;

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

        // redeclarations
        const cnt = this.fnDecls.filter(([f]) => f === ref).length;

        const line = ref.$cstNode?.range.start.line;
        const char = ref.$cstNode?.range.start.character;

        const name = `${ref.name}@${line}_${char}$${cnt}`;

        const decl = expandToNode`
            (declare-fun ${name}
                ( ; args
                    ${joinToNode(params, { appendNewLineIfNotEmpty: true, })}
                )
                ; ret
                ${ret})`;

        this.fnDecls.push([ref, decl]);
        this.fnNamesLatest.set(ref, name);

        return name;
    }
}

export class UncachedVerificationService implements VerificationService {

    private readonly srv: PromiseLangServices;

    private z3Api: ReturnType<typeof Z3init>;

    constructor(services: PromiseLangServices) {
        this.srv = services;
        this.z3Api = Z3init();
    }

    getVerificationPoints(fn: ast.FunctionDefinition): VerificationPoint[] {
        return new VerificationPointBuilder(this.srv, fn).getVerificationPoints();
    }

    public async buildVerifiable(vp: VerificationPoint, options?: BuildVerifiableOptions): Promise<Verifiable> {

        const opts = {
            simplify: options?.simplify ?? false,
        };

        const v = new VerifiableBuilder(this.srv, vp, opts).buildVerifiable();

        if (opts.simplify) {
            const ctx = new (await this.z3Api).Context('promise-lang');
            const solver = new ctx.Solver();

            solver.fromString(v.smtLib);

            const asserts = solver.assertions();
            const simplified = (await Promise.all(
                [...asserts.values()].map(ctx.simplify)
            )).join('\n');

            v.smtLib = simplified;
        }

        return v;
    }

    async executeVerifiable(verifiable: Verifiable, options?: ExecuteVerifiableOptions): Promise<VerificationResult> {
        const ctx = new (await this.z3Api).Context('promise-lang');
        const solver = new ctx.Solver();

        if (options?.timeout !== undefined)
            solver.set('timeout', options.timeout);

        solver.fromString(verifiable.smtLib);

        const res: CheckSatResult | 'cancel' | { error: any; } = await new Promise((res, _rej) => {
            if (options?.cancelToken?.isCancellationRequested) {
                // ctx.interrupt();
                res('cancel');
                return;
            }

            options?.cancelToken?.onCancellationRequested(() => {
                ctx.interrupt();
                res('cancel');
            });

            solver.check()
                .then(res)
                .catch(e => res({ error: e, }));
        });

        if (res === 'sat')
            return this.explainSat(verifiable, ctx, solver);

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

    private explainSat(
        verifiable: Verifiable,
        ctx: Context<'promise-lang'>,
        solver: Solver<'promise-lang'>,
    ): VerificationResult {

        const counterExampleTrace: (VerificationResult & { success: false; })['counterExampleTrace'] = [];

        const model = solver.model();
        for (const decl of model.decls()) {

            const name = decl.name().toString();
            const node = verifiable.varDecls.get(name);
            if (!node)
                continue;

            // TODO: continue of it didn't contribute to the vp node at all

            let realName, ty;
            if (ast.isAssignmentStmt(node)) {

                const leftMost = findLeftMostVar(node);

                realName = leftMost.name;
                ty = this.srv.TypeService.getReferableDeclType(leftMost);
            } else {
                realName = node.name;
                ty = this.srv.TypeService.getReferableDeclType(node);
            }

            if (!realName || !ty)
                throw new Error(`Couldn't determine real name for ${name}`);

            const parsed = this.parseZ3Value(ctx, model, model.get(decl), verifiable.structDecls, ty);
            if (parsed === null)
                continue;

            const ssaIdx = /\w+@\d+_\d+\$(\d+)/.exec(name)?.[1];
            if (ssaIdx && ssaIdx !== '0')
                realName = `${realName} (ssa: ${ssaIdx})`;

            const formatted = this.z3ValueToString(parsed, ty);

            counterExampleTrace.push({
                explanation: `${realName} = ${formatted}`,
                value: parsed,
                node,
            });
        }

        counterExampleTrace.sort((a, b) => {
            const aLine = a.node.$cstNode?.range.start.line ?? 0;
            const bLine = b.node.$cstNode?.range.start.line ?? 0;

            if (aLine !== bLine)
                return aLine - bLine;

            const aChar = a.node.$cstNode?.range.start.character ?? 0;
            const bChar = b.node.$cstNode?.range.start.character ?? 0;

            return aChar - bChar;
        });

        return {
            explanation: 'Verification failed',
            counterExampleTrace,
            success: false,
            verifiable,
        };
    }

    private parseZ3Value<N extends string>(
        ctx: Context<N>,
        model: Model<N>,
        value: FuncInterp<N> | Expr<N>,
        structDecls: Map<string, ast.StructDeclaration>,
        expectedTy: Type,
    ): ParsedZ3Value {

        if (ctx.isFPVal(value)) {
            if (!this.srv.TypeService.isPrimitiveType(expectedTy, ...builtinFloatTypeNames))
                throw new Error(`Expected type for float is not float: ${expectedTy}`);

            return value.value();
        }

        if (ctx.isBitVecVal(value)) {
            if (!this.srv.TypeService.isPrimitiveType(expectedTy, ...builtinIntegerTypeNames))
                throw new Error(`Expected type for integer is not integer: ${expectedTy}`);

            const v = value.value();

            // negative unsigned
            if (this.srv.TypeService.isPrimitiveType(expectedTy, ...builtinSignedIntegerTypeNames) /* && */

                /* // larger than the max positive value
                v >= (1n << BigInt(getIntTypeBits(expectedTy.ref.name) - 1)) */) {

                // reinterpret bits as signed two's complement very lucky this function exists
                return BigInt.asIntN(getIntTypeBits(expectedTy.ref.name), v);
            } else {
                return value.value();
            }
        }

        if (ctx.isBool(value)) {
            if (!this.srv.TypeService.isPrimitiveType(expectedTy, 'bool'))
                throw new Error(`Expected type for bool is not bool: ${expectedTy}`);

            return ctx.isTrue(value);
        }

        if (ctx.isExpr(value) && value.sort.kind() === Z3_sort_kind.Z3_DATATYPE_SORT) {

            const dt = value as DatatypeExpr<N>;
            const numFields = dt.numArgs();
            const obj: { [key: string]: ParsedZ3Value } = {};

            const sortName = dt.sort.name().toString();

            if (!isStructTy(expectedTy) || sortName !== expectedTy.ref.name)
                throw new Error(`Expected type for struct is not struct: ${expectedTy}`);

            const structDecl = structDecls.get(sortName);

            if (!structDecl)
                throw new Error(`Struct declaration not found for datatype: ${sortName}`);

            for (let i = 0; i < numFields; i++) {
                const memName = structDecl.members[i].name;

                const mem = expectedTy.ref.members.find(m => m.name === memName);
                if (!mem)
                    throw new Error(`Struct member type not found for member: ${memName}`);

                const memTy = this.srv.TypeService.getReferableDeclType(mem);

                obj[memName] = this.parseZ3Value(ctx, model, dt.arg(i), structDecls, memTy);
            }

            return obj;
        }

        if (ctx.isArray(value)) {
            if (!isArrayTy(expectedTy))
                throw new Error(`Expected type for array is not array: ${expectedTy}`);

            if (expectedTy.size === undefined)
                throw new Error(`Array size is undefined: ${expectedTy}`);

            const arr: ParsedZ3Value[] = [];

            for (let i = 0; i < expectedTy.size; i++) {
                const v = model.eval(value.select(ctx.Int2BV(i, getSizeTypeBits())), true);

                arr.push(this.parseZ3Value(ctx, model, v, structDecls, expectedTy.elem));
            }

            return arr;
        }

        throw new Error(`Unsupported Z3 type for: ${value}`);
    }

    private z3ValueToString(value: ParsedZ3Value, ty: Type): string {
        if (typeof value === 'bigint')
            return value.toString();

        if (typeof value === 'boolean')
            return value ? 'true' : 'false';

        if (typeof value === 'number')
            return value.toString();

        if (typeof value === 'string')
            return `"${value}"`;

        if (Array.isArray(value))
            return `[${value.map(v => this.z3ValueToString(v, (ty as ArrayType).elem)).join(', ')}]`;

        if (typeof value === 'object') {
            const entries = Object.entries(value)
                .map(([k, v]) => `${k}: ${this.z3ValueToString(v, this.srv.TypeService.getTySpecType((ty as StructType).ref.members.find(m => m.name === k)!.ty))}`)
                .join(', ');
            return `${(ty as StructType).ref.name} { ${entries} }`;
        }

        throw new Error(`Unsupported Z3 value type for string conversion: ${value}`);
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

    async buildVerifiable(vp: VerificationPoint, options?: BuildVerifiableOptions) {
        const v = this.verifiableCache.get(vp);
        if (v) {
            return v;
        }

        const b = await this.uncached.buildVerifiable(vp, options);
        this.verifiableCache.set(vp, b);
        return b;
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

function findLeftMostVar(stmt: ast.AssignmentStmt): ast.VariableDeclaration | ast.ParameterDeclaration {

    if (!ast.isElementReferenceExpr(stmt.left) && !ast.isPostfixExpr(stmt.left))
        throw new Error('Impossible lefthand side for assignment');

    // TODO: handle more complex lhs

    // find the leftmost referable to rename
    let v: ast.Expression = stmt.left;
    let leftMost: ast.VariableDeclaration | ast.ParameterDeclaration;
    while (true) {
        if (ast.isElementReferenceExpr(v)) {
            const eref = v.element.ref;

            if (ast.isVariableDeclaration(eref) || ast.isParameterDeclaration(eref)) {
                leftMost = eref;
                break;
            } else if (ast.isStructMemberDeclaration(eref))
                throw new Error(`Can't directly refer to struct member ${eref.$container.name}.${eref.name}`);
            else // TODO: callable
                throw new Error(`Callable???`);
        } else if (ast.isPostfixExpr(v)) {
            v = v.left;
        } else
            throw new Error('Impossible left hand side');

    }

    return leftMost;
}

// TODO: verify type has valid values (Dafny witness?) / function arguments can be provided
// TODO: unreachability
// TODO: in the counterexample trace filter to only relevant variables