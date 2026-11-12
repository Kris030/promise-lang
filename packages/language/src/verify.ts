import { BuiltinIntegerTypeNames, BuiltinNumericTypeNames, builtinFloatTypeNames, builtinIntegerTypeNames, builtinNumericTypeNames, builtinSignedIntegerTypeNames } from './builtins.js';
import { ArrayType, ErrorType, isArrayTy, isErrorTy, isFunctionTy, isStructTy, PrimitiveType, Type, typeToString } from './types.js';
import { CheckSatResult, Context, DatatypeExpr, Expr, FuncInterp, Solver, Z3_sort_kind, init as Z3init, } from 'z3-solver';
import { GeneratorNode, expandToNode, joinToNode, toString as langiumGenerate } from 'langium/generate';
import { getFloatRoundingMode, getIntTypeBits, getSizeTypeBits, parseCharLit } from './utils.js';
import { PromiseLangServices } from './promise-lang-module.js';
import { AstNode, AstUtils, WorkspaceCache } from 'langium';
import { CancellationToken } from 'vscode-languageserver';
import * as ast from './generated/ast.js';

// for debug console
const generate = langiumGenerate;

type Flow = {
    flowKind: 'if' | 'while';
    cond: GeneratorNode;
};


const isFlow = (x: object): x is Flow => 'flowKind' in x && 'cond' in x;

// TODO: put maps, etc into it as private fields
export type Verifiable = {
    // declarations + ssa renamings
    varDecls: Map<string, ast.VariableDeclaration | ast.ParameterDeclaration | ast.AssignmentStmt>;

    structDecls: Map<string, ast.StructDeclaration>;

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

    promises: (ast.PromiseAttachment | GeneratedPromiseAttachment)[];
};

export type GeneratedPromiseAttachment = {
    kind: 'index-in-range';
    array: ast.Expression;
    size?: number;
} | {
    kind: 'div-by-zero';
    type: BuiltinNumericTypeNames;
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

    constructor(services: PromiseLangServices) {
        this.srv = services;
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
        // TODO: overflow?
        const rtype = this.srv.TypeService.getExpressionType(e.right);

        if (['%', '/'].includes(e.operator) && this.srv.TypeService.isPrimitiveType(rtype, ...builtinNumericTypeNames)) {
            return [{
                point: { t: 'binary', node: e.right, },
                promises: [{ kind: 'div-by-zero', type: rtype.ref.name, }],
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

    private getVP4AssignmentStmt(e: ast.AssignmentStmt): ImmVP[] {
        const t = this.srv.TypeService.getExpressionType(e.left);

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

// const RETURN_VAR = expandToNode`@return@`;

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
    // private retUsed = false;

    // private readonly options: Required<BuildVerifiableOptions>;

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

        const gen = expandToNode`
            ; [PromiseLang] verifiable for ${this.vp.fn.name}
            (set-info :smt-lib-version 2.7)
            (set-info :source |PromiseLang verifiable for ${this.vp.fn.name}|)
            ; TODO: (set-info :license |MIT License|)
            (set-info :category industrial)
            (set-info :status unknown)

            (set-option :produce-models true)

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

    // private retDecls() {
    //     const retType = this.srv.TypeService.getCallableType(this.vp.fn).ret;
    //     if (isErrorTy(retType))
    //         throw new Error('Function returns an error type');

    //     const retPromises = (retType.promises ?? [])
    //         .map(p => this.applyPromise(p, RETURN_VAR, retType))
    //         .map(p => expandToNode`
    //                     (assert
    //                         ${p})`);

    //     return expandToNode`

    //             ; return variable declaration
    //             (declare-const ${RETURN_VAR} ${this.typeToSmtTy(retType)})
    //             ${joinToNode(retPromises, { appendNewLineIfNotEmpty: true, })}

    //         `;
    // }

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
                    ${this.applyPromise(p, subject, st)})`
        );

        return expandToNode`
            ; verification point promise assertions
            ${this.ands(asserts, 'or')}
        `;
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
            ast.isBreakStmt(stmt) || ast.isContinueStmt(stmt)) {
            return undefined;
        }

        throw new Error(`Unsupported statement type: ${stmt.$type}`);
    }

    whileStmt(stmt: ast.WhileLoopStmt): GeneratorNode | Flow | undefined {

        const usedVariables = AstUtils.streamAllContents(stmt.block)
            .filter(ast.isAssignmentStmt)
            .map(a => this.findLeftMostVar(a));

        // rename all variables to discard any previous information about them
        // (for both the loop body and the statements after)
        for (const v of new Set(usedVariables)) {
            this.declareVar(v, true);
        }

        const cond = this.expr(stmt.condition, undefined);

        // this.ssaScopeStack.push(new Map());
        const body = this.blockStmt(stmt.block);
        // const usedVariables = this.ssaScopeStack.pop()!.keys();

        // vp in body
        if (this.vpReached) {
            return expandToNode`
                (and ; while

                    ; condition
                    ${cond}

                    ; while body
                    ${body})`;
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
            .map(a => this.findLeftMostVar(a));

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

        let s;
        const cond = this.expr(stmt.condition, undefined);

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

        const hasReturn = !AstUtils.streamAllContents(stmt)
            .filter(ast.isReturnStmt) // not inside another if
            .filter(ret => AstUtils.getContainerOfType(ret, ast.isIfStmt) === stmt)
            .isEmpty();

        if (hasReturn) {
            return { flowKind: 'if', cond, };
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
            const flow = ss.pop() as Flow;

            const flowNeg = expandToNode`
                (not ; negated condition
                    ${flow.cond})`;

            s = this.ands([flowNeg, ...suffix], undefined, `${flow.flowKind} flow`);
        } while (ss.length > 0);

        return s;
    }

    private createTempVar(name: string, t: Exclude<Type, ErrorType>, astNode: ast.Element, initial?: ast.Expression | GeneratorNode) {

        const l = astNode.$cstNode?.range.start.line;
        const c = astNode.$cstNode?.range.start.character;
        const nameN = `${name}@${l}_${c}`;

        let promises;
        if (t.promises && t.promises.length > 0) {
            const n = expandToNode`${nameN}`;

            const ps = t.promises
                .map(p => this.applyPromise(p, n, t))
                .map(p => expandToNode`
                    (assert
                        ${p})`);

            promises = expandToNode`${joinToNode(ps, { appendNewLineIfNotEmpty: true, })}`;
        }

        const ty = this.typeToSmtTy(t);
        let vDecl = expandToNode`
            (declare-const ${nameN} ${ty})
            ${promises}`;

        if (initial) {
            const rhs = ast.isExpression(initial) ? this.expr(initial, undefined) : initial;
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

    private updateSsa(decl: ast.VariableDeclaration | ast.ParameterDeclaration) {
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
        this.ssaNamesToVars.set(name, decl);

        return name;
    }

    private declareVar(stmt: ast.VariableDeclaration | ast.ParameterDeclaration): GeneratorNode;
    private declareVar(stmt: ast.VariableDeclaration | ast.ParameterDeclaration, ssaRename: true): string;

    private declareVar(decl: ast.VariableDeclaration | ast.ParameterDeclaration, ssaRename?: true): GeneratorNode | string {
        const t = this.srv.TypeService.getReferableDeclType(decl);
        if (isErrorTy(t))
            throw new Error('Error type found in variable declaration');

        const name = this.updateSsa(decl);

        let promises;
        if (t.promises && t.promises.length > 0) {
            const n = expandToNode`${name}`;

            const ps = t.promises
                .map(p => this.applyPromise(p, n, t))
                .map(p => expandToNode`
                    (assert
                        ${p})`);

            promises = expandToNode`${joinToNode(ps, { appendNewLineIfNotEmpty: true, })}`;
        }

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

    private findLeftMostVar(stmt: ast.AssignmentStmt): ast.VariableDeclaration | ast.ParameterDeclaration {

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

    private assign(stmt: ast.AssignmentStmt): GeneratorNode {
        const leftMost = this.findLeftMostVar(stmt);

        const oldName = this.varToLatestSsaName.get(leftMost);
        if (!oldName)
            throw new Error('SSA name not found for variable declaration or parameter declaration');

        const newVarName = this.updateSsa(leftMost);
        const lhs = this.expr(stmt.left, undefined);
        const rhs = this.expr(stmt.val, undefined);

        const t = this.srv.TypeService.getReferableDeclType(leftMost);
        if (isErrorTy(t))
            throw new Error('Error type found in assignment statement');

        let promises;
        if (t.promises && t.promises.length > 0) {
            const nv = expandToNode`${newVarName}`;

            const ps = t.promises.map(p => this.applyPromise(p, nv, t));
            promises = expandToNode`${joinToNode(ps, {
                appendNewLineIfNotEmpty: true,
                prefix: '(assert ',
                suffix: ')',
            })}`;
        }

        const ty = this.typeToSmtTy(t);
        const decl = expandToNode`
                (declare-const ${newVarName} ${ty})
                ${promises}`;

        this.varDecls.push(decl);

        return expandToNode`
            (=
                ${lhs}
                ${rhs})`;
    }

    private applyPromise(
        p: ast.PromiseAttachment | GeneratedPromiseAttachment,
        subject: GeneratorNode,
        subjectType: Type,
    ): GeneratorNode {
        if (!ast.isPromiseAttachment(p)) {

            const k = p.kind;

            switch (k) {
                case 'div-by-zero':
                    if (this.srv.TypeService.isPrimitiveType(subjectType, ...builtinIntegerTypeNames))
                        return expandToNode`
                            ; div-by-zero for integers
                            (not
                                (=
                                    ; subject
                                    ${subject}

                                    (_ bv0 ${getIntTypeBits(subjectType.ref.name)})))`;

                    if (this.srv.TypeService.isPrimitiveType(subjectType, ...builtinFloatTypeNames))
                        return expandToNode`
                            ; div-by-zero for floats
                            (not
                                (=
                                    ; subject
                                    ${subject}

                                    ((_ to_fp 8 24) RNE 0.0)))`;

                    throw new Error(`Unsupported type for div-by-zero promise: ${typeToString(subjectType)}`);

                case 'index-in-range':
                    if (p.size !== undefined)
                        return expandToNode`
                            ; index in range
                            (bvult
                                ; subject
                                ${subject}

                                (_ bv${p.size} ${getSizeTypeBits()}))`;

                    // TODO: support index checking of runtime sized arrays
                    // introduce some abstract value for array_size(arr)?
                    // (since we can't know it at compile time)
                    throw new Error(`Index checking for runtime sized arrays is not yet supported`);

                default:
                    const _exhaust: never = k;
                    return _exhaust;
            }
        }

        const att = p.attachment;
        if (ast.isAnonymPromiseAttachment(att)) {
            const e = this.expr(att.expr, { subject, args: new Map(), });

            return expandToNode`
                ; anonym promise: ${att.$cstNode?.text}
                ${e}
            `;
        }

        if (!att.promise.ref)
            throw new Error('Promise reference not found');

        const params = att.promise.ref.parameters;

        const args = params ?
            new Map(att.args.map((e, i) => [params[i], e] as const)) :
            new Map();

        const promise = {
            subject,
            args,
        };

        const e = this.expr(att.promise.ref.expr, promise);
        return expandToNode`
            ; named promise: ${att.$cstNode?.text}
            ${e}
        `;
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

        throw new Error(`Unsupported type for unary operation (${expr.operator}): ${typeToString(innerT)}`);
    }

    private floatBinaryExpr(l: GeneratorNode, r: GeneratorNode, /* t: BuiltinFloatTypeNames, */ op: ast.BinaryExpr['operator']): GeneratorNode {
        const rm = getFloatRoundingMode();
        switch (op) {
            case '+': return expandToNode`(fp.add ${rm} ${l} ${r})`;
            case '-': return expandToNode`(fp.sub ${rm} ${l} ${r})`;
            case '*': return expandToNode`(fp.mul ${rm} ${l} ${r})`;
            case '/': return expandToNode`(fp.div ${rm} ${l} ${r})`;
            case '==': return expandToNode`(fp.eq ${l} ${r})`;
            case '!=': return expandToNode`(not (fp.eq ${l} ${r}))`;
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
                throw new Error(`Unsupported binary operator for floats: ${op}`);

            default:
                const exhaust: never = op;
                return exhaust;
        }
    }

    private intBinaryExpr(l: GeneratorNode, r: GeneratorNode, t: BuiltinIntegerTypeNames, op: ast.BinaryExpr['operator']): GeneratorNode {
        // aggressive type conversion is fine because they are strings
        const sg = (builtinSignedIntegerTypeNames as unknown as string[]).includes(t);
        const s = sg ? 's' : 'u';

        switch (op) {
            case '+': return expandToNode`(bvadd ${l} ${r})`;
            case '-': return expandToNode`(bvsub ${l} ${r})`;
            case '*': return expandToNode`(bvmul ${l} ${r})`;
            case '/': return expandToNode`(bv${s}div ${l} ${r})`;
            case '==': return expandToNode`(= ${l} ${r})`;
            case '!=': return expandToNode`(not (= ${l} ${r}))`;

            case '%': throw new Error(`TODO: implement modulo for integers`);
            // return sg ? null : expandToNode`(bvurem ${l} ${r})`;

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
            return this.floatBinaryExpr(l, r, /* t.ref.name, */ expr.operator);

        if (this.srv.TypeService.isPrimitiveType(t, ...builtinIntegerTypeNames))
            return this.intBinaryExpr(l, r, t.ref.name, expr.operator);

        if (this.srv.TypeService.isPrimitiveType(t, 'bool'))
            return this.boolBinaryExpr(l, r, /* t.ref.name, */ expr.operator);

        throw new Error(`Unsupported type for binary operation (${expr.operator}): ${typeToString(t)}`);
    }

    public literalExprToSmtLib(expr: ast.Literal, promise: PromiseInline | undefined): GeneratorNode {
        if (ast.isIntLiteral(expr)) {
            const num = this.srv.ConstEvaluator.evaluateLiteral(expr).val;
            const t = this.srv.TypeService.getExpressionType(expr);

            const bits = getIntTypeBits(t.ref.name);

            let s = expandToNode`(_ bv${Math.abs(num)} ${bits})`;
            if (num < 0)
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
                    ${joinToNode(members, { appendNewLineIfNotEmpty: true, })})`;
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
                        (${bvi})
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

    public arraySizeExprToSmtLib(expr: ast.ArraySizeExpression): GeneratorNode {
        const num = this.srv.ConstEvaluator.evaluateArraySizeExpression(expr)?.val;
        if (num === undefined)
            throw new Error('Failed to evaluate array size expression');

        return expandToNode`(_ bv${num} ${getSizeTypeBits()})`;
    }

    public expr(expr: ast.Expression, promise: PromiseInline | undefined): GeneratorNode {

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

        throw new Error('element reference without a variable or promise argument');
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
        const ps = expr.promises.map(p => this.applyPromise(p, v, st));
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

    private readonly services: PromiseLangServices;

    private z3Api: ReturnType<typeof Z3init>;

    constructor(services: PromiseLangServices) {
        this.services = services;
        this.z3Api = Z3init();
    }

    getVerificationPoints(fn: ast.FunctionDefinition): VerificationPoint[] {
        return new VerificationPointBuilder(this.services).getVerificationPoints(fn);
    }

    public async buildVerifiable(vp: VerificationPoint, options?: BuildVerifiableOptions): Promise<Verifiable> {

        const opts = {
            simplify: options?.simplify ?? false,
        };

        const v = new VerifiableBuilder(this.services, vp, opts).buildVerifiable();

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

            let realName, ty;
            if (ast.isAssignmentStmt(node)) {
                if (ast.isElementReferenceExpr(node.left)) {
                    realName = node.left.element.ref?.name;
                    ty = this.services.TypeService.getExpressionType(node.left);
                }
            } else {
                realName = node.name;
                ty = this.services.TypeService.getReferableDeclType(node);
            }

            if (!realName || !ty)
                throw new Error(`Couldn't determine real name for ${name}`);

            const parsed = this.parseZ3Value(ctx, model.get(decl), verifiable.structDecls, ty);
            if (parsed === null)
                continue;

            const ssaIdx = /\w+@\d+_\d+\$(\d+)/.exec(name)?.[1];
            if (ssaIdx && ssaIdx !== '0')
                realName = `${realName} (ssa: ${ssaIdx})`;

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
    }

    private parseZ3Value<N extends string>(
        ctx: Context<N>,
        value: FuncInterp<N> | Expr<N>,
        structDecls: Map<string, ast.StructDeclaration>,
        expectedTy: Type,
    ): ParsedZ3Value {

        if (ctx.isFPVal(value)) {
            if (!this.services.TypeService.isPrimitiveType(expectedTy, ...builtinFloatTypeNames))
                throw new Error(`Expected type for float is not float: ${expectedTy}`);

            return value.value();
        }

        if (ctx.isBitVecVal(value)) {
            if (!this.services.TypeService.isPrimitiveType(expectedTy, ...builtinIntegerTypeNames))
                throw new Error(`Expected type for integer is not integer: ${expectedTy}`);

            const v = value.value();

            // negative unsigned
            if (this.services.TypeService.isPrimitiveType(expectedTy, ...builtinSignedIntegerTypeNames) /* && */

                /* // larger than the max positive value
                v >= (1n << BigInt(getIntTypeBits(expectedTy.ref.name) - 1)) */) {

                // reinterpret bits as signed two's complement very lucky this function exists
                return BigInt.asIntN(getIntTypeBits(expectedTy.ref.name), v);
            } else {
                return value.value();
            }
        }

        if (ctx.isBool(value)) {
            if (!this.services.TypeService.isPrimitiveType(expectedTy, 'bool'))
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

                const memTy = this.services.TypeService.getReferableDeclType(mem);

                obj[memName] = this.parseZ3Value(ctx, dt.arg(i), structDecls, memTy);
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
